/* eslint-disable no-unused-expressions */
/* global HyloProSubscription, bookshelf */
import factories from '../../../test/setup/factories'
import { joinLiveRoom, setLiveCountSource, updateLiveRoomSettings } from './live_rooms'
import { deleteLiveRoomTranscript, groupLiveRoomTranscripts, liveRoomTranscript, syncLiveRoomTranscripts } from './live_room_transcripts'
import { parseProviderTranscript } from '../../../lib/liveRoomProvider'

describe('live room transcripts', () => {
  let steward, member, outsider, group, room

  const said = [
    { at: '2026-11-18T10:00:05.000Z', userId: '7', name: 'Maria Steward', text: 'Welcome to the main studio.' },
    { at: '2026-11-18T10:00:20.000Z', userId: '8', name: 'Ned Member', text: 'This week we are looking at soil as a living system, and how water moves through 100% of the garden.' }
  ]
  const session = (extra = {}) => ({ id: 'session-t1', meetingId: 'meeting-t1', status: 'ENDED', startedAt: new Date(Date.now() + 60000).toISOString(), endedAt: new Date(Date.now() + 120000).toISOString(), captionSeconds: 30, ...extra })
  const provider = (sessions, state = {}) => ({
    isConfigured: () => true,
    listSessions: async () => sessions,
    getTranscript: async request => { state.asked = (state.asked || 0) + 1; return said }
  })
  const settings = change => updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings: change })
  const list = (userId, search, sessions = [session()]) => groupLiveRoomTranscripts({ userId, groupId: group.id, search }, provider(sessions))
  // Saved transcripts are a Pro Plus feature
  const setPlan = async tier => {
    await bookshelf.knex('hylo_pro_subscriptions').where('group_id', group.id).del()
    await HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active', tier }).save()
  }

  before(async () => {
    steward = await factories.user({ name: 'Maria Steward' }).save()
    member = await factories.user({ name: 'Ned Member' }).save()
    outsider = await factories.user().save()
    group = await factories.group().save()
    await steward.joinGroup(group, { assignAdministrator: true })
    await member.joinGroup(group)
    await setPlan('pro_plus')
    // A room belongs to a live room post, which is what lets people into it
    const post = await factories.post({ type: 'live_room', user_id: steward.id }).save()
    await post.groups().attach(group.id)
    const [row] = await bookshelf.knex('live_rooms').insert({ group_id: group.id, post_id: post.id, name: 'Main Studio', mode: 'video', provider_meeting_id: 'meeting-t1' }).returning('id')
    room = { id: row.id || row }
  })

  after(() => setLiveCountSource(null))

  beforeEach(async () => {
    setLiveCountSource(async () => 0)
    await bookshelf.knex('live_room_transcripts').where('group_id', group.id).del()
    await bookshelf.knex('groups').where('id', group.id).update({ settings: JSON.stringify({}) })
  })

  it('reads the provider\'s file: six quoted cells a row, no header, quotes doubled', () => {
    const csv = [
      '"1795053976","ad49cf24","aaa92f75","19644","Maria Steward","Welcome to the ""main"" studio."',
      '"1795053990","bd49cf24","baa92f75","spike-x","A Guest","Thanks,\nglad to be here"',
      '"1795053970","cd49cf24","caa92f75","7","Ned Member","Hello"',
      '"1795054000","dd49cf24","daa92f75","7","Ned Member","   "',
      'not a row at all'
    ].join('\n')
    expect(parseProviderTranscript(csv)).to.deep.equal([
      { at: '2026-11-19T02:06:10.000Z', userId: '7', name: 'Ned Member', text: 'Hello' },
      { at: '2026-11-19T02:06:16.000Z', userId: '19644', name: 'Maria Steward', text: 'Welcome to the "main" studio.' },
      { at: '2026-11-19T02:06:30.000Z', userId: null, name: 'A Guest', text: 'Thanks,\nglad to be here' }
    ])
    expect(parseProviderTranscript('')).to.deep.equal([])
  })

  it('keeps nothing unless the stewards chose to, which needs captions on', async () => {
    expect((await list(member.id)).transcripts).to.deep.equal([])
    // Without captions there is nothing to keep, so the setting does not stick
    expect((await settings({ keepTranscripts: true })).settings.keepTranscripts).to.be.false
    const on = await settings({ captions: true, keepTranscripts: true })
    expect(on.settings.keepTranscripts).to.be.true
    expect(Date.parse(on.settings.keepTranscriptsSince)).to.be.closeTo(Date.now(), 5000)
    // Turning captions off turns keeping off with it
    expect((await settings({ captions: false })).settings).to.include({ keepTranscripts: false, keepTranscriptsSince: null })
  })

  it('tells people joining that what is said will be kept', async () => {
    const deps = { isConfigured: () => true, addParticipant: async () => ({ token: 't', participantId: 'p' }) }
    await settings({ captions: true })
    expect((await joinLiveRoom({ userId: member.id, roomId: room.id }, deps)).transcriptKept).to.be.false
    await settings({ keepTranscripts: true })
    expect((await joinLiveRoom({ userId: member.id, roomId: room.id }, deps)).transcriptKept).to.be.true
  })

  it('keeps a finished session once, and only one that began after keeping was turned on', async () => {
    await settings({ captions: true, keepTranscripts: true })
    const state = {}
    const before = session({ id: 'session-before', startedAt: new Date(Date.now() - 3600000).toISOString() })
    const live = session({ id: 'session-live', status: 'LIVE', endedAt: null })
    const silent = session({ id: 'session-silent', captionSeconds: 0 })
    const elsewhere = session({ id: 'session-elsewhere', meetingId: 'someone-elses-meeting' })
    const all = [before, live, silent, elsewhere, session()]

    expect(await syncLiveRoomTranscripts({ groupId: group.id }, provider(all, state))).to.equal(1)
    expect(await syncLiveRoomTranscripts({ groupId: group.id }, provider(all, state))).to.equal(0)
    expect(state.asked).to.equal(1)
    const rows = await bookshelf.knex('live_room_transcripts').where('group_id', group.id)
    expect(rows.map(row => row.provider_session_id)).to.deep.equal(['session-t1'])
    expect(rows[0].line_count).to.equal(2)
  })

  it('lists and shows transcripts to members only, and finds what was said', async () => {
    await settings({ captions: true, keepTranscripts: true })
    const listed = await list(member.id)
    expect(listed).to.include({ canManage: false, kept: true })
    expect(listed.transcripts).to.have.length(1)
    expect(listed.transcripts[0]).to.include({ roomName: 'Main Studio', lineCount: 2, snippet: null })

    const found = await list(member.id, 'Living System')
    expect(found.transcripts).to.have.length(1)
    expect(found.transcripts[0].snippet.name).to.equal('Ned Member')
    expect(found.transcripts[0].snippet.text).to.contain('soil as a living system')
    expect((await list(member.id, 'compost')).transcripts).to.deep.equal([])
    // A percent sign is looked for as itself, not as "anything"
    expect((await list(member.id, '100%')).transcripts).to.have.length(1)
    expect((await list(member.id, '50%')).transcripts).to.deep.equal([])

    const whole = await liveRoomTranscript({ userId: member.id, transcriptId: listed.transcripts[0].id })
    expect(whole.lines).to.deep.equal(said)
    await expect(list(outsider.id)).to.be.rejectedWith(/Only members/)
    await expect(liveRoomTranscript({ userId: outsider.id, transcriptId: listed.transcripts[0].id })).to.be.rejectedWith(/Only members/)
  })

  it('shows a transcript of a room in a space only to people who can see the room', async () => {
    await setPlan('pro_plus')
    const space = await factories.group({ type: 'space', parent_id: group.id }).save()
    await steward.joinGroup(space)
    const post = await factories.post({ type: 'live_room', user_id: steward.id, is_public: false }).save()
    await post.groups().attach(space.id)
    const [row] = await bookshelf.knex('live_rooms').insert({ group_id: group.id, post_id: post.id, name: 'Space Studio', mode: 'video', provider_meeting_id: 'meeting-t-space' }).returning('id')
    const [kept] = await bookshelf.knex('live_room_transcripts').insert({ room_id: row.id || row, group_id: group.id, provider_session_id: 'session-space', started_at: new Date(), ended_at: new Date(), lines: JSON.stringify([]), line_count: 0, text: '' }).returning('id')
    const transcriptId = kept.id || kept

    expect((await list(steward.id, undefined, [])).transcripts.map(found => found.roomName)).to.include('Space Studio')
    expect(await liveRoomTranscript({ userId: steward.id, transcriptId })).to.include({ roomName: 'Space Studio' })
    // A member of the parent who is not in the space cannot see the room, so not what was said in it
    expect((await list(member.id, undefined, [])).transcripts.map(found => found.roomName)).not.to.include('Space Studio')
    await expect(liveRoomTranscript({ userId: member.id, transcriptId })).to.be.rejectedWith(/Transcript not found/)
  })

  it('keeps, lists and shows nothing while the group\'s plan has no transcriptions, and a steward can still delete', async () => {
    await settings({ captions: true, keepTranscripts: true })
    const { transcripts: [kept] } = await list(steward.id)
    try {
      await setPlan('pro')
      // A new session is not kept, even with the setting left on from before
      expect(await syncLiveRoomTranscripts({ groupId: group.id }, provider([session({ id: 'session-on-pro' })]))).to.equal(0)
      const listed = await list(member.id, undefined, [])
      expect(listed).to.deep.include({ kept: false, transcripts: [] })
      const error = await liveRoomTranscript({ userId: member.id, transcriptId: kept.id }).catch(err => err)
      expect(error.message).to.match(/plan doesn't include saved transcripts/)
      expect(error.extensions).to.include({ code: 'HYLO_PRO_FEATURE_REQUIRED', feature: 'transcriptions' })
      await deleteLiveRoomTranscript({ userId: steward.id, transcriptId: kept.id })
      expect(await bookshelf.knex('live_room_transcripts').where('id', kept.id).first()).to.be.undefined
    } finally {
      await setPlan('pro_plus')
    }
  })

  it('lets a steward delete one, and keeps the rest when keeping is turned off', async () => {
    await settings({ captions: true, keepTranscripts: true })
    const { transcripts: [first] } = await list(steward.id)
    await settings({ keepTranscripts: false })
    // Already kept ones stay; a new session is not kept
    const after = await list(member.id, undefined, [session(), session({ id: 'session-t2' })])
    expect(after.kept).to.be.false
    expect(after.transcripts.map(t => t.id)).to.deep.equal([first.id])

    await expect(deleteLiveRoomTranscript({ userId: member.id, transcriptId: first.id })).to.be.rejectedWith(/Only stewards/)
    await deleteLiveRoomTranscript({ userId: steward.id, transcriptId: first.id })
    expect((await list(steward.id)).transcripts).to.deep.equal([])
  })
})
