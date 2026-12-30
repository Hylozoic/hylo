/* eslint-disable no-unused-expressions */
/* global bookshelf */
import factories from '../test/setup/factories'
import { syncLiveRoomUsage } from './liveRoomUsage'
import { listProviderSessionParticipants, listProviderSessions } from './liveRoomProvider'

describe('live room usage', () => {
  let group, user

  const session = { id: 'session-1', meetingId: 'meeting-usage-1', status: 'ENDED' }
  const person = (extra = {}) => ({ id: 'p-1', userId: String(user.id), joinedAt: '2026-11-18T10:00:00.000Z', leftAt: '2026-11-18T10:10:00.000Z', seconds: 600, audioOnly: false, ...extra })
  const sync = (participants, sessions = [session]) => syncLiveRoomUsage({}, {
    listSessions: async () => sessions,
    listParticipants: async () => participants
  })
  // Everything recorded for the group on a meter. Not canUse: that reads this month, and the sessions here are dated
  const used = async meter => Number((await bookshelf.knex('usage_events').where({ group_id: group.id, meter }).sum({ total: 'quantity' }))[0].total || 0)

  before(async () => {
    user = await factories.user().save()
    group = await factories.group().save()
    await bookshelf.knex('live_rooms').insert({ group_id: group.id, name: 'Main Studio', mode: 'video', provider_meeting_id: 'meeting-usage-1', active: false })
  })

  beforeEach(async () => {
    await bookshelf.knex('usage_events').where('group_id', group.id).del()
    await bookshelf.knex('usage_totals').where('group_id', group.id).del()
  })

  it('records the time of people who have left, to the group whose room it was', async () => {
    const result = await sync([person(), person({ id: 'p-2', userId: null, seconds: 90, audioOnly: true })])
    expect(result).to.deep.equal({ sessions: 1, recorded: 2, seconds: 690, captionSeconds: 0 })
    const events = await bookshelf.knex('usage_events').where('group_id', group.id).orderBy('id')
    expect(events.map(e => [e.meter, Number(e.quantity), e.user_id, e.feature])).to.deep.equal([
      ['room_video_seconds', 600, String(user.id), 'live_rooms'],
      ['room_audio_seconds', 90, null, 'live_rooms']
    ])
    expect(events[0].detail).to.include({ sessionId: 'session-1', roomMode: 'video' })
  })

  it('counts nothing twice, and adds only the new time when someone comes back', async () => {
    await sync([person()])
    expect((await sync([person()])).recorded).to.equal(0)
    expect(await used('room_video_seconds')).to.equal(600)

    const again = await sync([person({ seconds: 900, leftAt: '2026-11-18T10:30:00.000Z' })])
    expect(again).to.include({ recorded: 1, seconds: 300 })
    expect(await used('room_video_seconds')).to.equal(900)
  })

  it('waits until someone has left, and skips meetings that are not a Hylo room', async () => {
    expect((await sync([person({ leftAt: null })])).recorded).to.equal(0)
    const other = await sync([person()], [{ id: 'session-2', meetingId: 'someone-elses-meeting', status: 'ENDED' }])
    expect(other).to.deep.equal({ sessions: 0, recorded: 0, seconds: 0, captionSeconds: 0 })
    expect(await used('room_video_seconds')).to.equal(0)
  })

  it('records caption time for the session, adding only what is new each time', async () => {
    const withCaptions = seconds => [{ ...session, captionSeconds: seconds }]
    expect((await sync([], withCaptions(120))).captionSeconds).to.equal(120)
    expect((await sync([], withCaptions(120))).captionSeconds).to.equal(0)
    expect((await sync([], withCaptions(200))).captionSeconds).to.equal(80)
    expect(await used('caption_seconds')).to.equal(200)
  })

  describe('reading the provider', () => {
    const env = { CLOUDFLARE_ACCOUNT_ID: 'acct', CLOUDFLARE_REALTIME_APP_ID: 'app', CLOUDFLARE_REALTIME_API_TOKEN: 'secret-token' }
    let saved
    beforeEach(() => { saved = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]])); Object.assign(process.env, env) })
    afterEach(() => { for (const key of Object.keys(env)) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key] } })

    const fakeFetch = (seen, data, paging) => async url => {
      seen.push(url)
      return { ok: true, status: 200, json: async () => ({ success: true, data, paging }) }
    }

    it('lists sessions since a moment', async () => {
      const seen = []
      const sessions = await listProviderSessions({ since: new Date('2026-11-18T00:00:00.000Z') }, {
        fetchImpl: fakeFetch(seen, { sessions: [{ id: 's1', associated_id: 'm1', status: 'LIVE', started_at: '2026-11-18T01:00:00.000Z', ended_at: null, transcription_minutes_consumed: 1.5 }] }, { total_count: 1 })
      })
      expect(sessions).to.deep.equal([{ id: 's1', meetingId: 'm1', status: 'LIVE', startedAt: '2026-11-18T01:00:00.000Z', endedAt: null, captionSeconds: 90 }])
      expect(seen[0]).to.contain('/sessions?start_time=2026-11-18T00%3A00%3A00.000Z')
      expect(seen[0]).to.contain('page_no=1&per_page=100')
    })

    it('reads each person\'s time and whether they count as audio only', async () => {
      const participants = await listProviderSessionParticipants({ sessionId: 's1' }, {
        fetchImpl: fakeFetch([], {
          participants: [
            { id: 'a', custom_participant_id: '19644', joined_at: 'j', left_at: 'l', duration: 0.39045, peer_events: [{ preset_view_type: 'GROUP_CALL' }] },
            { id: 'b', custom_participant_id: 'spike-x', joined_at: 'j', left_at: null, duration: 2, peer_events: [{ preset_view_type: 'AUDIO_ROOM' }] }
          ]
        }, { total_count: 2 })
      })
      expect(participants).to.deep.equal([
        { id: 'a', userId: '19644', joinedAt: 'j', leftAt: 'l', seconds: 23, audioOnly: false },
        { id: 'b', userId: null, joinedAt: 'j', leftAt: null, seconds: 120, audioOnly: true }
      ])
    })
  })
})
