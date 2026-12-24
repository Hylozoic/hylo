/* eslint-disable no-unused-expressions */
/* global GroupRole, HyloProSubscription, MemberGroupRole, Post, bookshelf */
import { randomUUID } from 'node:crypto'
import '../../../test/setup'
import factories from '../../../test/setup/factories'
import { createComment } from './comment'
import RedisClient from '../../services/RedisClient'
import createPost from '../../models/post/createPost'
import updatePost from '../../models/post/updatePost'
import { answerLiveRoomKnock, assertCanChatInLiveRoom, checkLiveRoomGuests, endLiveRoom, endLiveRoomPreview, enforceLiveRoomGuestsSafely, forgetLiveRoomStill, groupLiveRooms, guestPolicy, joinLiveRoom, liveRoomForPost, liveRoomOverrides, liveRoomStatus, previewLiveRoom, saveLiveRoomStill, setLiveCountSource, setPresenceSource, updateLiveRoomSettings } from './live_rooms'
import { JOIN_TOKEN_MINUTES, addProviderParticipant, addProviderViewer, createProviderMeeting, getProviderPresence, kickProviderParticipants, providerRoleDefinition, providerRoleName, providerViewerRoleDefinition } from '../../../lib/liveRoomProvider'

describe('live rooms', () => {
  let steward, member, author, outsider, moderator, group, other

  // Pro Plus by default: it has every live room feature (liveAudioVideo, recording, transcriptions)
  const grantPro = (tier = 'pro_plus') => HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active', tier }).save()
  const removePro = () => bookshelf.knex('hylo_pro_subscriptions').where('group_id', group.id).del()
  const deps = (seen = {}) => ({
    isConfigured: () => true,
    createMeeting: async request => { seen.meeting = request; seen.meetings = (seen.meetings || 0) + 1; return 'meeting-1' },
    addParticipant: async request => { seen.participant = request; return { token: 'join-token', participantId: 'p-1' } }
  })
  // A live room is a post; `open` makes one and gives back the post and its room
  const open = async (extra = {}, userId = steward.id) => {
    const post = await createPost(userId, { name: 'Main Studio', type: 'live_room', group_ids: [group.id], ...extra })
    return { post, room: await liveRoomForPost(await Post.find(post.id)) }
  }

  before(async () => {
    steward = await factories.user({ name: 'Maria Steward', avatar_url: 'https://example.com/maria.png' }).save()
    member = await factories.user({ name: 'Ned Member' }).save()
    author = await factories.user({ name: 'Ada Author' }).save()
    outsider = await factories.user().save()
    moderator = await factories.user({ name: 'Mo Moderator' }).save()
    group = await factories.group({ name: 'Regen Studio' }).save()
    other = await factories.group({ name: 'Other group' }).save()
    await steward.joinGroup(group, { assignAdministrator: true })
    await member.joinGroup(group)
    await author.joinGroup(group)
    await author.joinGroup(other)
    // A Moderator manages content but is not a steward (no administration)
    await moderator.joinGroup(group)
    const moderatorRole = await GroupRole.findSystemRole(group.id, 'Moderator')
    await MemberGroupRole.forge({ user_id: moderator.id, group_id: group.id, group_role_id: moderatorRole.id, active: true }).save()
  })

  // Nothing here asks the real provider who is in a room
  after(() => { setLiveCountSource(null); setPresenceSource(null) })

  beforeEach(async () => {
    setLiveCountSource(async () => 0)
    setPresenceSource(async () => null)
    await removePro()
    await grantPro()
    await bookshelf.knex('live_rooms').where('group_id', group.id).del()
    await bookshelf.knex('groups').where('id', group.id).update({ settings: JSON.stringify({}) })
    await bookshelf.knex('usage_totals').where('group_id', group.id).del()
  })

  it('makes a room with a live room post, and asks nothing of the provider until someone comes in', async () => {
    const { post, room } = await open({ liveRoomMode: 'audio' })
    expect(post.get('type')).to.equal('live_room')
    expect(room).to.include({ mode: 'audio', speakers: 'open', status: 'open', liveCount: 0, endedAt: null })
    const row = await bookshelf.knex('live_rooms').where('post_id', post.id).first()
    expect(row).to.include({ name: 'Main Studio', provider_meeting_id: null })
    expect(String(row.group_id)).to.equal(String(group.id))

    // The provider is given the room's name only, once, by whoever comes in first
    const seen = {}
    await joinLiveRoom({ userId: member.id, roomId: room.id }, deps(seen))
    await joinLiveRoom({ userId: steward.id, roomId: room.id }, deps(seen))
    expect(seen.meeting).to.deep.equal({ title: 'Main Studio' })
    expect(seen.meetings).to.equal(1)

    await expect(open({ liveRoomMode: 'hologram' })).to.be.rejectedWith(/either video or audio/)
    // No other kind of post has a room
    const discussion = await createPost(steward.id, { name: 'Hello', type: 'discussion', group_ids: [group.id] })
    expect(await liveRoomForPost(discussion)).to.be.null
  })

  it('puts "Live rooms" in the menu with the first room, once, and uses the parent group for a room in a space', async () => {
    const viewsOf = groupId => bookshelf.knex('group_views').where('group_id', groupId).orderBy('order').pluck('type')
    await bookshelf.knex('group_views').where('group_id', group.id).del()
    // A group with no saved menu is left alone
    await open()
    expect(await viewsOf(group.id)).to.deep.equal([])

    await bookshelf.knex('live_rooms').where('group_id', group.id).del()
    await bookshelf.knex('group_views').insert({ group_id: group.id, type: 'all', order: 0 })
    await open()
    expect(await viewsOf(group.id)).to.deep.equal(['all', 'live-rooms'])
    // Taken out of the menu by a steward, it does not come back with the next room
    await bookshelf.knex('group_views').where({ group_id: group.id, type: 'live-rooms' }).del()
    await open()
    expect(await viewsOf(group.id)).to.deep.equal(['all'])

    // A space has no Hylo Pro of its own; a room posted there is its parent's
    const space = await factories.group({ name: 'Studio space', type: 'space', parent_id: group.id }).save()
    await steward.joinGroup(space)
    const { post } = await open({ group_ids: [space.id] })
    const row = await bookshelf.knex('live_rooms').where('post_id', post.id).first()
    expect(String(row.group_id)).to.equal(String(group.id))
    await bookshelf.knex('group_views').where('group_id', group.id).del()
  })

  it('follows its post when the post is edited', async () => {
    const { post, room } = await open()
    await updatePost(steward.id, post.id, { name: 'Evening Studio', liveRoomMode: 'audio', liveRoomSpeakers: 'stage' })
    expect(await liveRoomForPost(await Post.find(post.id))).to.include({ id: room.id, mode: 'audio', speakers: 'stage' })
    // An edit that says nothing about the room leaves it as it was
    await updatePost(steward.id, post.id, { name: 'Night Studio' })
    expect(await bookshelf.knex('live_rooms').where('post_id', post.id).first()).to.include({ name: 'Night Studio', mode: 'audio', speakers: 'stage' })
  })

  it('needs Hylo Pro to make a room or to join one', async () => {
    const { room } = await open()
    await removePro()
    await expect(open()).to.be.rejectedWith(/Hylo Pro/)
    await expect(joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).to.be.rejectedWith(/Hylo Pro/)
    expect((await groupLiveRooms({ userId: member.id, groupId: group.id })).features).to.deep.equal({ liveAudioVideo: false, recording: false, transcriptions: false })
    // The first group a post goes to is the room's group, and that is the one that needs Pro
    await grantPro()
    await updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings: { starters: 'members' } })
    await expect(open({ group_ids: [other.id, group.id] }, author.id)).to.be.rejectedWith(/Hylo Pro/)
    expect((await open({ group_ids: [group.id, other.id] }, author.id)).room.status).to.equal('open')
  })

  it('needs liveAudioVideo in the group\'s plan, not only Hylo Pro, to make, join or look into a room', async () => {
    const { room } = await open()
    await removePro()
    // Hylo staff can take a feature out of a group's plan
    await HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active', tier: 'pro', features: JSON.stringify({ liveAudioVideo: false }) }).save()
    const error = await open().catch(err => err)
    expect(error.message).to.match(/plan doesn't include live rooms/)
    expect(error.extensions).to.include({ code: 'HYLO_PRO_FEATURE_REQUIRED', feature: 'liveAudioVideo' })
    await expect(joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).to.be.rejectedWith(/plan doesn't include live rooms/)
    await expect(previewLiveRoom({ userId: member.id, roomId: room.id }, deps())).to.be.rejectedWith(/plan doesn't include live rooms/)
    const shown = await groupLiveRooms({ userId: steward.id, groupId: group.id })
    expect(shown.features.liveAudioVideo).to.be.false
    expect(shown.canOpen).to.be.false
  })

  it('has rooms, captions and a stage on Hylo Pro, but no recording or saved transcripts without Pro Plus', async () => {
    await removePro()
    await grantPro('pro')
    expect((await groupLiveRooms({ userId: steward.id, groupId: group.id })).features).to.deep.equal({ liveAudioVideo: true, recording: false, transcriptions: false })
    const change = settings => updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings })

    // Captions are part of rooms
    expect((await change({ captions: true })).settings.captions).to.be.true
    // Recording and keeping transcripts can't be turned on
    const recordingError = await change({ recording: true }).catch(err => err)
    expect(recordingError.message).to.match(/plan doesn't include recording live rooms/)
    expect(recordingError.extensions).to.include({ code: 'HYLO_PRO_FEATURE_REQUIRED', feature: 'recording' })
    const transcriptsError = await change({ keepTranscripts: true }).catch(err => err)
    expect(transcriptsError.message).to.match(/plan doesn't include saved transcripts/)
    expect(transcriptsError.extensions).to.include({ code: 'HYLO_PRO_FEATURE_REQUIRED', feature: 'transcriptions' })
    // Turning them off never needs the feature
    expect((await change({ recording: false, keepTranscripts: false })).settings).to.include({ recording: false, keepTranscripts: false })

    // Settings left on from Pro Plus do nothing on Pro: no record button, and nobody is told words are kept
    await bookshelf.knex('groups').where('id', group.id).update({
      settings: JSON.stringify({ liveRooms: { captions: true, recording: true, keepTranscripts: true, keepTranscriptsSince: new Date().toISOString() } })
    })
    const { room } = await open({ liveRoomMode: 'audio', liveRoomSpeakers: 'stage' })
    const joined = await joinLiveRoom({ userId: steward.id, roomId: room.id }, deps())
    expect(joined).to.include({ role: 'host', captions: true, canRecord: false, transcriptKept: false })
  })

  it('points a post at its recording or transcript only while the group\'s plan has recording or transcriptions', async () => {
    const { post, room } = await open()
    const shown = () => Post.find(post.id).then(found => liveRoomForPost(found, { userId: member.id }))
    await bookshelf.knex('live_room_recordings').insert({ room_id: room.id, group_id: group.id, provider_recording_id: `rec-plan-${room.id}`, status: 'ready', storage_key: 'live-room-recordings/y.mp4', started_at: new Date() })
    await bookshelf.knex('live_room_transcripts').insert({ room_id: room.id, group_id: group.id, provider_session_id: `session-plan-${room.id}`, started_at: new Date(), ended_at: new Date() })
    expect(await shown()).to.include.keys('recordingId', 'transcriptId')

    await removePro()
    await grantPro('pro')
    expect(await shown()).not.to.have.any.keys('recordingId', 'transcriptId', 'groupSlug')

    // Hylo staff can add one feature to a group outside its tier
    await removePro()
    await HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active', tier: 'pro', features: JSON.stringify({ transcriptions: true }) }).save()
    const withTranscripts = await shown()
    expect(withTranscripts.recordingId).to.be.null
    expect(withTranscripts.transcriptId).to.be.a('string')
  })

  it('lets in anyone who can see the post, and nobody else', async () => {
    const { post, room } = await open()
    await expect(joinLiveRoom({ userId: outsider.id, roomId: room.id }, deps())).to.be.rejectedWith(/Room not found/)
    await expect(groupLiveRooms({ userId: outsider.id, groupId: group.id })).to.be.rejectedWith(/Only members/)
    expect((await joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).role).to.equal('participant')

    // A post that has been removed takes its room with it
    await bookshelf.knex('posts').where('id', post.id).update({ active: false })
    await expect(joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).to.be.rejectedWith(/Room not found/)
    await expect(joinLiveRoom({ userId: member.id, roomId: 'abc' }, deps())).to.be.rejectedWith(/Room not found/)
  })

  it('asks for a join token for the person joining: host for a steward or the author, participant for anyone else', async () => {
    await updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings: { starters: 'members', recording: true } })
    const { room } = await open({}, author.id)
    const seen = {}
    const asMember = await joinLiveRoom({ userId: member.id, roomId: room.id }, deps(seen))
    expect(asMember).to.include({ authToken: 'join-token', role: 'participant', canRecord: false })
    // The browser is told when its token stops being good for joining, to ask for a new one after that
    const expiresAt = new Date(Date.now() + 10 * 60000).toISOString()
    expect(await joinLiveRoom({ userId: member.id, roomId: room.id }, { ...deps(), addParticipant: async () => ({ token: 't', participantId: 'p', expiresAt }) })).to.include({ authTokenExpiresAt: expiresAt })
    expect(asMember.me).to.deep.equal({ id: String(member.id), name: 'Ned Member' })
    expect(seen.participant).to.deep.equal({ meetingId: 'meeting-1', userId: member.id, name: 'Ned Member', picture: null, role: 'participant', mode: 'video', captions: false, stage: false, share: true, speak: true })

    // Whoever made the post hosts its room; recording stays with stewards
    expect(await joinLiveRoom({ userId: author.id, roomId: room.id }, deps(seen))).to.include({ role: 'host', canRecord: false })
    expect(await joinLiveRoom({ userId: steward.id, roomId: room.id }, deps(seen))).to.include({ role: 'host', canRecord: true })
    expect(seen.participant.picture).to.equal('https://example.com/maria.png')
    // A moderator (manage content, not a steward) hosts too, so they can mute people and stop a screen share; recording stays with stewards
    expect(await joinLiveRoom({ userId: moderator.id, roomId: room.id }, deps(seen))).to.include({ role: 'host', canRecord: false })

    // Captions are off until a steward turns them on, and stop when the group's caption time is used up
    await updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings: { captions: true } })
    expect((await joinLiveRoom({ userId: member.id, roomId: room.id }, deps(seen))).captions).to.be.true
    process.env.USAGE_ALLOWANCE_CAPTION_SECONDS = '0'
    try {
      await joinLiveRoom({ userId: member.id, roomId: room.id }, deps(seen))
      expect(seen.participant.captions).to.be.false
    } finally {
      delete process.env.USAGE_ALLOWANCE_CAPTION_SECONDS
    }
  })

  it('says where a room is in its life', () => {
    const now = new Date('2026-11-18T12:00:00Z')
    const at = hours => new Date(now.getTime() + hours * 3600000)
    expect(liveRoomStatus({ now })).to.equal('open')
    expect(liveRoomStatus({ startTime: at(2), endTime: at(3), now })).to.equal('upcoming')
    expect(liveRoomStatus({ startTime: at(-1), endTime: at(1), now })).to.equal('open')
    expect(liveRoomStatus({ startTime: at(-1), endTime: at(1), liveCount: 2, now })).to.equal('live')
    // A room that runs over its end time is live until the last person leaves
    expect(liveRoomStatus({ startTime: at(-3), endTime: at(-1), liveCount: 1, now })).to.equal('live')
    expect(liveRoomStatus({ startTime: at(-3), endTime: at(-1), now })).to.equal('ended')
    // A standing room has no end time: it is never past unless a host ends it
    expect(liveRoomStatus({ startTime: at(-300), now })).to.equal('open')
    expect(liveRoomStatus({ endedAt: at(-1), liveCount: 4, now })).to.equal('ended')
  })

  it('shows who is in a room on its post, and still shows the post when the provider cannot be asked', async () => {
    const { post, room } = await open()
    await joinLiveRoom({ userId: member.id, roomId: room.id }, deps())
    setLiveCountSource(async ({ meetingId }) => meetingId === 'meeting-1' ? 3 : 0)
    expect(await liveRoomForPost(await Post.find(post.id))).to.include({ status: 'live', liveCount: 3 })
    expect((await groupLiveRooms({ userId: member.id, groupId: group.id })).liveCount).to.equal(3)

    setLiveCountSource(async () => { throw new Error('unreachable') })
    expect(await liveRoomForPost(await Post.find(post.id))).to.include({ status: 'open', liveCount: 0 })
  })

  it('is over when its end time passes or a host ends it, and then lets nobody in', async () => {
    const past = await open({ startTime: Date.now() - 3 * 3600000, endTime: Date.now() - 3600000 })
    expect(past.room.status).to.equal('ended')
    await expect(joinLiveRoom({ userId: member.id, roomId: past.room.id }, deps())).to.be.rejectedWith(/has ended/)

    const { post, room } = await open()
    await expect(endLiveRoom({ userId: member.id, roomId: room.id })).to.be.rejectedWith(/Only the hosts/)
    await expect(endLiveRoom({ userId: outsider.id, roomId: room.id })).to.be.rejectedWith(/Room not found/)
    await endLiveRoom({ userId: steward.id, roomId: room.id })
    const ended = await liveRoomForPost(await Post.find(post.id))
    expect(ended.status).to.equal('ended')
    expect(ended.endedAt).to.be.a('string')
    await expect(joinLiveRoom({ userId: steward.id, roomId: room.id }, deps())).to.be.rejectedWith(/has ended/)
  })

  it('keeps a picture of a video room from a host, as a private file, and tells people it is kept', async () => {
    const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64')
    const seen = {}
    const store = { uploadFile: async (key, body, options) => { Object.assign(seen, { key, size: body.length, options }) } }
    const { post, room } = await open()
    expect(room.stillUrl).to.be.null

    // Everyone coming into a video room is told; a host's browser is the one that takes the picture
    expect(await joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).to.include({ stillKept: true, takesStill: false })
    expect(await joinLiveRoom({ userId: steward.id, roomId: room.id }, deps())).to.include({ stillKept: true, takesStill: true })

    await expect(saveLiveRoomStill({ userId: member.id, roomId: room.id, image: jpeg }, store)).to.be.rejectedWith(/Only the hosts/)
    await expect(saveLiveRoomStill({ userId: outsider.id, roomId: room.id, image: jpeg }, store)).to.be.rejectedWith(/Room not found/)
    await expect(saveLiveRoomStill({ userId: steward.id, roomId: room.id, image: 'data:image/png;base64,AAAA' }, store)).to.be.rejectedWith(/has to be a JPEG/)
    // Something that says it is a JPEG and is not
    await expect(saveLiveRoomStill({ userId: steward.id, roomId: room.id, image: 'data:image/jpeg;base64,' + Buffer.from('<svg onload=1>').toString('base64') }, store)).to.be.rejectedWith(/has to be a JPEG/)
    expect(seen.key).to.be.undefined

    expect(await saveLiveRoomStill({ userId: steward.id, roomId: room.id, image: jpeg }, store)).to.deep.equal({ saved: true })
    expect(seen).to.deep.equal({ key: `live-room-stills/${room.id}.jpg`, size: 8, options: { contentType: 'image/jpeg' } })
    // One moments later is not kept
    expect(await saveLiveRoomStill({ userId: steward.id, roomId: room.id, image: jpeg }, store)).to.deep.equal({ saved: false })

    // The post gives a link that lasts an hour, never the file's own address
    const shown = await liveRoomForPost(await Post.find(post.id), { signUrl: async (key, options) => `signed:${key}:${options.seconds}` })
    expect(shown.stillUrl).to.equal(`signed:live-room-stills/${room.id}.jpg:3600`)

    // An audio room has no picture
    const audio = await open({ liveRoomMode: 'audio' })
    expect(await joinLiveRoom({ userId: steward.id, roomId: audio.room.id }, deps())).to.include({ stillKept: false, takesStill: false })
    await expect(saveLiveRoomStill({ userId: steward.id, roomId: audio.room.id, image: jpeg }, store)).to.be.rejectedWith(/Only a video room/)
  })

  it('gives a short look into a live video room, to someone who can see its post, without them being seen', async () => {
    const seen = {}
    const look = (userId, roomId, extra = {}) => previewLiveRoom({ userId, roomId }, { isConfigured: () => true, addViewer: async request => { seen.viewer = request; return { token: 'viewer-token' } }, ...extra })
    const { post, room } = await open()
    // A look never opens a room: there has to be someone in it
    await expect(look(member.id, room.id)).to.be.rejectedWith(/Nobody is in this room/)
    await joinLiveRoom({ userId: steward.id, roomId: room.id }, deps())
    setLiveCountSource(async () => 1)

    await expect(look(outsider.id, room.id)).to.be.rejectedWith(/Room not found/)
    expect(await look(member.id, room.id)).to.deep.equal({ authToken: 'viewer-token', seconds: 120 })
    expect(seen.viewer).to.deep.equal({ meetingId: 'meeting-1', userId: member.id })
    // The provider now counts the person looking in as well
    setLiveCountSource(async () => 2)

    // Not again straight away, so a card left open does not watch for hours; later, yes
    const again = await look(member.id, room.id).catch(err => err)
    expect(again.extensions.code).to.equal('LIVE_ROOM_PREVIEW_USED')
    expect((await look(member.id, room.id, { now: () => Date.now() + 11 * 60000 })).authToken).to.equal('viewer-token')
    // Someone else is not held back by that
    expect((await look(author.id, room.id)).authToken).to.equal('viewer-token')

    // Someone looking in is not someone in the room: with one person in it and two looking, the
    // provider says three and Hylo says one. A look that is over is no longer taken off.
    setLiveCountSource(async () => 3)
    expect((await liveRoomForPost(await Post.find(post.id))).liveCount).to.equal(1)
    await endLiveRoomPreview({ userId: author.id, roomId: room.id })
    expect((await liveRoomForPost(await Post.find(post.id))).liveCount).to.equal(2)
    // Someone who was looking in and then comes into the room is counted from then on
    await look(author.id, room.id, { now: () => Date.now() + 11 * 60000 })
    expect((await liveRoomForPost(await Post.find(post.id))).liveCount).to.equal(1)
    await joinLiveRoom({ userId: author.id, roomId: room.id }, deps())
    expect((await liveRoomForPost(await Post.find(post.id))).liveCount).to.equal(2)
    // Looks alone do not make a room live, so they cannot keep an empty room live for each other
    setLiveCountSource(async () => 1)
    expect(await liveRoomForPost(await Post.find(post.id))).to.include({ liveCount: 0, status: 'open' })
    setLiveCountSource(async () => 2)

    // It uses the group's minutes like anyone in the room, so it stops with them
    await bookshelf.knex('live_room_previews').where('room_id', room.id).del()
    process.env.USAGE_ALLOWANCE_ROOM_VIDEO_SECONDS = '0'
    try {
      expect((await look(member.id, room.id).catch(err => err)).extensions.code).to.equal('USAGE_LIMIT_REACHED')
    } finally {
      delete process.env.USAGE_ALLOWANCE_ROOM_VIDEO_SECONDS
    }

    // An audio room has nothing to look at
    const audio = await open({ liveRoomMode: 'audio' })
    await joinLiveRoom({ userId: steward.id, roomId: audio.room.id }, deps())
    await expect(look(member.id, audio.room.id)).to.be.rejectedWith(/Only a video room/)
  })

  it('says on the post that the room has a recording and a transcript, to members of its group only', async () => {
    const { post, room } = await open({ isPublic: true })
    const shown = userId => Post.find(post.id).then(found => liveRoomForPost(found, { userId }))
    expect(await shown(member.id)).not.to.have.property('recordingId')

    const [recording] = await bookshelf.knex('live_room_recordings').insert({ room_id: room.id, group_id: group.id, provider_recording_id: `rec-on-post-${room.id}`, status: 'ready', storage_key: 'live-room-recordings/x.mp4', started_at: new Date() }).returning('id')
    await bookshelf.knex('live_room_transcripts').insert({ room_id: room.id, group_id: group.id, provider_session_id: `session-on-post-${room.id}`, started_at: new Date(), ended_at: new Date() })
    const forMember = await shown(member.id)
    expect(forMember.recordingId).to.equal(String(recording.id || recording))
    expect(forMember.transcriptId).to.be.a('string')
    expect(forMember.groupSlug).to.equal(group.get('slug'))
    // Someone who can see a public post but is not in the group is not pointed at either
    expect(await shown(outsider.id)).not.to.have.property('recordingId')
    expect(await shown(null)).not.to.have.property('transcriptId')
  })

  it('gives an audio room a stage: hosts speak, everyone else comes in as a listener', async () => {
    await expect(open({ liveRoomSpeakers: 'stage' })).to.be.rejectedWith(/Only an audio room/)
    await expect(open({ liveRoomMode: 'audio', liveRoomSpeakers: 'podium' })).to.be.rejectedWith(/open for anyone to speak or has a stage/)
    const { room } = await open({ liveRoomMode: 'audio', liveRoomSpeakers: 'stage' })
    expect(room.speakers).to.equal('stage')

    const seen = {}
    expect((await joinLiveRoom({ userId: steward.id, roomId: room.id }, deps(seen))).role).to.equal('host')
    expect(seen.participant).to.include({ role: 'host', mode: 'audio', stage: true })
    expect((await joinLiveRoom({ userId: member.id, roomId: room.id }, deps(seen))).role).to.equal('listener')
    expect(seen.participant).to.include({ role: 'listener', stage: true })
  })

  it('lets nobody new in once the group has no minutes left', async () => {
    const { room } = await open()
    process.env.USAGE_ALLOWANCE_ROOM_VIDEO_SECONDS = '0'
    try {
      const error = await joinLiveRoom({ userId: member.id, roomId: room.id }, deps()).catch(err => err)
      expect(error.extensions.code).to.equal('USAGE_LIMIT_REACHED')
    } finally {
      delete process.env.USAGE_ALLOWANCE_ROOM_VIDEO_SECONDS
    }
  })

  it('lets stewards choose who may make a room, and turn rooms off', async () => {
    const change = settings => updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings })
    await expect(updateLiveRoomSettings({ userId: member.id, groupId: group.id, settings: { starters: 'members' } })).to.be.rejectedWith(/Only stewards/)
    await expect(change({ starters: 'everyone' })).to.be.rejectedWith(/Invalid room settings/)
    expect((await groupLiveRooms({ userId: member.id, groupId: group.id })).canOpen).to.be.false
    await expect(open({}, member.id)).to.be.rejectedWith(/Only stewards/)

    const opened = await change({ starters: 'members' })
    expect(opened.settings).to.deep.equal({ enabled: true, starters: 'members', captions: false, recording: false, keepTranscripts: false, keepTranscriptsSince: null, micOnJoin: 'muted', cameraPrompt: false, screenShare: 'everyone', chat: 'on', askToSpeak: false, knock: false })
    expect((await groupLiveRooms({ userId: member.id, groupId: group.id })).canOpen).to.be.true
    expect((await open({}, member.id)).room.status).to.equal('open')

    const { room } = await open()
    const off = await change({ enabled: false })
    expect(off.settings.enabled).to.be.false
    await expect(open()).to.be.rejectedWith(/turned off/)
    await expect(joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).to.be.rejectedWith(/turned off/)
    await change({ enabled: true, starters: 'stewards' })
  })

  it('lets stewards choose how people come in: microphone, a camera prompt, and who may share their screen', async () => {
    const change = settings => updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings })
    await expect(change({ micOnJoin: 'loud' })).to.be.rejectedWith(/micOnJoin must be one of muted, unmuted, choice/)
    await expect(change({ cameraPrompt: 'yes' })).to.be.rejectedWith(/cameraPrompt must be true or false/)
    await expect(change({ screenShare: 'nobody' })).to.be.rejectedWith(/screenShare must be one of everyone, hosts/)
    await expect(updateLiveRoomSettings({ userId: moderator.id, groupId: group.id, settings: { screenShare: 'hosts' } })).to.be.rejectedWith(/Only stewards/)

    const { room } = await open()
    const seen = {}
    // By default people come in muted, are not asked for their camera, and anyone may share
    expect(await joinLiveRoom({ userId: member.id, roomId: room.id }, deps(seen))).to.include({ micOnJoin: 'muted', cameraPrompt: false, canShareScreen: true, screenShare: 'everyone' })
    expect(seen.participant.share).to.be.true

    const saved = await change({ micOnJoin: 'choice', cameraPrompt: true, screenShare: 'hosts' })
    expect(saved.settings).to.include({ micOnJoin: 'choice', cameraPrompt: true, screenShare: 'hosts' })
    // Where only hosts share, anyone else joins with a role that cannot share until a host allows it
    expect(await joinLiveRoom({ userId: member.id, roomId: room.id }, deps(seen))).to.include({ micOnJoin: 'choice', cameraPrompt: true, canShareScreen: false, screenShare: 'hosts' })
    expect(seen.participant.share).to.be.false
    expect(await joinLiveRoom({ userId: moderator.id, roomId: room.id }, deps(seen))).to.include({ role: 'host', canShareScreen: true })
    expect(seen.participant.share).to.be.true

    // An audio room has no camera to ask for and no screen to share
    const audio = await open({ liveRoomMode: 'audio' })
    expect(await joinLiveRoom({ userId: member.id, roomId: audio.room.id }, deps(seen))).to.include({ cameraPrompt: false, canShareScreen: false })
  })

  describe('a room\'s own settings', () => {
    it('keeps only what a room sets for itself, over its group\'s settings, and joins with the two together', async () => {
      await updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings: { micOnJoin: 'unmuted', starters: 'members' } })
      // A town hall: hosts-only sharing and everyone muted
      const { post, room } = await open({ liveRoomSettings: { screenShare: 'hosts', micOnJoin: 'muted', chat: null } }, author.id)
      const fresh = await Group.find(group.id)
      expect(liveRoomOverrides(fresh, room.id)).to.deep.equal({ screenShare: 'hosts', micOnJoin: 'muted' })
      expect((await liveRoomForPost(await Post.find(post.id), { userId: member.id })).settings).to.deep.equal({ screenShare: 'hosts', micOnJoin: 'muted' })
      const seen = {}
      expect(await joinLiveRoom({ userId: member.id, roomId: room.id }, deps(seen))).to.include({ micOnJoin: 'muted', screenShare: 'hosts', canShareScreen: false })
      expect(seen.participant.share).to.be.false

      // Group settings saved later keep the room's own; an empty set goes back to the group's
      await updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings: { cameraPrompt: true } })
      expect(liveRoomOverrides(await Group.find(group.id), room.id)).to.deep.equal({ screenShare: 'hosts', micOnJoin: 'muted' })
      await updatePost(author.id, post.id, { name: 'Town hall', group_ids: [group.id], liveRoomSettings: {} })
      expect(liveRoomOverrides(await Group.find(group.id), room.id)).to.deep.equal({})
      expect(await joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).to.include({ micOnJoin: 'unmuted', screenShare: 'everyone' })
    })

    it('lets only the post\'s author, or a steward or moderator, change a room\'s settings, and only to valid values', async () => {
      const { post } = await open({}, steward.id)
      await expect(updatePost(steward.id, post.id, { name: 'x', group_ids: [group.id], liveRoomSettings: { chat: 'loud' } })).to.be.rejectedWith(/chat has an invalid value/)
      await expect(updatePost(steward.id, post.id, { name: 'x', group_ids: [group.id], liveRoomSettings: { maxPeople: 4 } })).to.be.rejectedWith(/maxPeople is not a room setting/)
      // A moderator can
      await updatePost(moderator.id, post.id, { name: 'Main Studio', group_ids: [group.id], liveRoomSettings: { chat: 'hosts' } }).catch(err => {
        // Editing someone else's post may itself be refused; the room's settings must not be the reason
        expect(err.message).not.to.match(/change its settings/)
      })
    })
  })

  it('closes a room\'s chat, or opens it only to its hosts, where comments are made', async () => {
    const context = { pubSub: { publish: () => {} } }
    await updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings: { starters: 'members' } })
    const { post, room } = await open({ liveRoomSettings: { chat: 'off' } }, author.id)
    await expect(createComment(member.id, { postId: post.id, text: 'hello' }, context)).to.be.rejectedWith(/Chat is off in this room/)
    await expect(createComment(steward.id, { postId: post.id, text: 'hello' }, context)).to.be.rejectedWith(/Chat is off in this room/)
    expect((await joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).canChat).to.be.false

    await bookshelf.knex('groups').where('id', group.id).update({ settings: JSON.stringify({ liveRoomOverrides: { [room.id]: { chat: 'hosts' } } }) })
    const error = await createComment(member.id, { postId: post.id, text: 'hello' }, context).catch(err => err)
    expect(error.message).to.match(/Only the hosts of this room/)
    expect(error.extensions).to.include({ code: 'LIVE_ROOM_CHAT_CLOSED', chat: 'hosts' })
    await assertCanChatInLiveRoom(author.id, await Post.find(post.id))
    await assertCanChatInLiveRoom(moderator.id, await Post.find(post.id))
    expect((await liveRoomForPost(await Post.find(post.id), { userId: member.id })).canChat).to.be.false
    expect((await liveRoomForPost(await Post.find(post.id), { userId: author.id })).canChat).to.be.true
    expect(await joinLiveRoom({ userId: author.id, roomId: room.id }, deps())).to.include({ chat: 'hosts', canChat: true })
  })

  it('has people ask before speaking in a video room where the room says so: hosts speak, anyone else joins unable to', async () => {
    const { room } = await open({ liveRoomSettings: { askToSpeak: true } })
    const seen = {}
    expect(await joinLiveRoom({ userId: member.id, roomId: room.id }, deps(seen))).to.include({ askToSpeak: true, canSpeak: false })
    expect(seen.participant.speak).to.be.false
    expect(await joinLiveRoom({ userId: moderator.id, roomId: room.id }, deps(seen))).to.include({ askToSpeak: true, canSpeak: true })
    expect(seen.participant.speak).to.be.true
    // An audio room has its stage for that
    const audio = await open({ liveRoomMode: 'audio', liveRoomSettings: { askToSpeak: true } })
    expect(await joinLiveRoom({ userId: member.id, roomId: audio.room.id }, deps(seen))).to.include({ askToSpeak: false, canSpeak: true })
  })

  describe('a room in a space', () => {
    let space, spaceMember
    const openInSpace = (extra = {}, userId = steward.id) => open({ group_ids: [space.id], ...extra }, userId)

    before(async () => {
      space = await factories.group({ name: 'Garden space', type: 'space', parent_id: group.id }).save()
      spaceMember = await factories.user({ name: 'Sid Space' }).save()
      await spaceMember.joinGroup(group)
      await spaceMember.joinGroup(space)
      await steward.joinGroup(space)
      await moderator.joinGroup(space)
    })
    afterEach(() => bookshelf.knex('group_views').where('group_id', space.id).del())

    it('takes its plan, settings, own settings and hosts from the parent group', async () => {
      // The space's menu gets "Live rooms" with its first room, though the parent already has rooms
      await open()
      await bookshelf.knex('group_views').insert({ group_id: space.id, type: 'all', order: 0 })
      await updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings: { micOnJoin: 'unmuted' } })
      const { post, room } = await openInSpace({ liveRoomSettings: { screenShare: 'hosts' } })
      expect(await bookshelf.knex('group_views').where('group_id', space.id).orderBy('order').pluck('type')).to.deep.equal(['all', 'live-rooms'])
      const row = await bookshelf.knex('live_rooms').where('id', room.id).first()
      expect(String(row.group_id)).to.equal(String(group.id))

      // The room's own settings are kept with the parent's settings, and read back from there
      expect(liveRoomOverrides(await Group.find(group.id), room.id)).to.deep.equal({ screenShare: 'hosts' })
      expect(((await Group.find(space.id)).get('settings') || {}).liveRoomOverrides).to.be.undefined
      await updatePost(steward.id, post.id, { name: 'Garden Studio', group_ids: [space.id], liveRoomSettings: { screenShare: 'hosts', chat: 'hosts' } })
      expect(liveRoomOverrides(await Group.find(group.id), room.id)).to.deep.equal({ screenShare: 'hosts', chat: 'hosts' })
      expect((await liveRoomForPost(await Post.find(post.id), { userId: spaceMember.id })).settings).to.deep.equal({ screenShare: 'hosts', chat: 'hosts' })

      // Someone in the space joins with the parent's settings and the room's own, as a member
      expect(await joinLiveRoom({ userId: spaceMember.id, roomId: room.id }, deps())).to.include({ role: 'participant', micOnJoin: 'unmuted', screenShare: 'hosts', canShareScreen: false, member: true, canChat: false })
      // The parent's stewards and moderators host it
      expect(await joinLiveRoom({ userId: moderator.id, roomId: room.id }, deps())).to.include({ role: 'host', canChat: true })
      expect(await joinLiveRoom({ userId: steward.id, roomId: room.id }, deps())).to.include({ role: 'host' })
      // Someone in the parent but not the space cannot see the post, so not its room either
      await expect(joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).to.be.rejectedWith(/Room not found/)

      // The parent's switch and plan decide whether the space has rooms
      await updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings: { enabled: false } })
      await expect(openInSpace()).to.be.rejectedWith(/turned off/)
      await expect(joinLiveRoom({ userId: spaceMember.id, roomId: room.id }, deps())).to.be.rejectedWith(/turned off/)
      await updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings: { enabled: true } })
      await removePro()
      await expect(openInSpace()).to.be.rejectedWith(/Hylo Pro/)
      await expect(joinLiveRoom({ userId: spaceMember.id, roomId: room.id }, deps())).to.be.rejectedWith(/Hylo Pro/)
    })

    it('counts anyone in the space as a member of the room\'s group for the guest rule', async () => {
      const { post, room } = await openInSpace()
      await bookshelf.knex('posts').where('id', post.id).update({ is_public: true })
      await bookshelf.knex('live_rooms').where('id', room.id).update({ provider_meeting_id: `meeting-${room.id}` })
      const error = await joinLiveRoom({ userId: outsider.id, roomId: room.id }, deps()).catch(err => err)
      expect(error.extensions.code).to.equal('LIVE_ROOM_NEEDS_MEMBER')
      expect(await joinLiveRoom({ userId: spaceMember.id, roomId: room.id }, deps())).to.include({ guarded: true, member: true })
      setPresenceSource(async () => ({ sessionId: 's-1', startedAt: new Date().toISOString(), people: [{ userId: String(spaceMember.id), joinedAt: new Date().toISOString(), leftAt: null }] }))
      expect(await joinLiveRoom({ userId: outsider.id, roomId: room.id }, deps())).to.include({ role: 'participant', member: false })
    })
  })

  describe('guests in a room on a public post', () => {
    const MIN = 60 * 1000
    const ago = minutes => new Date(Date.now() - minutes * MIN).toISOString()
    // A public room whose meeting exists at the provider
    const publicRoom = async (extra = {}) => {
      const { post, room } = await open(extra)
      await bookshelf.knex('posts').where('id', post.id).update({ is_public: true })
      await bookshelf.knex('live_rooms').where('id', room.id).update({ provider_meeting_id: `meeting-${room.id}` })
      return { post, room }
    }
    // Who the provider says is in the room
    const inRoom = people => setPresenceSource(async () => ({ sessionId: 's-1', startedAt: ago(30), people }))

    it('says whether guests may be in a room, and when they will be put out', () => {
      const now = new Date('2026-12-18T12:00:00Z')
      const at = minutes => new Date(now.getTime() + minutes * MIN).toISOString()
      expect(guestPolicy({ memberPresent: true, now })).to.deep.include({ open: true, closesAt: null })
      // A timed room is open to guests from 15 minutes before it starts until 15 after it ends
      expect(guestPolicy({ startTime: at(10), endTime: at(70), now }).open).to.be.true
      expect(guestPolicy({ startTime: at(20), endTime: at(70), now, sessionStartedAt: at(-1) }).open).to.be.false
      expect(guestPolicy({ startTime: at(-70), endTime: at(-14), now }).open).to.be.true
      // A minute after the window closed, or after the last member left, whichever was later
      expect(guestPolicy({ startTime: at(-90), endTime: at(-16), now }).closesAt.toISOString()).to.equal(at(0))
      expect(guestPolicy({ startTime: at(-90), endTime: at(-30), lastMemberLeftAt: at(-5), now }).closesAt.toISOString()).to.equal(at(-4))
      expect(guestPolicy({ lastMemberLeftAt: at(-0.5), now }).closesAt.toISOString()).to.equal(at(0.5))
    })

    it('lets someone from outside the group into a standing room only while a member is there', async () => {
      const { room } = await publicRoom()
      await expect(joinLiveRoom({ userId: outsider.id, roomId: room.id }, deps())).to.be.rejectedWith(/only while a member of its group is in it/)
      inRoom([{ userId: String(member.id), joinedAt: ago(5), leftAt: null }])
      expect(await joinLiveRoom({ userId: outsider.id, roomId: room.id }, deps())).to.include({ role: 'participant', guarded: true, member: false })
      // A member who has left does not count
      inRoom([{ userId: String(member.id), joinedAt: ago(5), leftAt: ago(1) }])
      const error = await joinLiveRoom({ userId: outsider.id, roomId: room.id }, deps()).catch(err => err)
      expect(error.extensions.code).to.equal('LIVE_ROOM_NEEDS_MEMBER')
      // Members come in as before
      expect(await joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).to.include({ guarded: true, member: true })
    })

    it('lets anyone into a timed room from 15 minutes before it starts until 15 minutes after it ends', async () => {
      const soon = await publicRoom({ startTime: String(Date.now() + 10 * MIN), endTime: String(Date.now() + 70 * MIN) })
      expect((await joinLiveRoom({ userId: outsider.id, roomId: soon.room.id }, deps())).role).to.equal('participant')
      const later = await publicRoom({ startTime: String(Date.now() + 40 * MIN), endTime: String(Date.now() + 90 * MIN) })
      await expect(joinLiveRoom({ userId: outsider.id, roomId: later.room.id }, deps())).to.be.rejectedWith(/15 minutes before it starts/)
    })

    it('warns everyone when the last member leaves, and a minute later puts the guests out, but keeps the room', async () => {
      const { post, room } = await publicRoom()
      const kicked = []
      const kick = async ({ meetingId, userIds }) => { kicked.push({ meetingId, userIds }) }
      inRoom([{ userId: String(member.id), joinedAt: ago(10), leftAt: null }, { userId: String(outsider.id), joinedAt: ago(5), leftAt: null }])
      expect(await checkLiveRoomGuests({ userId: outsider.id, roomId: room.id }, { kick })).to.include({ guarded: true, memberPresent: true, closesAt: null, closed: false })

      // The member left half a minute ago: half a minute to go, the same moment for everyone
      const leftAt = ago(0.5)
      inRoom([{ userId: String(member.id), joinedAt: ago(10), leftAt }, { userId: String(outsider.id), joinedAt: ago(5), leftAt: null }])
      const warned = await checkLiveRoomGuests({ userId: outsider.id, roomId: room.id }, { kick })
      expect(warned).to.include({ memberPresent: false, closed: false })
      expect(Date.parse(warned.closesAt) - Date.parse(leftAt)).to.equal(60 * 1000)
      expect(kicked).to.have.length(0)

      // The minute is up: the guests are put out, and the room stays for members to come back to
      inRoom([{ userId: String(member.id), joinedAt: ago(10), leftAt: ago(2) }, { userId: String(outsider.id), joinedAt: ago(5), leftAt: null }])
      expect(await checkLiveRoomGuests({ userId: outsider.id, roomId: room.id }, { kick })).to.include({ closed: true })
      expect(kicked).to.deep.equal([{ meetingId: `meeting-${room.id}`, userIds: [String(outsider.id)] }])
      expect((await liveRoomForPost(await Post.find(post.id))).endedAt).to.equal(null)

      // The scheduler does the same for rooms nobody's browser is asking about
      kicked.length = 0
      expect(await enforceLiveRoomGuestsSafely({ kick })).to.include({ closed: 1 })
      expect(kicked).to.have.length(1)
    })

    it('has guests knock where the room says so, and gives them no token until a member lets them in', async () => {
      const { room } = await publicRoom({ liveRoomSettings: { knock: true } })
      // Knocks and answers stay in Redis between runs, while a fresh test database gives out the
      // same room ids again, so this run waits in an empty room and uses sessions of its own
      await RedisClient.create().del(`liveroom:${room.id}:knocks`)
      const run = randomUUID()
      const presence = () => [{ userId: String(member.id), joinedAt: ago(5), leftAt: null }]
      setPresenceSource(async () => ({ sessionId: `s-${run}`, startedAt: ago(30), people: presence() }))
      const seen = {}
      const knocking = await joinLiveRoom({ userId: outsider.id, roomId: room.id }, deps(seen)).catch(err => err)
      expect(knocking.extensions.code).to.equal('LIVE_ROOM_KNOCKING')
      expect(seen.participant).to.equal(undefined)

      // Members in the room see who is knocking; the guest does not see the list
      const forMember = await checkLiveRoomGuests({ userId: member.id, roomId: room.id }, { kick: async () => {} })
      expect(forMember.knock).to.be.true
      expect(forMember.knocks.map(k => k.userId)).to.deep.equal([String(outsider.id)])
      expect((await checkLiveRoomGuests({ userId: outsider.id, roomId: room.id }, { kick: async () => {} })).knocks).to.deep.equal([])
      await expect(answerLiveRoomKnock({ userId: outsider.id, roomId: room.id, guestId: outsider.id, admit: true })).to.be.rejectedWith(/Only members/)

      await answerLiveRoomKnock({ userId: member.id, roomId: room.id, guestId: outsider.id, admit: true })
      expect((await checkLiveRoomGuests({ userId: member.id, roomId: room.id }, { kick: async () => {} })).knocks).to.deep.equal([])
      expect(await joinLiveRoom({ userId: outsider.id, roomId: room.id }, deps(seen))).to.include({ role: 'participant' })

      // Let in for this session only: a new session asks again
      setPresenceSource(async () => ({ sessionId: `s2-${run}`, startedAt: ago(1), people: presence() }))
      expect((await joinLiveRoom({ userId: outsider.id, roomId: room.id }, deps()).catch(err => err)).extensions.code).to.equal('LIVE_ROOM_KNOCKING')
      await answerLiveRoomKnock({ userId: member.id, roomId: room.id, guestId: outsider.id, admit: false })
      expect((await joinLiveRoom({ userId: outsider.id, roomId: room.id }, deps()).catch(err => err)).extensions.code).to.equal('LIVE_ROOM_KNOCK_DENIED')

      // Knocking only matters while guests may come in at all
      inRoom([{ userId: String(member.id), joinedAt: ago(5), leftAt: ago(1) }])
      expect((await joinLiveRoom({ userId: outsider.id, roomId: room.id }, deps()).catch(err => err)).extensions.code).to.equal('LIVE_ROOM_NEEDS_MEMBER')
      // Members never knock
      expect((await joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).role).to.equal('participant')
    })

    it('changes nothing for a room on a post only members can see', async () => {
      const { room } = await open()
      await bookshelf.knex('live_rooms').where('id', room.id).update({ provider_meeting_id: 'meeting-private' })
      inRoom([{ userId: String(outsider.id), joinedAt: ago(5), leftAt: null }])
      expect(await checkLiveRoomGuests({ userId: member.id, roomId: room.id }, { kick: async () => { throw new Error('nobody is put out') } })).to.deep.equal({ guarded: false })
      expect((await joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).guarded).to.be.false
    })
  })

  it('deletes the kept picture of a room when its post is deleted', async () => {
    const { post, room } = await open()
    await bookshelf.knex('live_rooms').where('id', room.id).update({ still_key: `live-room-stills/${room.id}.jpg`, still_at: new Date() })
    const deleted = []
    expect(await forgetLiveRoomStill(post.id, { deleteFile: async key => { deleted.push(key) } })).to.deep.equal({ deleted: true })
    expect(deleted).to.deep.equal([`live-room-stills/${room.id}.jpg`])
    expect((await bookshelf.knex('live_rooms').where('id', room.id).first()).still_key).to.equal(null)
    expect(await forgetLiveRoomStill(post.id, { deleteFile: async () => { throw new Error('should not be asked') } })).to.deep.equal({ deleted: false })
  })

  describe('the provider', () => {
    const env = { CLOUDFLARE_ACCOUNT_ID: 'acct', CLOUDFLARE_REALTIME_APP_ID: 'app', CLOUDFLARE_REALTIME_API_TOKEN: 'secret-token' }
    let saved
    beforeEach(() => { saved = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]])); Object.assign(process.env, env) })
    afterEach(() => { for (const key of Object.keys(env)) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key] } })

    const fakeFetch = (seen, status, body) => async (url, options) => {
      seen.url = url
      seen.options = options
      return { ok: status < 300, status, json: async () => body }
    }

    it('creates a meeting and a participant with the right role', async () => {
      const seen = {}
      const id = await createProviderMeeting({ title: 'Main Studio' }, { fetchImpl: fakeFetch(seen, 201, { success: true, data: { id: 'm-9' } }) })
      expect(id).to.equal('m-9')
      expect(seen.url).to.equal('https://api.cloudflare.com/client/v4/accounts/acct/realtime/kit/app/meetings')
      expect(seen.options.headers.Authorization).to.equal('Bearer secret-token')

      const joined = await addProviderParticipant({ meetingId: 'm-9', userId: 7, name: 'Ned', role: 'host' }, { fetchImpl: fakeFetch(seen, 201, { success: true, data: { id: 'p-1', token: 'join' } }) })
      const { token, ...sent } = JSON.parse(seen.options.body)
      expect(joined).to.deep.equal({ token: 'join', participantId: 'p-1', expiresAt: token.expires_on })
      expect(sent).to.deep.equal({ name: 'Ned', preset_name: 'hylo_video_host', custom_participant_id: '7' })
      // The join token is good for ten minutes, not the provider's default of 100 days: long enough
      // to join with, short enough that one copied out of a browser is soon no use
      expect(JOIN_TOKEN_MINUTES).to.equal(10)
      expect((Date.parse(token.expires_on) - Date.now()) / 60000).to.be.within(9.9, 10.1)
    })

    it('picks one role from the room\'s mode, the person\'s role and captions', () => {
      expect(providerRoleName({ mode: 'audio', role: 'participant', captions: true })).to.equal('hylo_audio_member_cc')
      const listener = providerRoleDefinition({ mode: 'audio', role: 'participant', captions: false })
      expect(listener.config.view_type).to.equal('AUDIO_ROOM')
      expect(listener.permissions.media).to.deep.equal({ audio: { can_produce: 'ALLOWED' }, video: { can_produce: 'NOT_ALLOWED' }, screenshare: { can_produce: 'NOT_ALLOWED' } })
      expect(listener.permissions).to.include({ kick_participant: false, can_record: false, transcription_enabled: false })
      const host = providerRoleDefinition({ mode: 'video', role: 'host', captions: true })
      expect(host.config.view_type).to.equal('GROUP_CALL')
      expect(host.permissions).to.include({ kick_participant: true, can_record: true, transcription_enabled: true })
    })

    it('lets hosts mute people and stop or allow screen sharing, and has a participant role that cannot share until allowed', () => {
      const host = providerRoleDefinition({ mode: 'video', role: 'host', captions: false })
      expect(host.permissions).to.include({ disable_participant_audio: true, disable_participant_screensharing: true, can_change_participant_permissions: true })
      const member = providerRoleDefinition({ mode: 'video', role: 'participant', captions: false })
      expect(member.permissions).to.include({ disable_participant_audio: false, can_change_participant_permissions: false })
      expect(member.permissions.media.screenshare.can_produce).to.equal('ALLOWED')

      const kept = providerRoleDefinition({ mode: 'video', role: 'participant', captions: true, share: false })
      expect(kept.name).to.equal('hylo_video_member_noshare_cc')
      expect(kept.permissions.media).to.deep.equal({ audio: { can_produce: 'ALLOWED' }, video: { can_produce: 'ALLOWED' }, screenshare: { can_produce: 'NOT_ALLOWED' } })
      // Still room for one shared screen, for when a host allows it
      expect(kept.config.max_screenshare_count).to.equal(1)
      // A host always may share, and an audio room has nothing to keep
      expect(providerRoleName({ mode: 'video', role: 'host', captions: false, share: false })).to.equal('hylo_video_host')
      expect(providerRoleName({ mode: 'audio', role: 'participant', captions: false, share: false })).to.equal('hylo_audio_member')
    })

    it('has a video participant role that cannot speak until a host allows it', () => {
      const asks = providerRoleDefinition({ mode: 'video', role: 'participant', captions: false, speak: false })
      expect(asks.name).to.equal('hylo_video_member_asks')
      expect(asks.permissions.media).to.deep.equal({ audio: { can_produce: 'NOT_ALLOWED' }, video: { can_produce: 'ALLOWED' }, screenshare: { can_produce: 'ALLOWED' } })
      expect(providerRoleName({ mode: 'video', role: 'participant', captions: true, share: false, speak: false })).to.equal('hylo_video_member_noshare_asks_cc')
      expect(providerRoleName({ mode: 'video', role: 'host', captions: false, speak: false })).to.equal('hylo_video_host')
    })

    it('has stage roles: a host who may speak and let others up, a listener who may ask', () => {
      const host = providerRoleDefinition({ mode: 'audio', role: 'host', captions: false, stage: true })
      expect(host.name).to.equal('hylo_stage_host')
      expect(host.permissions).to.include({ stage_enabled: true, stage_access: 'ALLOWED', accept_stage_requests: true })
      expect(host.permissions.media.audio.can_produce).to.equal('ALLOWED')
      const listener = providerRoleDefinition({ mode: 'audio', role: 'listener', captions: true, stage: true })
      expect(listener.name).to.equal('hylo_stage_listener_cc')
      expect(listener.config.view_type).to.equal('AUDIO_ROOM')
      expect(listener.permissions).to.include({ stage_enabled: true, stage_access: 'CAN_REQUEST', accept_stage_requests: false, kick_participant: false })
      expect(listener.permissions.media.audio.can_produce).to.equal('CAN_REQUEST')
      expect(listener.permissions.media.video.can_produce).to.equal('NOT_ALLOWED')
    })

    it('has a viewer who can watch and nothing else, is not shown to the room, and gets a token that runs out in minutes', async () => {
      const viewer = providerViewerRoleDefinition()
      expect(viewer.name).to.equal('hylo_viewer')
      expect(viewer.permissions.media).to.deep.equal({ audio: { can_produce: 'NOT_ALLOWED' }, video: { can_produce: 'NOT_ALLOWED' }, screenshare: { can_produce: 'NOT_ALLOWED' } })
      expect(viewer.permissions).to.include({ hidden_participant: true, show_participant_list: false, kick_participant: false, can_record: false, transcription_enabled: false })
      expect(viewer.permissions.chat.public.can_send).to.be.false

      const seen = {}
      const joined = await addProviderViewer({ meetingId: 'm-9', userId: 7 }, { fetchImpl: fakeFetch(seen, 201, { success: true, data: { id: 'p-3', token: 'look' } }) })
      expect(joined).to.deep.equal({ token: 'look' })
      const { token, ...sent } = JSON.parse(seen.options.body)
      // The provider is not given the person's name, and their time is kept apart from time in the room
      expect(sent).to.deep.equal({ name: 'Viewer', preset_name: 'hylo_viewer', custom_participant_id: 'preview-7' })
      expect((Date.parse(token.expires_on) - Date.now()) / 60000).to.be.within(2.9, 3.1)
    })

    it('makes its roles on a provider app that has none, then lets the person in', async () => {
      const calls = []
      const fetchImpl = async (url, options) => {
        calls.push(`${options.method} ${url.split('/kit/app')[1].split('?')[0]}`)
        const adds = calls.filter(call => call.endsWith('/participants')).length
        if (options.method === 'POST' && url.endsWith('/participants') && adds === 1) {
          return { ok: false, status: 404, json: async () => ({ success: false, error: { message: 'No preset found with name hylo_audio_member' } }) }
        }
        if (options.method === 'GET') return { ok: true, status: 200, json: async () => ({ success: true, data: [{ id: 'x1', name: 'hylo_video_host' }], paging: { total_count: 1 } }) }
        return { ok: true, status: 201, json: async () => ({ success: true, data: { id: 'p-2', token: 'join-2' } }) }
      }
      const joined = await addProviderParticipant({ meetingId: 'm-9', userId: 7, name: 'Ned', role: 'participant', mode: 'audio' }, { fetchImpl })
      expect(joined.token).to.equal('join-2')
      expect(calls.filter(call => call === 'POST /presets')).to.have.length(18)
      expect(calls.filter(call => call === 'PATCH /presets/x1')).to.have.length(1)
      expect(calls[calls.length - 1]).to.equal('POST /meetings/m-9/participants')
    })

    it('says who is in a meeting by their Hylo ids, leaving out looks from a card, and puts people out by those ids', async () => {
      const calls = []
      const reply = data => ({ ok: true, status: 200, json: async () => ({ success: true, data, paging: { total_count: 3 } }) })
      const fetchImpl = async (url, options) => {
        calls.push({ method: options.method, path: url.split('/kit/app')[1].split('?')[0], body: options.body && JSON.parse(options.body) })
        if (url.includes('/active-session') && options.method === 'GET') return reply({ id: 'sess-1', started_at: '2026-12-18T10:00:00Z', live_participants: 3 })
        if (url.includes('/participants')) {
          return reply({
            participants: [
              { id: 'a', custom_participant_id: '7', joined_at: '2026-12-18T10:00:00Z', left_at: null, duration: 1 },
              { id: 'b', custom_participant_id: 'preview-9', joined_at: '2026-12-18T10:01:00Z', left_at: null, duration: 1 },
              { id: 'c', custom_participant_id: '8', joined_at: '2026-12-18T10:02:00Z', left_at: '2026-12-18T10:05:00Z', duration: 3 }
            ]
          })
        }
        return reply({})
      }
      expect(await getProviderPresence({ meetingId: 'm-9' }, { fetchImpl })).to.deep.equal({
        sessionId: 'sess-1',
        startedAt: '2026-12-18T10:00:00Z',
        people: [{ userId: '7', joinedAt: '2026-12-18T10:00:00Z', leftAt: null }, { userId: '8', joinedAt: '2026-12-18T10:02:00Z', leftAt: '2026-12-18T10:05:00Z' }]
      })
      await kickProviderParticipants({ meetingId: 'm-9', userIds: [7, 8] }, { fetchImpl })
      expect(calls[calls.length - 1]).to.deep.equal({ method: 'POST', path: '/meetings/m-9/active-session/kick', body: { custom_participant_ids: ['7', '8'] } })
    })

    it('reports the provider\'s reason without the API token', async () => {
      const error = await createProviderMeeting({ title: 'x' }, { fetchImpl: fakeFetch({}, 403, { success: false, errors: [{ message: 'Not allowed' }] }) }).catch(err => err)
      expect(error.message).to.equal('The room provider refused: Not allowed')
      expect(error.message).not.to.contain('secret-token')
    })
  })
})
