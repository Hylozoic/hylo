/* eslint-disable no-unused-expressions */
/* global HyloProSubscription, bookshelf */
import factories from '../../../test/setup/factories'
import { closeLiveRoom, createLiveRoom, groupLiveRooms, joinLiveRoom, setLiveCountSource, updateLiveRoomSettings } from './live_rooms'
import { addProviderParticipant, createProviderMeeting, providerRoleDefinition, providerRoleName } from '../../../lib/liveRoomProvider'

describe('live rooms', () => {
  let steward, member, outsider, group

  const grantPro = () => HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active' }).save()
  const removePro = () => bookshelf.knex('hylo_pro_subscriptions').where('group_id', group.id).del()
  const deps = (seen = {}) => ({
    isConfigured: () => true,
    createMeeting: async request => { seen.meeting = request; return 'meeting-1' },
    addParticipant: async request => { seen.participant = request; return { token: 'join-token', participantId: 'p-1' } }
  })
  const open = (extra = {}, d = deps()) => createLiveRoom({ userId: steward.id, groupId: group.id, name: 'Main Studio', ...extra }, d)

  before(async () => {
    steward = await factories.user({ name: 'Maria Steward', avatar_url: 'https://example.com/maria.png' }).save()
    member = await factories.user({ name: 'Ned Member' }).save()
    outsider = await factories.user().save()
    group = await factories.group({ name: 'Regen Studio' }).save()
    await steward.joinGroup(group, { assignAdministrator: true })
    await member.joinGroup(group)
  })

  // Nothing here asks the real provider who is in a room
  after(() => setLiveCountSource(null))

  beforeEach(async () => {
    setLiveCountSource(async () => 0)
    await removePro()
    await grantPro()
    await bookshelf.knex('live_rooms').where('group_id', group.id).del()
    await bookshelf.knex('groups').where('id', group.id).update({ settings: JSON.stringify({}) })
    await bookshelf.knex('usage_totals').where('group_id', group.id).del()
  })

  it('lets stewards open a room, and gives the provider the room name only', async () => {
    const seen = {}
    const room = await open({ mode: 'audio', topic: ' Quiet co-working ' }, deps(seen))
    expect(room).to.include({ name: 'Main Studio', mode: 'audio', topic: 'Quiet co-working', groupId: String(group.id) })
    expect(seen.meeting).to.deep.equal({ title: 'Main Studio' })

    await expect(createLiveRoom({ userId: member.id, groupId: group.id, name: 'Mine' }, deps())).to.be.rejectedWith(/Only stewards/)
    await expect(open({ name: '  ' })).to.be.rejectedWith(/Give the room a name/)
    await expect(open({ mode: 'hologram' })).to.be.rejectedWith(/either video or audio/)
  })

  it('needs Hylo Pro to open or join, and lists no rooms without it', async () => {
    const room = await open()
    await removePro()
    await expect(open()).to.be.rejectedWith(/Hylo Pro/)
    await expect(joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).to.be.rejectedWith(/Hylo Pro/)
    const listed = await groupLiveRooms({ userId: member.id, groupId: group.id })
    expect(listed.hasPro).to.be.false
    expect(listed.rooms).to.deep.equal([])
  })

  it('is for members of the group only', async () => {
    const room = await open()
    await expect(groupLiveRooms({ userId: outsider.id, groupId: group.id })).to.be.rejectedWith(/Only members/)
    await expect(joinLiveRoom({ userId: outsider.id, roomId: room.id }, deps())).to.be.rejectedWith(/Only members/)
    const listed = await groupLiveRooms({ userId: member.id, groupId: group.id })
    expect(listed.rooms.map(r => r.name)).to.deep.equal(['Main Studio'])
    expect(listed.canManage).to.be.false
    expect((await groupLiveRooms({ userId: steward.id, groupId: group.id })).canManage).to.be.true
  })

  it('asks for a join token for the person joining: host for a steward, participant for a member', async () => {
    const room = await open()
    const seen = {}
    const asMember = await joinLiveRoom({ userId: member.id, roomId: room.id }, deps(seen))
    expect(asMember).to.include({ authToken: 'join-token', role: 'participant' })
    expect(asMember.me).to.deep.equal({ id: String(member.id), name: 'Ned Member' })
    expect(seen.participant).to.deep.equal({ meetingId: 'meeting-1', userId: member.id, name: 'Ned Member', picture: null, role: 'participant', mode: 'video', captions: false, stage: false })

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

    const asSteward = await joinLiveRoom({ userId: steward.id, roomId: room.id }, deps(seen))
    expect(asSteward.role).to.equal('host')
    expect(seen.participant.picture).to.equal('https://example.com/maria.png')
  })

  it('says how many people are in each room now, and still lists rooms when the provider cannot be asked', async () => {
    const room = await open()
    const quiet = await open({ name: 'Quiet room' }, { ...deps(), createMeeting: async () => 'meeting-2' })
    const live = { 'meeting-1': 3, 'meeting-2': 0 }
    setLiveCountSource(async ({ meetingId }) => live[meetingId])
    const listed = await groupLiveRooms({ userId: member.id, groupId: group.id })
    expect(listed.liveCount).to.equal(3)
    expect(listed.rooms.map(r => [r.id, r.liveCount])).to.deep.equal([[room.id, 3], [quiet.id, 0]])

    setLiveCountSource(async () => { throw new Error('unreachable') })
    const down = await groupLiveRooms({ userId: member.id, groupId: group.id })
    expect(down.rooms.map(r => r.liveCount)).to.deep.equal([0, 0])
  })

  it('gives an audio room a stage: hosts speak, everyone else comes in as a listener', async () => {
    await expect(open({ speakers: 'stage' })).to.be.rejectedWith(/Only an audio room/)
    await expect(open({ mode: 'audio', speakers: 'podium' })).to.be.rejectedWith(/open for anyone to speak or has a stage/)
    const room = await open({ mode: 'audio', speakers: 'stage' })
    expect(room.speakers).to.equal('stage')

    const seen = {}
    expect((await joinLiveRoom({ userId: steward.id, roomId: room.id }, deps(seen))).role).to.equal('host')
    expect(seen.participant).to.include({ role: 'host', mode: 'audio', stage: true })
    expect((await joinLiveRoom({ userId: member.id, roomId: room.id }, deps(seen))).role).to.equal('listener')
    expect(seen.participant).to.include({ role: 'listener', stage: true })

    // A member who opens a stage room hosts it; in an open room they are a participant like anyone
    await updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings: { starters: 'members' } })
    const theirs = await createLiveRoom({ userId: member.id, groupId: group.id, name: 'Member stage', mode: 'audio', speakers: 'stage' }, deps())
    expect((await joinLiveRoom({ userId: member.id, roomId: theirs.id }, deps(seen))).role).to.equal('host')
    const open2 = await createLiveRoom({ userId: member.id, groupId: group.id, name: 'Member room', mode: 'audio' }, deps())
    expect((await joinLiveRoom({ userId: member.id, roomId: open2.id }, deps(seen))).role).to.equal('participant')
    expect(seen.participant.stage).to.be.false
  })

  it('lets nobody new in once the group has no minutes left', async () => {
    const room = await open()
    process.env.USAGE_ALLOWANCE_ROOM_VIDEO_SECONDS = '0'
    try {
      const error = await joinLiveRoom({ userId: member.id, roomId: room.id }, deps()).catch(err => err)
      expect(error.extensions.code).to.equal('USAGE_LIMIT_REACHED')
    } finally {
      delete process.env.USAGE_ALLOWANCE_ROOM_VIDEO_SECONDS
    }
  })

  it('lets stewards choose who may open a room, and turn rooms off', async () => {
    const change = settings => updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings })
    await expect(updateLiveRoomSettings({ userId: member.id, groupId: group.id, settings: { starters: 'members' } })).to.be.rejectedWith(/Only stewards/)
    await expect(change({ starters: 'everyone' })).to.be.rejectedWith(/Invalid room settings/)
    expect((await groupLiveRooms({ userId: member.id, groupId: group.id })).canOpen).to.be.false

    const opened = await change({ starters: 'members' })
    expect(opened.settings).to.deep.equal({ enabled: true, starters: 'members', captions: false, recording: false, keepTranscripts: false, keepTranscriptsSince: null })
    expect((await groupLiveRooms({ userId: member.id, groupId: group.id })).canOpen).to.be.true
    const mine = await createLiveRoom({ userId: member.id, groupId: group.id, name: 'Member room' }, deps())
    // Whoever opened a room can close it
    await closeLiveRoom({ userId: member.id, roomId: mine.id })

    const room = await open()
    const off = await change({ enabled: false })
    expect(off.settings).to.deep.equal({ enabled: false, starters: 'members', captions: false, recording: false, keepTranscripts: false, keepTranscriptsSince: null })
    expect(off.rooms).to.deep.equal([])
    await expect(open()).to.be.rejectedWith(/turned off/)
    await expect(joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).to.be.rejectedWith(/turned off/)
    await change({ enabled: true, starters: 'stewards' })
  })

  it('closes a room, for stewards only, after which it cannot be joined', async () => {
    const room = await open()
    await expect(closeLiveRoom({ userId: member.id, roomId: room.id })).to.be.rejectedWith(/Only stewards/)
    await closeLiveRoom({ userId: steward.id, roomId: room.id })
    await expect(joinLiveRoom({ userId: member.id, roomId: room.id }, deps())).to.be.rejectedWith(/Room not found/)
    expect((await groupLiveRooms({ userId: member.id, groupId: group.id })).rooms).to.deep.equal([])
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
      expect(joined).to.deep.equal({ token: 'join', participantId: 'p-1' })
      const { token, ...sent } = JSON.parse(seen.options.body)
      expect(sent).to.deep.equal({ name: 'Ned', preset_name: 'hylo_video_host', custom_participant_id: '7' })
      // The join token is good for hours, not the provider's default of 100 days
      const hours = (Date.parse(token.expires_on) - Date.now()) / 3600000
      expect(hours).to.be.within(11.9, 12.1)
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
      expect(calls.filter(call => call === 'POST /presets')).to.have.length(11)
      expect(calls.filter(call => call === 'PATCH /presets/x1')).to.have.length(1)
      expect(calls[calls.length - 1]).to.equal('POST /meetings/m-9/participants')
    })

    it('reports the provider\'s reason without the API token', async () => {
      const error = await createProviderMeeting({ title: 'x' }, { fetchImpl: fakeFetch({}, 403, { success: false, errors: [{ message: 'Not allowed' }] }) }).catch(err => err)
      expect(error.message).to.equal('The room provider refused: Not allowed')
      expect(error.message).not.to.contain('secret-token')
    })
  })
})
