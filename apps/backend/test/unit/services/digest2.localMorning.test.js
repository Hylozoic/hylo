/* eslint-disable no-unused-expressions */
/* global bookshelf */
import { DateTime } from 'luxon'
import { range, uniq } from 'lodash'
import { updateMe } from '../../../api/graphql/mutations'
import { sendAllDigests } from '../../../lib/group/digest2'
import { isValidTimezone, latestSlot, saveTimezone, windowFor } from '../../../lib/group/digest2/localMorning'
import factories from '../../setup/factories'
import { mockify, unspyify } from '../../setup/helpers'
import setup from '../../setup'

const PACIFIC = 'America/Los_Angeles'
const time = (iso, zone = 'UTC') => DateTime.fromISO(iso, { zone })
const utcIso = dateTime => dateTime.toUTC().toISO()

describe('digest send times', () => {
  describe('isValidTimezone', () => {
    it('accepts IANA names, including old aliases that browsers still report', () => {
      for (const name of ['Europe/Berlin', 'Asia/Calcutta', 'America/Argentina/Buenos_Aires', 'Etc/GMT+12', 'UTC']) {
        expect(isValidTimezone(name), name).to.equal(true)
      }
    })

    it('rejects everything else', () => {
      for (const value of [null, undefined, '', 5, {}, 'Mars/Base', '+05:30', 'local', "x' or 1=1", 'A'.repeat(65)]) {
        expect(isValidTimezone(value), String(value)).to.equal(false)
      }
    })
  })

  describe('latestSlot', () => {
    const slot = (type, zone, at) => utcIso(latestSlot(type, zone, time(at)))

    it('is 08:00 in the time zone, also for half-hour and 45-minute offsets', () => {
      expect(slot('daily', 'Asia/Kolkata', '2026-06-10T03:00Z')).to.equal('2026-06-10T02:30:00.000Z')
      expect(slot('daily', 'Asia/Kolkata', '2026-06-10T02:00Z')).to.equal('2026-06-09T02:30:00.000Z')
      expect(slot('daily', 'Asia/Kathmandu', '2026-06-10T03:00Z')).to.equal('2026-06-10T02:15:00.000Z')
    })

    it('is noon Pacific without a valid time zone', () => {
      expect(slot('daily', null, '2026-06-10T20:00Z')).to.equal('2026-06-10T19:00:00.000Z')
      expect(slot('daily', 'Mars/Base', '2026-06-10T20:00Z')).to.equal('2026-06-10T19:00:00.000Z')
    })

    it('stays at 08:00 when the clocks change', () => {
      expect(slot('daily', 'Europe/Berlin', '2026-03-28T12:00Z')).to.equal('2026-03-28T07:00:00.000Z')
      expect(slot('daily', 'Europe/Berlin', '2026-03-29T12:00Z')).to.equal('2026-03-29T06:00:00.000Z')
      expect(slot('daily', 'Europe/Berlin', '2026-10-24T12:00Z')).to.equal('2026-10-24T06:00:00.000Z')
      expect(slot('daily', 'Europe/Berlin', '2026-10-25T12:00Z')).to.equal('2026-10-25T07:00:00.000Z')
    })

    it('is on the local Wednesday for weekly digests', () => {
      // 2026-06-10 is a Wednesday. In Auckland it starts on Tuesday, UTC.
      expect(slot('weekly', 'Pacific/Auckland', '2026-06-09T20:00Z')).to.equal('2026-06-09T20:00:00.000Z')
      expect(slot('weekly', 'Pacific/Auckland', '2026-06-09T19:00Z')).to.equal('2026-06-02T20:00:00.000Z')
      expect(slot('weekly', null, '2026-06-10T19:00Z')).to.equal('2026-06-10T19:00:00.000Z')
    })
  })

  describe('windowFor', () => {
    const slot = time('2026-06-10T08:00', 'Europe/Berlin')
    const start = (type, sentFor) => utcIso(windowFor(type, slot, sentFor)[0])

    it('starts where the last digest ended, at most two days or weeks back', () => {
      expect(start('daily', '2026-06-08T19:00:00.000Z')).to.equal('2026-06-08T19:00:00.000Z')
      expect(start('daily', '2026-05-01T06:00:00.000Z')).to.equal('2026-06-08T06:00:00.000Z')
      expect(start('weekly', '2026-05-01T06:00:00.000Z')).to.equal('2026-05-27T06:00:00.000Z')
    })

    it('is one day or week without a last digest', () => {
      expect(start('daily', null)).to.equal('2026-06-09T06:00:00.000Z')
      expect(start('weekly', null)).to.equal('2026-06-03T06:00:00.000Z')
    })
  })

  describe('hourly runs', () => {
    let author, sent, previousEmailNotificationsEnabled, respond

    const createMember = async (groups, { settings = {}, frequency = 'daily', membership = {}, joinedAt = '2025-01-01T00:00Z', ...attrs } = {}) => {
      const user = await factories.user({ active: true, settings, ...attrs }).save()
      for (const group of [].concat(groups)) {
        await group.addMembers([user.id], { settings: { sendEmail: true, digestFrequency: frequency, ...membership } })
      }
      await bookshelf.knex('group_memberships').where({ user_id: user.id }).update({ created_at: joinedAt })
      return user
    }

    const createPost = async (group, at, name) => {
      const post = await factories.post({ user_id: author.id, type: 'discussion', name, created_at: at.toJSDate() }).save()
      await PostMembership.forge({ post_id: post.id, group_id: group.id }).save()
    }

    const markers = async (user, key = 'dailyDigestSentFor') =>
      (await bookshelf.knex('group_memberships').where({ user_id: user.id }).orderBy('group_id').pluck('settings')).map(s => s[key])

    const run = (at, type = 'daily') => sendAllDigests(type, { at: typeof at === 'string' ? time(at) : at })
    const sentTo = user => sent.filter(email => email.to === user.get('email'))
    const titlesTo = user => sentTo(user).flatMap(email => email.titles)

    before(() => {
      previousEmailNotificationsEnabled = process.env.EMAIL_NOTIFICATIONS_ENABLED
      process.env.EMAIL_NOTIFICATIONS_ENABLED = 'true'
    })

    beforeEach(async () => {
      await setup.clearDb()
      author = await factories.user().save()
      sent = []
      respond = () => ({ success: true })
      mockify(Email, 'sendSimpleEmail', async (to, template, data) => {
        const result = respond(to)
        if (result) sent.push({ to, titles: (data.discussions || []).map(post => post.title), unified: data.unified })
        return result
      })
    })

    afterEach(() => unspyify(Email, 'sendSimpleEmail'))

    after(async () => {
      process.env.EMAIL_NOTIFICATIONS_ENABLED = previousEmailNotificationsEnabled
      await setup.clearDb()
    })

    describe('without lost or repeated posts', function () {
      this.timeout(120000)

      /**
       * Runs the job every hour from the release to `end`, with a post at every half hour. The old
       * job sent everyone's last digest at `oldSend`. Each member then has to receive every post
       * from there up to their last digest exactly once.
       */
      const simulate = async ({ type = 'daily', oldSend, release, end, postEvery = 1, members }) => {
        const group = await factories.group().save()
        const isPostTime = hour => Math.round(hour.diff(oldSend, 'hours').hours) % postEvery === 0
        for (let hour = oldSend.minus({ hours: 12 }); hour < end; hour = hour.plus({ hours: 1 })) {
          if (isPostTime(hour)) await createPost(group, hour.plus({ minutes: 30 }), utcIso(hour.plus({ minutes: 30 })))
        }
        for (const member of members) member.user = await createMember(group, { frequency: type, settings: member.timezone && !member.savedAt ? { timezone: member.timezone } : {} })

        const sendTimes = new Map(members.map(member => [member, []]))
        for (let hour = release; hour <= end; hour = hour.plus({ hours: 1 })) {
          // The scheduler starts a little after the hour
          const at = hour.plus({ minutes: 1 })
          const before = sent.length
          await run(at, type)
          for (const member of members) {
            if (sent.slice(before).some(email => email.to === member.user.get('email'))) sendTimes.get(member).push(at)
            if (member.savedAt >= hour && member.savedAt < hour.plus({ hours: 1 })) {
              await saveTimezone(member.user.id, member.timezone, member.savedAt.toJSDate())
            }
          }
        }

        const minGap = type === 'daily' ? 8 : 72
        for (const member of members) {
          const label = `${member.timezone} ${member.savedAt ? 'saved ' + utcIso(member.savedAt) : ''}`
          const times = sendTimes.get(member)
          expect(times.length, `${label}: emails`).to.equal(sentTo(member.user).length)
          expect(times.length, `${label}: emails`).to.be.at.least(member.atLeast)
          times.slice(1).forEach((at, i) => expect(at.diff(times[i], 'hours').hours, `${label}: gap`).to.be.at.least(minGap - 1))

          const titles = titlesTo(member.user).sort()
          expect(uniq(titles).length, `${label}: repeated posts`).to.equal(titles.length)
          const [lastMarker] = await markers(member.user, `${type}DigestSentFor`)
          const expected = []
          for (let hour = oldSend; hour < end; hour = hour.plus({ hours: 1 })) {
            const postedAt = utcIso(hour.plus({ minutes: 30 }))
            if (isPostTime(hour) && postedAt <= lastMarker) expected.push(postedAt)
          }
          expect(titles, `${label}: posts`).to.deep.equal(expected)
        }
      }

      const ZONES = ['Europe/Berlin', 'Pacific/Auckland', 'America/New_York', 'Asia/Kolkata', 'Asia/Kathmandu', PACIFIC]

      it('daily: time zones that appear at any hour after the release', async () => {
        const oldSend = time('2026-06-08T12:00', PACIFIC)
        const members = [
          { timezone: null, atLeast: 3 },
          ...ZONES.flatMap(timezone => range(1, 28, 4).map(hours => ({
            timezone, savedAt: oldSend.plus({ hours, minutes: 20 }), atLeast: 2
          })))
        ]
        await simulate({ oldSend, release: oldSend.plus({ hours: 1 }), end: oldSend.plus({ days: 3, hours: 2 }), postEvery: 3, members })
      })

      it('weekly: time zones that appear around the send day', async () => {
        const oldSend = time('2026-06-03T12:00', PACIFIC)
        const members = [
          { timezone: null, atLeast: 2 },
          ...ZONES.flatMap(timezone => [3, 140, 150, 160, 166, 170].map(hours => ({
            timezone, savedAt: oldSend.plus({ hours, minutes: 20 }), atLeast: 1
          })))
        ]
        await simulate({ type: 'weekly', oldSend, release: oldSend.plus({ hours: 1 }), end: oldSend.plus({ days: 15 }), postEvery: 8, members })
      })

      for (const [name, start] of [['US clocks forward', '2026-03-06'], ['EU clocks forward', '2026-03-27'], ['EU clocks back', '2026-10-23'], ['US clocks back', '2026-10-30']]) {
        it(`daily: ${name}`, async () => {
          const oldSend = time(`${start}T12:00`, PACIFIC)
          const members = [null, 'Europe/Berlin', 'America/New_York', 'Asia/Kolkata'].map(timezone =>
            ({ timezone, savedAt: timezone && oldSend.plus({ hours: 2 }), atLeast: 3 }))
          await simulate({ oldSend, release: oldSend.plus({ hours: 1 }), end: oldSend.plus({ days: 4, hours: 2 }), postEvery: 2, members })
        })
      }

      it('daily: someone who moves between time zones', async () => {
        const group = await factories.group().save()
        const start = time('2026-06-08T12:00', PACIFIC)
        const user = await createMember(group)
        for (const hours of range(0, 24 * 6, 2)) await createPost(group, start.plus({ hours, minutes: 30 }), String(hours).padStart(3, '0'))
        const moves = { 20: 'America/New_York', 41: 'Asia/Tokyo', 66: 'Europe/Berlin', 90: 'Pacific/Honolulu' }
        for (const hours of range(0, 24 * 6)) {
          await run(start.plus({ hours, minutes: 1 }))
          if (moves[hours]) await saveTimezone(user.id, moves[hours], start.plus({ hours, minutes: 30 }).toJSDate())
        }
        const titles = titlesTo(user)
        expect(uniq(titles)).to.deep.equal(titles)
        expect(titles.slice().sort()).to.deep.equal(range(0, 24 * 6, 2).map(h => String(h).padStart(3, '0')).slice(0, titles.length))
        expect(sentTo(user).length).to.be.within(5, 7)
      })
    })

    it('sends at noon Pacific to someone with no time zone and no marker, once', async () => {
      const group = await factories.group().save()
      const user = await createMember(group)
      await createPost(group, time('2026-06-09T20:00Z'), 'Post')

      await run('2026-06-10T18:01Z')
      expect(sent).to.be.empty
      expect(await run('2026-06-10T19:01Z')).to.deep.equal([[group.id, 1]])
      await run('2026-06-10T19:30Z')
      await run('2026-06-10T20:01Z')
      expect(titlesTo(user)).to.deep.equal(['Post'])
      expect(await markers(user)).to.deep.equal(['2026-06-10T19:00:00.000Z'])
    })

    it('does not catch up a membership that never had a digest', async () => {
      const group = await factories.group().save()
      await createMember(group, { settings: { timezone: 'Europe/Berlin' } })
      await createPost(group, time('2026-06-09T20:00Z'), 'Post')
      await run('2026-06-10T07:01Z')
      expect(sent).to.be.empty
    })

    it('catches up a missed hour for 6 hours, then includes the missed day in the next digest', async () => {
      const group = await factories.group().save()
      const membership = { dailyDigestSentFor: '2026-06-09T06:00:00.000Z' }
      const user = await createMember(group, { settings: { timezone: 'Europe/Berlin' }, membership })
      const late = await createMember(group, { settings: { timezone: 'Europe/Berlin' }, membership })
      await createPost(group, time('2026-06-09T20:00Z'), 'Tuesday')
      await createPost(group, time('2026-06-10T07:00Z'), 'Wednesday')

      await bookshelf.knex('users').where({ id: late.id }).update({ active: false })
      await run('2026-06-10T11:01Z')
      expect(titlesTo(user)).to.deep.equal(['Tuesday'])

      await bookshelf.knex('users').where({ id: late.id }).update({ active: true })
      await run('2026-06-10T12:01Z')
      expect(sentTo(late)).to.be.empty
      await run('2026-06-11T06:01Z')
      expect(titlesTo(user)).to.deep.equal(['Tuesday', 'Wednesday'])
      expect(titlesTo(late).sort()).to.deep.equal(['Tuesday', 'Wednesday'])
    })

    it('sends one email when two runs overlap, for separate and combined digests', async () => {
      const groups = await Promise.all(range(3).map(() => factories.group().save()))
      const separate = await createMember(groups)
      const combined = await createMember(groups, { settings: { unified_email_digest: true } })
      for (const group of groups) await createPost(group, time('2026-06-09T20:00Z'), `Post ${group.id}`)

      await Promise.all(range(3).map(() => run('2026-06-10T19:01Z')))
      expect(titlesTo(separate).sort()).to.deep.equal(groups.map(group => `Post ${group.id}`).sort())
      expect(sentTo(separate)).to.have.length(3)
      expect(sentTo(combined)).to.have.length(1)
      expect(titlesTo(combined)).to.have.length(3)
    })

    for (const unified of [false, true]) {
      for (const [name, failure] of [
        ['is refused', () => false],
        ['throws', () => { throw new Error('template error') }]
      ]) {
        it(`tries again in the next hour when a ${unified ? 'combined' : 'separate'} send ${name}, even a first one`, async () => {
          const group = await factories.group().save()
          const user = await createMember(group, { settings: { unified_email_digest: unified } })
          const other = await createMember(group)
          await createPost(group, time('2026-06-09T20:00Z'), 'Post')

          const attempts = []
          respond = to => {
            attempts.push(to)
            return to === user.get('email') ? failure() : { success: true }
          }
          await run('2026-06-10T19:01Z')
          expect(attempts).to.include(user.get('email'))
          expect(sentTo(user)).to.be.empty
          expect(await markers(user)).to.deep.equal(['2026-06-09T19:00:00.000Z'])

          respond = () => ({ success: true })
          await run('2026-06-10T20:01Z')
          await run('2026-06-10T21:01Z')
          expect(titlesTo(user)).to.deep.equal(['Post'])
          expect(titlesTo(other)).to.deep.equal(['Post'])
        })
      }
    }

    it('leaves a group that failed to load for the next combined digest instead of sending a second one', async () => {
      const [good, broken] = [await factories.group().save(), await factories.group().save()]
      const combined = await createMember([good, broken], { settings: { unified_email_digest: true } })
      const separate = await createMember([good, broken])
      await createPost(good, time('2026-06-09T20:00Z'), 'Good')
      await createPost(broken, time('2026-06-09T20:00Z'), 'Broken')

      const findGroup = Group.find
      mockify(Group, 'find', (id, opts) => String(id) === String(broken.id)
        ? Promise.reject(new Error('group lookup failed'))
        : findGroup.call(Group, id, opts))
      try {
        await run('2026-06-10T19:01Z')
      } finally {
        unspyify(Group, 'find')
      }
      await run('2026-06-10T20:01Z')
      expect(titlesTo(combined)).to.deep.equal(['Good'])
      expect(titlesTo(separate)).to.deep.equal(['Good', 'Broken'])
      await run('2026-06-11T19:01Z')
      expect(titlesTo(combined)).to.deep.equal(['Good', 'Broken'])
      expect(sentTo(separate)).to.have.length(2)
    })

    it('marks a digest with nothing in it, so later posts wait for the next one', async () => {
      const group = await factories.group().save()
      const user = await createMember(group)
      await run('2026-06-10T19:01Z')
      expect(sent).to.be.empty
      expect(await markers(user)).to.deep.equal(['2026-06-10T19:00:00.000Z'])
    })

    it('keeps daily and weekly digests apart and sends weekly on the local Wednesday', async () => {
      const group = await factories.group().save()
      const daily = await createMember(group, { settings: { timezone: 'Pacific/Auckland' } })
      const weekly = await createMember(group, { settings: { timezone: 'Pacific/Auckland' }, frequency: 'weekly' })
      await createPost(group, time('2026-06-08T21:00Z'), 'Post')

      await run('2026-06-08T20:01Z', 'weekly')
      expect(sent).to.be.empty
      await run('2026-06-09T20:01Z', 'weekly')
      expect(sentTo(weekly)).to.have.length(1)
      expect(sentTo(daily)).to.be.empty
      await run('2026-06-09T20:01Z', 'daily')
      expect(sentTo(daily)).to.have.length(1)
      expect(sentTo(weekly)).to.have.length(1)
    })

    it('never sends to deactivated or deleted accounts, inactive memberships, or people without digests', async () => {
      const group = await factories.group().save()
      const deactivated = await createMember(group)
      await deactivated.save({ active: false }, { patch: true })
      const deleted = await createMember(group)
      await bookshelf.knex('users').where({ id: deleted.id }).update({ active: false, settings: null })
      const left = await createMember(group)
      await bookshelf.knex('group_memberships').where({ user_id: left.id }).update({ active: false })
      await createMember(group, { membership: { sendEmail: false } })
      await createMember(group, { frequency: 'never' })
      await createMember(group, { email: 'someone@demo.invalid' })
      const space = await factories.group({ type: 'space', parent_id: group.id }).save()
      await createMember(space)
      const closed = await factories.group({ active: false }).save()
      await createMember(closed)
      for (const g of [group, space, closed]) await createPost(g, time('2026-06-09T20:00Z'), 'Post')
      await run('2026-06-10T19:01Z')
      expect(sent).to.be.empty
    })

    it('does not send to someone who left between the listing and the send', async () => {
      const group = await factories.group().save()
      const first = await createMember(group)
      const second = await createMember(group)
      await createPost(group, time('2026-06-09T20:00Z'), 'Post')
      let leaving
      respond = to => {
        const other = to === first.get('email') ? second : first
        leaving = bookshelf.knex('users').where({ id: other.id }).update({ active: false }).then(() => {})
        return { success: true }
      }
      const { sendSimpleEmail } = Email
      mockify(Email, 'sendSimpleEmail', async (...args) => {
        const result = await sendSimpleEmail(...args)
        await leaving
        return result
      })
      await run('2026-06-10T19:01Z')
      expect(sent).to.have.length(1)
    })

    it('keeps a claim when a membership loaded before it is saved afterwards', async () => {
      const group = await factories.group().save()
      const user = await createMember(group, { membership: { dailyDigestSentFor: '2026-06-09T19:00:00.000Z' } })
      await createPost(group, time('2026-06-09T20:00Z'), 'Post')

      const membership = await GroupMembership.forPair(user.id, group.id).fetch()
      await run('2026-06-10T19:01Z')
      membership.addSetting({ lastReadAt: '2026-06-10T19:02:00.000Z' })
      membership.removeSetting('showJoinForm')
      await membership.save()

      const { settings } = await bookshelf.knex('group_memberships').where({ user_id: user.id }).first()
      expect(settings.dailyDigestSentFor).to.equal('2026-06-10T19:00:00.000Z')
      expect(settings.lastReadAt).to.equal('2026-06-10T19:02:00.000Z')
      expect(settings).to.not.have.property('showJoinForm')
      await run('2026-06-10T20:01Z')
      expect(sentTo(user)).to.have.length(1)
    })

    it('does not write or claim anything in a dry run', async () => {
      const group = await factories.group().save()
      const user = await createMember(group)
      await createPost(group, time('2026-06-09T20:00Z'), 'Post')
      expect(await sendAllDigests('daily', { at: time('2026-06-10T19:01Z'), dryRun: true })).to.deep.equal([[group.id, 1]])
      expect(sent).to.be.empty
      expect(await markers(user)).to.deep.equal([undefined])
    })

    describe('saving a time zone', () => {
      const settingsOf = async user => (await bookshelf.knex('users').where({ id: user.id }).first()).settings

      it('changes only the time zone and ignores invalid values', async () => {
        const user = await createMember(await factories.group().save(), { settings: { locale: 'de', dm_notifications: 'push' } })
        let me = await updateMe('session', user.id, { settings: { timezone: 'Europe/Berlin' } })
        expect(me.get('settings').timezone).to.equal('Europe/Berlin')
        me = await updateMe('session', user.id, { settings: { timezone: '+05:30', theme: 'forest' } })
        expect(me.get('settings').timezone).to.equal('Europe/Berlin')
        await updateMe('session', user.id, { settings: { timezone: 'Asia/Tokyo' } }, { isAdminLogin: true })
        expect(await settingsOf(user)).to.deep.equal({
          locale: 'de', dm_notifications: 'push', theme: 'forest', timezone: 'Europe/Berlin'
        })
      })

      it('works on an account with no settings', async () => {
        const user = await factories.user({ settings: null }).save()
        await bookshelf.knex('users').where({ id: user.id }).update({ settings: null })
        expect(await saveTimezone(user.id, 'Europe/Berlin')).to.equal(true)
        expect(await saveTimezone(user.id, 'Europe/Berlin')).to.equal(false)
        expect(await settingsOf(user)).to.deep.equal({ timezone: 'Europe/Berlin' })
      })

      it('records the last noon send, but not for people who joined after it', async () => {
        const group = await factories.group().save()
        const user = await createMember(group)
        const newcomer = await createMember(group, { joinedAt: '2026-06-10T05:00Z' })
        for (const { id } of [user, newcomer]) await saveTimezone(id, 'Europe/Berlin', new Date('2026-06-10T07:30Z'))
        expect(await markers(user)).to.deep.equal(['2026-06-09T19:00:00.000Z'])
        expect(await markers(newcomer)).to.deep.equal([undefined])
      })
    })
  })
})
