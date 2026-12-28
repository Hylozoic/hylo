/* eslint-disable no-unused-expressions */
import setup from '../../setup'
import factories from '../../setup/factories'
import { mockify, unspyify } from '../../setup/helpers'
import { locales } from '../../../lib/i18n/locales'
import { claim, sendFirstWeekEmails } from '../../../api/models/user/firstWeekEmails'
import { createRequestHandler } from '../../../api/graphql'
const UserController = require('../../../api/controllers/UserController')

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const FIND_GROUP_MARKER = 'lifecycle_find_group_sent_at'
const INTRODUCE_MARKER = 'lifecycle_introduce_sent_at'

describe('first-week emails', () => {
  const originalEnabled = process.env.EMAIL_NOTIFICATIONS_ENABLED
  let now, findGroup, introduce, group

  // Someone who finished sign-up this many days ago
  const newcomer = (days, { settings = {}, ...attrs } = {}) => factories.user({
    active: true,
    settings: {
      signup_in_progress: false,
      dm_notifications: 'both',
      comment_notifications: 'both',
      signup_completed_at: new Date(now.getTime() - days * DAY).toISOString(),
      ...settings
    },
    ...attrs
  }).save()

  const settingsOf = async user => (await bookshelf.knex('users').where({ id: user.id }).first('settings')).settings
  const recipients = list => list.map(opts => opts.email)
  const run = opts => sendFirstWeekEmails({ now, ...opts })
  const post = async (user, inGroup, attrs = {}) => {
    const p = await factories.post({ user_id: user.id, type: 'discussion', active: true, ...attrs }).save()
    await inGroup.posts().attach(p)
    return p
  }

  beforeEach(async () => {
    await setup.clearDb()
    process.env.EMAIL_NOTIFICATIONS_ENABLED = 'true'
    now = new Date()
    findGroup = []
    introduce = []
    mockify(Email, 'firstWeekTemplatesReady', () => ({ findGroup: true, introduce: true }))
    mockify(Email, 'sendFindGroupEmail', opts => { findGroup.push(opts); return Promise.resolve(true) })
    mockify(Email, 'sendIntroduceYourselfEmail', opts => { introduce.push(opts); return Promise.resolve(true) })
    group = await factories.group({ name: 'Seed Library' }).save()
  })

  afterEach(() => {
    unspyify(Email, 'firstWeekTemplatesReady')
    unspyify(Email, 'sendFindGroupEmail')
    unspyify(Email, 'sendIntroduceYourselfEmail')
    if (originalEnabled === undefined) delete process.env.EMAIL_NOTIFICATIONS_ENABLED
    else process.env.EMAIL_NOTIFICATIONS_ENABLED = originalEnabled
  })

  after(() => setup.clearDb())

  describe('finishing sign-up', () => {
    it('stores the time once and keeps every other setting', async () => {
      const user = await factories.user({ settings: { signup_in_progress: true, locale: 'de', tours_seen: ['a'] } }).save()
      await user.validateAndSave(null, { settings: { signup_in_progress: false } })
      const settings = await settingsOf(user)
      expect(new Date(settings.signup_completed_at).getTime()).to.be.closeTo(Date.now(), 60 * 1000)
      expect(settings).to.deep.include({ signup_in_progress: false, locale: 'de', tours_seen: ['a'] })
      // The saved model has it too, so a later save of the same model doesn't drop it
      expect(user.getSetting('signup_completed_at')).to.equal(settings.signup_completed_at)

      await user.validateAndSave(null, { settings: { signup_in_progress: false, locale: 'fr' } })
      expect((await settingsOf(user)).signup_completed_at).to.equal(settings.signup_completed_at)
    })

    it('stores nothing for an account that had already finished, or for other changes', async () => {
      const older = await factories.user({ settings: { signup_in_progress: false } }).save()
      await older.validateAndSave(null, { settings: { signup_in_progress: false } })
      expect(await settingsOf(older)).not.to.have.property('signup_completed_at')

      const inProgress = await factories.user({ settings: { signup_in_progress: true } }).save()
      await inProgress.validateAndSave(null, { settings: { locale: 'fr' } })
      expect(await settingsOf(inProgress)).not.to.have.property('signup_completed_at')
    })

    it('is stored through updateMe, but clients cannot set any of the keys themselves', async () => {
      const user = await factories.user({ settings: { signup_in_progress: true } }).save()
      const req = factories.mock.request()
      req.url = '/noo/graphql'
      req.method = 'POST'
      req.headers = { 'Content-Type': 'application/json' }
      req.session = { userId: user.id, destroy: () => {} }
      req.user = user
      const handler = createRequestHandler()
      const before = await settingsOf(user)
      const updateSettings = input => handler.inject({
        document: `mutation { updateMe(changes: { settings: { ${input} } }) { id } }`,
        serverContext: { req, res: factories.mock.response() }
      })

      for (const key of ['signupCompletedAt', 'signup_completed_at', 'lifecycleFindGroupSentAt', FIND_GROUP_MARKER, 'lifecycleIntroduceSentAt', INTRODUCE_MARKER]) {
        const { executionResult } = await updateSettings(`${key}: "2020-01-01T00:00:00.000Z"`)
        expect(executionResult.errors, key).to.have.length(1)
        expect(executionResult.errors[0].message).to.contain('is not defined by type "UserSettingsInput"')
      }
      expect(await settingsOf(user)).to.deep.equal(before)

      const { executionResult } = await updateSettings('signupInProgress: false')
      expect(executionResult.errors).to.be.undefined
      expect(await settingsOf(user)).to.have.property('signup_completed_at')
    })
  })

  describe('day 2, find a group', () => {
    it('goes out from 2 days after sign-up until the 2 catch-up days are over', async () => {
      const minute = 1 / (24 * 60)
      await newcomer(2 - minute)
      const first = await newcomer(2)
      const missedOne = await newcomer(3.5)
      const missedTwo = await newcomer(5 - minute)
      await newcomer(5)

      expect(await run()).to.deep.equal({ findGroup: 3, introduce: 0 })
      expect(recipients(findGroup)).to.have.members([first, missedOne, missedTwo].map(u => u.get('email')))
    })

    it('links to the Group Explorer and marks the person without touching other settings', async () => {
      const user = await newcomer(2.5, { name: 'Ada  Lovelace', settings: { tours_seen: ['a'] } })
      const before = await settingsOf(user)
      await run()
      const [{ data, locale }] = findGroup
      expect(locale).to.equal('en-US')
      expect(data.subject).to.equal('Find a group to join on Hylo')
      expect(data.first_name).to.equal('Ada')
      expect(data.explore_url).to.match(/\/public\/groups$/)
      const after = await settingsOf(user)
      expect(after).to.deep.equal({ ...before, [FIND_GROUP_MARKER]: after[FIND_GROUP_MARKER] })
      expect(after[FIND_GROUP_MARKER]).to.be.a('string')
    })

    it('skips members, accounts from before this existed, sign-ups in progress and inactive accounts', async () => {
      const member = await newcomer(2.5)
      await group.addMembers([member.id])
      await factories.user({ settings: { signup_in_progress: false }, created_at: new Date(now - 2.5 * DAY) }).save()
      await factories.user({ settings: null }).save()
      await newcomer(2.5, { settings: { signup_in_progress: true } })
      await newcomer(2.5, { active: false })
      const deleted = await newcomer(2.5)
      await deleted.sanelyDeleteUser({})

      expect(await run()).to.deep.equal({ findGroup: 0, introduce: 0 })
    })

    it('counts neither a group they left nor a deactivated group as membership', async () => {
      const left = await newcomer(2.5)
      await group.addMembers([left.id])
      await group.removeMembers([left.id])
      const inClosed = await newcomer(2.5)
      const closed = await factories.group({ active: false }).save()
      await closed.addMembers([inClosed.id])
      await run()
      expect(recipients(findGroup)).to.have.members([left.get('email'), inClosed.get('email')])
    })
  })

  describe('day 3, introduce yourself', () => {
    it('goes out from 3 days after sign-up until the 2 catch-up days are over', async () => {
      const minute = 1 / (24 * 60)
      const early = await newcomer(3 - minute)
      const first = await newcomer(3)
      const last = await newcomer(6 - minute)
      const late = await newcomer(6)
      await group.addMembers([early, first, last, late].map(u => u.id))

      expect(await run()).to.deep.equal({ findGroup: 0, introduce: 2 })
      expect(recipients(introduce)).to.have.members([first.get('email'), last.get('email')])
    })

    it('opens the composer in the first group they joined that is not a space or archived', async () => {
      const user = await newcomer(3.5)
      const archived = await factories.group({ status: 'archived' }).save()
      const space = await factories.group({ type: 'space', parent_id: group.id }).save()
      const later = await factories.group().save()
      for (const g of [archived, space, group, later]) await g.addMembers([user.id])

      await run()
      expect(introduce).to.have.length(1)
      const { data } = introduce[0]
      expect(data.subject).to.equal('Introduce yourself in Seed Library')
      expect(data.group_name).to.equal('Seed Library')
      const url = new URL(data.introduce_url)
      expect(url.pathname).to.match(new RegExp(`^/groups/${group.get('slug')}/`))
      expect(url.search).to.equal('?create=post&newPostType=discussion')
      expect((await settingsOf(user))[INTRODUCE_MARKER]).to.be.a('string')
    })

    it('skips people who posted there or in one of its spaces, but not for a deleted post or one elsewhere', async () => {
      const [poster, spacePoster, deletedPost, elsewhere] = await Promise.all([1, 2, 3, 4].map(() => newcomer(3.5)))
      await group.addMembers([poster, spacePoster, deletedPost, elsewhere].map(u => u.id))
      const space = await factories.group({ type: 'space', parent_id: group.id }).save()
      const other = await factories.group().save()
      await other.addMembers([elsewhere.id])
      await post(poster, group)
      await post(spacePoster, space, { type: 'chat' })
      await post(deletedPost, group, { active: false })
      await post(elsewhere, other)

      await run()
      expect(recipients(introduce)).to.have.members([deletedPost.get('email'), elsewhere.get('email')])
      expect(await settingsOf(poster)).not.to.have.property(INTRODUCE_MARKER)
    })

    it('skips a group that does not accept discussions, without a marker', async () => {
      const user = await newcomer(3.5)
      const closed = await factories.group({ accepted_post_types: JSON.stringify(['event']) }).save()
      await closed.addMembers([user.id])
      expect((await run()).introduce).to.equal(0)
      expect(await settingsOf(user)).not.to.have.property(INTRODUCE_MARKER)
    })

    it('skips deactivated accounts', async () => {
      const user = await newcomer(3.5, { active: false })
      await group.addMembers([user.id])
      expect((await run()).introduce).to.equal(0)
    })
  })

  describe('between the two emails', () => {
    it('someone who joins gets the second; someone who joins and posts, or never joins, does not', async () => {
      const [joins, posts, neither] = await Promise.all([1, 2, 3].map(() => newcomer(2.5)))
      expect(await run()).to.deep.equal({ findGroup: 3, introduce: 0 })
      await group.addMembers([joins.id, posts.id])
      await post(posts, group)

      now = new Date(now.getTime() + DAY)
      expect(await run()).to.deep.equal({ findGroup: 0, introduce: 1 })
      expect(recipients(introduce)).to.deep.equal([joins.get('email')])
      expect(await settingsOf(neither)).not.to.have.property(INTRODUCE_MARKER)
    })
  })

  describe('sending once', () => {
    it('sends nothing on a second run, or on a run that starts while the first is sending', async () => {
      const a = await newcomer(2.5)
      const b = await newcomer(3.5)
      await group.addMembers([b.id])
      const nested = []
      mockify(Email, 'sendFindGroupEmail', async opts => { findGroup.push(opts); nested.push(await run()); return true })

      await run()
      expect(nested).to.deep.equal([{ findGroup: 0, introduce: 1 }])
      await run()
      expect(recipients(findGroup)).to.deep.equal([a.get('email')])
      expect(recipients(introduce)).to.deep.equal([b.get('email')])
    })

    it('sends one email each when two runs start together', async () => {
      const users = await Promise.all([1, 2, 3, 4, 5].map(() => newcomer(2.5)))
      const results = await Promise.all([run(), run()])
      expect(results[0].findGroup + results[1].findGroup).to.equal(5)
      expect(recipients(findGroup)).to.have.members(users.map(u => u.get('email')))
      expect(findGroup).to.have.length(5)
    })

    it('lets only one of two waiting runs claim a person', async () => {
      const user = await newcomer(2.5)
      const waiting = async () => Number((await bookshelf.knex.raw(
        "select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like 'update \"users\"%'"
      )).rows[0].count)
      let claims
      await bookshelf.knex.transaction(async trx => {
        await trx('users').where({ id: user.id }).forUpdate().first('id')
        claims = [claim('findGroup', user.id, now), claim('findGroup', user.id, now)].map(c => c.then(r => r))
        // Until both have picked this person and wait for the row
        for (let tries = 0; tries < 300 && await waiting() < 2; tries++) await new Promise(resolve => setTimeout(resolve, 20))
      })
      expect((await Promise.all(claims)).sort()).to.deep.equal([false, true])
    })

    it('does not try again after a failed send, and carries on with the others', async () => {
      const users = [await newcomer(2.5), await newcomer(2.5), await newcomer(2.5)]
      const outcomes = [() => Promise.resolve(false), () => Promise.reject(new Error('down')), () => Promise.resolve(true)]
      mockify(Email, 'sendFindGroupEmail', opts => { findGroup.push(opts); return outcomes[findGroup.length - 1]() })

      expect(await run()).to.deep.equal({ findGroup: 1, introduce: 0 })
      expect(findGroup).to.have.length(3)
      for (const user of users) expect(await settingsOf(user)).to.have.property(FIND_GROUP_MARKER)
      await run()
      expect(findGroup).to.have.length(3)
    })

    it('checks again right before sending', async () => {
      await newcomer(2.5)
      const joins = await newcomer(2.5)
      const leaves = await newcomer(2.5)
      mockify(Email, 'sendFindGroupEmail', async opts => {
        findGroup.push(opts)
        await group.addMembers([joins.id])
        await bookshelf.knex('users').where({ id: leaves.id }).update({ active: false })
        return true
      })
      await run()
      expect(findGroup).to.have.length(1)
      expect(await settingsOf(joins)).not.to.have.property(FIND_GROUP_MARKER)
    })

    it('stops at the batch limit, and people who are skipped do not use it up', async () => {
      const skipped = await Promise.all([1, 2, 3].map(() => newcomer(3.5)))
      const due = await Promise.all([1, 2, 3].map(() => newcomer(3.5)))
      await group.addMembers([...skipped, ...due].map(u => u.id))
      for (const user of skipped) await post(user, group)

      expect((await run({ limit: 2 })).introduce).to.equal(2)
      expect((await run({ limit: 2 })).introduce).to.equal(1)
      expect(recipients(introduce)).to.have.members(due.map(u => u.get('email')))
    })
  })

  describe('without a template', () => {
    it('sends nothing and marks nobody, for each email on its own', async () => {
      const a = await newcomer(2.5)
      const b = await newcomer(3.5)
      await group.addMembers([b.id])

      mockify(Email, 'firstWeekTemplatesReady', () => ({ findGroup: false, introduce: false }))
      expect(await run()).to.deep.equal({ findGroup: 0, introduce: 0 })
      expect(await settingsOf(a)).not.to.have.property(FIND_GROUP_MARKER)
      expect(await settingsOf(b)).not.to.have.property(INTRODUCE_MARKER)

      mockify(Email, 'firstWeekTemplatesReady', () => ({ findGroup: false, introduce: true }))
      expect(await run()).to.deep.equal({ findGroup: 0, introduce: 1 })
      expect(findGroup).to.have.length(0)
      expect(await settingsOf(a)).not.to.have.property(FIND_GROUP_MARKER)
    })
  })

  describe('where email is switched off', () => {
    it('only sends to testers, and marks nobody else', async () => {
      process.env.EMAIL_NOTIFICATIONS_ENABLED = 'false'
      const tester = await newcomer(2.5)
      const other = await newcomer(2.5)
      mockify(User, 'isTester', id => Promise.resolve(String(id) === String(tester.id)))
      try {
        await run()
      } finally {
        unspyify(User, 'isTester')
      }
      expect(recipients(findGroup)).to.deep.equal([tester.get('email')])
      expect(await settingsOf(other)).not.to.have.property(FIND_GROUP_MARKER)
    })
  })

  describe('unsubscribing', () => {
    // Follows the link in an email to the page's endpoint, as someone who isn't logged in does
    const useLink = async (link, body) => {
      const url = new URL(link)
      expect(url.pathname).to.equal('/notifications')
      const req = factories.mock.request()
      const res = factories.mock.response()
      req.params.token = url.searchParams.get('token')
      req.body = body
      await UserController.updateNotificationSettings(req, res)
      expect(res.body).to.deep.equal({ message: 'Notification settings updated' })
    }

    for (const body of [{ unsubscribeAll: true }, { digestFrequency: 'never' }]) {
      it(`the link in the first email stops the second: ${JSON.stringify(body)}`, async () => {
        const [stops, stays] = [await newcomer(2.5), await newcomer(2.5)]
        await run()
        expect(findGroup).to.have.length(2)
        await useLink(findGroup[0].data.email_settings_url, body)
        // Joins afterwards, so the new membership has the default settings, with email on
        await group.addMembers([stops.id, stays.id])

        now = new Date(now.getTime() + DAY)
        await run()
        expect(recipients(introduce)).to.deep.equal([stays.get('email')])
      })
    }

    it('the link works in the second email too', async () => {
      const user = await newcomer(3.5)
      await group.addMembers([user.id])
      await run()
      await useLink(introduce[0].data.email_settings_url, { unsubscribeAll: true })
      expect(await settingsOf(user)).to.deep.include({ digest_frequency: 'never', [INTRODUCE_MARKER]: (await settingsOf(user))[INTRODUCE_MARKER] })
    })

    it('leaves out people who unsubscribed before either email', async () => {
      const everything = await newcomer(2.5, { settings: { digest_frequency: 'never', dm_notifications: 'none', comment_notifications: 'none', post_notifications: 'none' } })
      // The two email switches a logged-in person in no group has
      const switchedOff = await newcomer(2.5, { settings: { dm_notifications: 'push', comment_notifications: 'none' } })
      const messagesOnly = await newcomer(2.5, { settings: { dm_notifications: 'none' } })
      await run()
      expect(recipients(findGroup)).to.deep.equal([messagesOnly.get('email')])
      for (const user of [everything, switchedOff]) expect(await settingsOf(user)).not.to.have.property(FIND_GROUP_MARKER)
    })

    it('leaves out people who turned off email from the group', async () => {
      const user = await newcomer(3.5)
      await group.addMembers([user.id])
      await (await GroupMembership.forPair(user.id, group.id).fetch()).addSetting({ sendEmail: false }, true)
      expect((await run()).introduce).to.equal(0)
    })
  })

  describe('language', () => {
    it("uses the recipient's language", async () => {
      await newcomer(2.5, { settings: { locale: 'es' } })
      const french = await newcomer(3.5, { settings: { locale: 'fr' } })
      await group.addMembers([french.id])
      await run()
      expect(findGroup[0].locale).to.equal('es-ES')
      expect(findGroup[0].data.subject).to.equal('Encuentra un grupo al que unirte en Hylo')
      expect(introduce[0].locale).to.equal('fr-FR')
      expect(introduce[0].data.subject).to.equal('Présentez-vous dans Seed Library')
    })

    it('has both subjects in every locale', () => {
      const all = Object.values(locales)
      expect(new Set(all.map(l => l.findGroupEmailSubject())).size).to.equal(all.length)
      expect(new Set(all.map(l => l.introduceYourselfEmailSubject('Seed Library'))).size).to.equal(all.length)
      for (const l of all) expect(l.introduceYourselfEmailSubject('Seed Library')).to.contain('Seed Library')
    })
  })
})
