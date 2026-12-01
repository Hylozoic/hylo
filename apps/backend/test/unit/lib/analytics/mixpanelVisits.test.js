import { expect } from 'chai'
import { backfillMixpanelVisits, eventDay, visitFromEvent } from '../../../../lib/analytics/mixpanelVisits'

const at = iso => new Date(iso).getTime() / 1000

describe('mixpanelVisits', () => {
  describe('visitFromEvent', () => {
    it('reads a signed-in web visit', () => {
      const visit = visitFromEvent({ event: 'Post Opened', properties: { distinct_id: '42', time: at('2025-03-04T10:00:00Z'), mp_lib: 'web' } })
      expect(visit).to.deep.equal({ day: '2025-03-04', userId: '42', platform: 'web' })
    })

    it('prefers $user_id over a device id', () => {
      const visit = visitFromEvent({ properties: { distinct_id: '$device:abc', $user_id: '7', time: at('2025-03-04T10:00:00Z'), mp_lib: 'react-native', $os: 'iOS' } })
      expect(visit).to.deep.equal({ day: '2025-03-04', userId: '7', platform: 'ios' })
    })

    it('skips events the backend sent for someone, logged-out events and Axolotl', () => {
      const time = at('2025-03-04T10:00:00Z')
      expect(visitFromEvent({ properties: { distinct_id: '42', time, mp_lib: 'node' } })).to.equal(null)
      expect(visitFromEvent({ properties: { distinct_id: '$device:abc', time, mp_lib: 'web' } })).to.equal(null)
      expect(visitFromEvent({ properties: { distinct_id: '13986', time, mp_lib: 'web' } })).to.equal(null)
      expect(visitFromEvent({})).to.equal(null)
    })
  })

  describe('eventDay', () => {
    it('uses UTC by default', () => {
      expect(eventDay(at('2025-03-04T23:30:00Z'))).to.equal('2025-03-04')
    })

    it('converts a project wall-clock time to its UTC day', () => {
      // 20:00 in Los Angeles on March 4 is 04:00 UTC on March 5.
      expect(eventDay(at('2025-03-04T20:00:00Z'), 'America/Los_Angeles')).to.equal('2025-03-05')
    })
  })

  describe('backfillMixpanelVisits', () => {
    it('writes one platform-wide row per person and day, and asks for each chunk', async () => {
      const urls = []
      const lines = [
        { properties: { distinct_id: '42', time: at('2025-03-04T10:00:00Z'), mp_lib: 'web' } },
        { properties: { distinct_id: '42', time: at('2025-03-04T11:00:00Z'), mp_lib: 'web' } },
        { properties: { distinct_id: '43', time: at('2025-03-05T11:00:00Z'), mp_lib: 'node' } },
        { properties: { distinct_id: '44', time: at('2025-03-05T11:00:00Z'), mp_lib: 'web' } }
      ].map(line => JSON.stringify(line)).join('\n') + '\nnot json\n'
      const fetchImpl = async url => {
        urls.push(url)
        return new Response(urls.length === 1 ? lines : '')
      }
      const writes = []
      const knex = { raw: async (sql, bindings) => writes.push({ sql, bindings }) }

      const total = await backfillMixpanelVisits(knex, {
        from: '2025-03-04',
        to: '2025-03-08',
        days: 2,
        env: { MIXPANEL_API_SECRET: 'secret' },
        fetchImpl
      })

      expect(urls).to.have.length(2)
      expect(urls[0]).to.include('from_date=2025-03-04').and.include('to_date=2025-03-05')
      expect(urls[1]).to.include('from_date=2025-03-06').and.include('to_date=2025-03-07')
      expect(total).to.equal(2)
      expect(writes[0].sql).to.include('insert into activity_days')
      expect(writes[0].bindings).to.deep.equal([['2025-03-04', '2025-03-05'], ['42', '44'], ['web', 'web']])
    })

    it('needs Mixpanel credentials', async () => {
      await expect(backfillMixpanelVisits({}, { from: '2025-03-04', to: '2025-03-05', env: {} })).to.be.rejectedWith(/MIXPANEL/)
    })
  })
})
