/* eslint-disable no-unused-expressions */
/* global bookshelf, Email, GroupMembership, User */
import crypto from 'crypto'
import express from 'express'
import jwt from 'jsonwebtoken'
import passport from 'passport'
import setup from '../../setup'
import factories from '../../setup/factories'
import { decodeHyloJWT } from '../../../lib/HyloJWT'
import { createUnsubscribeToken, readUnsubscribeToken } from '../../../lib/email/unsubscribeToken'
import { redactUrl } from '../../../lib/redactUrl'
const EmailController = require('../../../api/controllers/EmailController')
const UserController = require('../../../api/controllers/UserController')

const DAY = 24 * 60 * 60

describe('EmailController', () => {
  let user, other, group, otherGroup, space

  const call = async (action, { token, headers = {}, body = {} } = {}) => {
    const req = factories.mock.request()
    const res = factories.mock.response()
    if (token !== undefined) req.params.token = token
    Object.assign(req, { headers, body })
    await EmailController[action](req, res)
    return res
  }
  const unsubscribe = token => call('unsubscribe', { token })
  const tokenFor = (opts, person = user) => createUnsubscribeToken({ userId: person.id, ...opts })
  const membershipSettings = async (groupId, person = user) =>
    (await GroupMembership.forPair(person.id, groupId).fetch()).get('settings')
  const userSettings = async (person = user) => (await User.find(person.id, {}, false)).get('settings')
  const allSettings = async () => ({
    users: await bookshelf.knex('users').select('id', 'settings').orderBy('id'),
    memberships: await bookshelf.knex('group_memberships').select('id', 'settings').orderBy('id')
  })

  beforeEach(async () => {
    await setup.clearDb()
    user = await factories.user({ active: true, settings: { locale: 'es', comment_notifications: 'both', dm_notifications: 'email' } }).save()
    other = await factories.user({ active: true, settings: { comment_notifications: 'both' } }).save()
    group = await factories.group({ name: 'Gardeners' }).save()
    otherGroup = await factories.group().save()
    space = await factories.group({ name: 'Tools', type: 'space', parent_id: group.id }).save()
    const settings = { sendEmail: true, sendPushNotifications: true, digestFrequency: 'daily', postNotifications: 'all' }
    for (const g of [group, otherGroup, space]) await g.addMembers([user.id, other.id], { settings })
  })

  describe('one click', () => {
    it('sets only that group\'s digest to Never', async () => {
      const before = await membershipSettings(group.id)
      const res = await unsubscribe(tokenFor({ kind: 'group_digest', groupId: group.id }))
      expect(res.body).to.deep.equal({ success: true })
      expect(await membershipSettings(group.id)).to.deep.equal({ ...before, digestFrequency: 'never' })
      expect((await membershipSettings(otherGroup.id)).digestFrequency).to.equal('daily')
      expect((await membershipSettings(group.id, other)).digestFrequency).to.equal('daily')
    })

    it('changes the parent group\'s membership for a space', async () => {
      await unsubscribe(tokenFor({ kind: 'group_digest', groupId: space.id }))
      await unsubscribe(tokenFor({ kind: 'group_email', groupId: space.id }))
      expect(await membershipSettings(group.id)).to.include({ digestFrequency: 'never', sendEmail: false })
      expect(await membershipSettings(space.id)).to.include({ digestFrequency: 'daily', sendEmail: true })
    })

    it('changes the space membership when the person is not in the parent group', async () => {
      await bookshelf.knex('group_memberships').where({ user_id: user.id, group_id: group.id }).update({ active: false })
      await unsubscribe(tokenFor({ kind: 'group_email', groupId: space.id }))
      expect((await membershipSettings(space.id)).sendEmail).to.equal(false)
    })

    it('sets every group on the combined digest\'s frequency to Never', async () => {
      const weekly = await factories.group().save()
      await weekly.addMembers([user.id], { settings: { digestFrequency: 'weekly', sendEmail: true } })
      await unsubscribe(tokenFor({ kind: 'combined_digest', frequency: 'daily' }))
      expect((await membershipSettings(group.id)).digestFrequency).to.equal('never')
      expect((await membershipSettings(otherGroup.id)).digestFrequency).to.equal('never')
      expect((await membershipSettings(weekly.id)).digestFrequency).to.equal('weekly')
      expect((await membershipSettings(group.id, other)).digestFrequency).to.equal('daily')
    })

    it('switches off email from that group', async () => {
      await unsubscribe(tokenFor({ kind: 'group_email', groupId: group.id }))
      expect(await membershipSettings(group.id)).to.include({ sendEmail: false, sendPushNotifications: true, digestFrequency: 'daily' })
      expect((await membershipSettings(otherGroup.id)).sendEmail).to.equal(true)
    })

    it('stops comment and message email but keeps push and every other setting', async () => {
      await unsubscribe(tokenFor({ kind: 'comment_digest' }))
      expect(await userSettings()).to.deep.equal({ locale: 'es', comment_notifications: 'push', dm_notifications: 'email' })
      await unsubscribe(tokenFor({ kind: 'message_digest' }))
      expect(await userSettings()).to.deep.equal({ locale: 'es', comment_notifications: 'push', dm_notifications: 'none' })
      await unsubscribe(tokenFor({ kind: 'comment_digest' }))
      expect((await userSettings()).comment_notifications).to.equal('push')
    })

    it('does not lose settings saved at the same time', async () => {
      await Promise.all([
        unsubscribe(tokenFor({ kind: 'comment_digest' })),
        unsubscribe(tokenFor({ kind: 'message_digest' })),
        bookshelf.knex('users').where({ id: user.id }).update({ settings: bookshelf.knex.raw('settings || \'{"theme":"ocean"}\'::jsonb') })
      ])
      expect(await userSettings()).to.deep.equal({ locale: 'es', comment_notifications: 'push', dm_notifications: 'none', theme: 'ocean' })
    })

    it('changes nothing for email without a single switch', async () => {
      const before = await allSettings()
      const res = await unsubscribe(tokenFor({ kind: 'other' }))
      expect(res.body).to.deep.equal({ success: true })
      expect(await allSettings()).to.deep.equal(before)
    })
  })

  describe('a GET', () => {
    it('only redirects to the page, with the token out of the query string', async () => {
      const before = await allSettings()
      const token = tokenFor({ kind: 'group_digest', groupId: group.id })
      const res = await call('unsubscribePage', { token })
      expect(res.redirected).to.equal(`${process.env.PROTOCOL}://${process.env.DOMAIN}/email/unsubscribe#token=${token}`)
      expect(await allSettings()).to.deep.equal(before)
    })
  })

  describe('describeUnsubscribe', () => {
    it('says what would stop and changes nothing', async () => {
      const before = await allSettings()
      const describe = async opts => (await call('describeUnsubscribe', { token: tokenFor(opts) })).body
      expect(await describe({ kind: 'group_digest', groupId: space.id })).to.deep.equal({ kind: 'group_digest', frequency: null, groupName: 'Gardeners' })
      expect(await describe({ kind: 'combined_digest', frequency: 'weekly' })).to.deep.equal({ kind: 'combined_digest', frequency: 'weekly', groupName: null })
      expect(await describe({ kind: 'other' })).to.deep.equal({ kind: 'other', frequency: null, groupName: null })
      expect(await allSettings()).to.deep.equal(before)
    })
  })

  describe('the token', () => {
    const expectRefused = async token => {
      const before = await allSettings()
      for (const action of ['unsubscribe', 'describeUnsubscribe']) {
        const res = await call(action, { token })
        expect(res.statusCode).to.equal(400)
        // The same answer whatever the reason
        expect(res.body).to.deep.equal({ error: 'invalid-link' })
      }
      expect(await allSettings()).to.deep.equal(before)
    }

    it('is refused when missing, malformed or altered', async () => {
      const token = tokenFor({ kind: 'group_digest', groupId: group.id })
      const [header, payload, signature] = token.split('.')
      const claims = JSON.parse(Buffer.from(payload, 'base64url'))
      const altered = Buffer.from(JSON.stringify({ ...claims, sub: String(other.id) })).toString('base64url')
      const unsigned = Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')
      for (const bad of [undefined, '', 'x', [token], { token }, `${header}.${altered}.${signature}`, `${unsigned}.${payload}.`]) {
        await expectRefused(bad)
      }
    })

    it('expires after 60 days', async () => {
      const token = tokenFor({ kind: 'comment_digest' })
      const { iat, exp } = jwt.decode(token)
      expect(exp - iat).to.equal(60 * DAY)

      const realNow = Date.now
      try {
        Date.now = () => realNow() + (60 * DAY - 60) * 1000
        expect(readUnsubscribeToken(token)).to.include({ userId: String(user.id), kind: 'comment_digest' })
        Date.now = () => realNow() + (60 * DAY + 60) * 1000
        expect(readUnsubscribeToken(token)).to.equal(null)
        await expectRefused(token)
      } finally {
        Date.now = realNow
      }
    })

    it('is refused for a deactivated or deleted account', async () => {
      const token = tokenFor({ kind: 'comment_digest' })
      await user.save({ active: false }, { patch: true })
      await expectRefused(token)
      await user.sanelyDeleteUser({})
      await expectRefused(token)
      await expectRefused(createUnsubscribeToken({ userId: 987654321, kind: 'comment_digest' }))
    })

    it('can\'t be replaced by any other Hylo token', async () => {
      const claims = { action: 'notification_settings', purpose: 'email-unsubscribe', aud: 'email-unsubscribe', kind: 'comment_digest' }
      await expectRefused(user.generateJWT())
      await expectRefused(user.generateJWT(claims))
      await expectRefused(Email.formToken(group.id, user.id))
      await expectRefused(await user.generateToken())
      // Signed with the OIDC key itself, as raw bytes, instead of the secret derived for unsubscribing
      await expectRefused(jwt.sign({ kind: 'comment_digest' }, process.env.OIDC_KEYS.split(',')[0],
        { algorithm: 'HS256', audience: 'email-unsubscribe', subject: String(user.id) }))
    })

    it('doesn\'t log anyone in or open the notification settings', async () => {
      const token = tokenFor({ kind: 'comment_digest' })
      expect(() => decodeHyloJWT(token)).to.throw()

      const login = await new Promise(resolve => {
        const strategy = Object.create(passport._strategy('jwt'))
        strategy.success = () => resolve('logged in')
        strategy.fail = () => resolve('refused')
        strategy.error = () => resolve('refused')
        strategy.authenticate({ url: `/noo/login/jwt?token=${token}`, headers: {} })
      })
      expect(login).to.equal('refused')

      for (const action of ['getNotificationSettings', 'updateNotificationSettings']) {
        const req = factories.mock.request()
        const res = factories.mock.response()
        req.params.token = token
        await UserController[action](req, res)
        expect(res.statusCode).to.equal(403)
      }
    })

    it('still works after a new signing key is put first', async () => {
      const token = tokenFor({ kind: 'comment_digest' })
      const keys = process.env.OIDC_KEYS
      const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
      const newKey = Buffer.from(privateKey.export({ type: 'pkcs1', format: 'pem' })).toString('base64')
      try {
        process.env.OIDC_KEYS = `${newKey},${keys}`
        expect(readUnsubscribeToken(token)).to.include({ kind: 'comment_digest' })
        process.env.OIDC_KEYS = newKey
        expect(readUnsubscribeToken(token)).to.equal(null)
      } finally {
        process.env.OIDC_KEYS = keys
      }
    })

    it('is left out of the request log', () => {
      expect(redactUrl('/noo/email/unsubscribe?token=abc.def&x=1')).to.equal('/noo/email/unsubscribe?token=[redacted]&x=1')
      expect(redactUrl('/noo/login/jwt?u=1&token=abc')).to.equal('/noo/login/jwt?u=1&token=[redacted]')
      expect(redactUrl('/noo/graphql')).to.equal('/noo/graphql')
      expect(redactUrl(undefined)).to.equal('')
    })
  })

  describe('events', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const now = () => Math.floor(Date.now() / 1000)
    let previousKey, eventId

    const sign = (rawBody, timestamp, key = privateKey) => ({
      'x-twilio-email-event-webhook-timestamp': String(timestamp),
      'x-twilio-email-event-webhook-signature': crypto.sign('sha256', Buffer.concat([Buffer.from(String(timestamp)), rawBody]), key).toString('base64')
    })
    const signedBatch = (events, timestamp = now()) => {
      const body = Buffer.from(JSON.stringify(events))
      return { body, headers: sign(body, timestamp) }
    }
    const newEvent = attrs => ({ sg_event_id: `test-${process.pid}-${Date.now()}-${eventId++}`, email: user.get('email'), timestamp: now(), ...attrs })
    const post = (...events) => call('events', signedBatch(events))
    const complaint = attrs => newEvent({ event: 'spamreport', ...attrs })
    const bounce = attrs => newEvent({ event: 'bounce', type: 'bounce', reason: `550 no such user ${user.get('email')}`, ...attrs })

    before(() => {
      eventId = 0
      previousKey = process.env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY
    })

    beforeEach(() => {
      process.env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    })

    after(() => {
      if (previousKey === undefined) delete process.env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY
      else process.env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY = previousKey
    })

    it('refuses a missing, wrong, altered or old signature, and everything while the key is unset', async () => {
      const before = await allSettings()
      const { body, headers } = signedBatch([bounce(), complaint({ category: ['hylo_kind:comment_digest'] })])
      const stranger = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey
      const refused = [
        { body, headers: {} },
        { body, headers: { ...headers, 'x-twilio-email-event-webhook-signature': 'AAAA' } },
        { body, headers: sign(body, now(), stranger) },
        { body: Buffer.concat([body, Buffer.from(' ')]), headers },
        { body: JSON.parse(body), headers },
        { body, headers: sign(body, now() - 11 * 60) },
        { body, headers: sign(body, now() + 11 * 60) },
        { body, headers: { ...sign(body, now() - 11 * 60), 'x-twilio-email-event-webhook-timestamp': String(now()) } }
      ]
      for (const request of refused) {
        expect((await call('events', request)).statusCode).to.equal(403)
      }
      delete process.env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY
      expect((await call('events', { body, headers })).statusCode).to.equal(403)
      expect(await allSettings()).to.deep.equal(before)
    })

    it('marks an address that bounces, keeping other settings and storing only a short reason', async () => {
      expect((await post(bounce({ email: user.get('email').toUpperCase() }))).body).to.deep.equal({ success: true })
      const { email_undeliverable: mark, ...rest } = await userSettings()
      expect(Object.keys(mark).sort()).to.deep.equal(['at', 'reason'])
      expect(mark.reason).to.equal('bounce')
      expect(rest).to.deep.equal({ locale: 'es', comment_notifications: 'both', dm_notifications: 'email' })
      expect(await userSettings(other)).not.to.have.property('email_undeliverable')
    })

    it('marks an address when a send is dropped as bounced or invalid', async () => {
      await post(newEvent({ event: 'dropped', reason: 'Bounced Address' }), newEvent({ event: 'dropped', reason: 'Invalid', email: other.get('email') }))
      expect((await userSettings()).email_undeliverable.reason).to.equal('dropped_bounced')
      expect((await userSettings(other)).email_undeliverable.reason).to.equal('dropped_invalid')
    })

    it('ignores blocked bounces, other drops, other events and unknown addresses', async () => {
      const before = await allSettings()
      const res = await post(
        bounce({ type: 'blocked' }),
        newEvent({ event: 'dropped', reason: 'Spam Reporting Address' }),
        newEvent({ event: 'dropped', reason: 'constructor' }),
        newEvent({ event: 'delivered' }),
        newEvent({ event: 'deferred' }),
        bounce({ email: 'nobody@example.com' }),
        { event: 'bounce', type: 'bounce' },
        null
      )
      expect(res.body).to.deep.equal({ success: true })
      expect(await allSettings()).to.deep.equal(before)
    })

    it('switches off the kind of email a complaint is about', async () => {
      await post(complaint({ category: ['x', 'hylo_kind:group_email', `hylo_group:${group.id}`] }))
      expect((await membershipSettings(group.id)).sendEmail).to.equal(false)
      expect((await membershipSettings(otherGroup.id)).sendEmail).to.equal(true)

      await post(complaint({ category: 'hylo_kind:comment_digest' }))
      expect((await userSettings()).comment_notifications).to.equal('push')
    })

    it('changes nothing for a complaint about essential or unknown email', async () => {
      const before = await allSettings()
      await post(
        complaint({ category: ['hylo_kind:essential'] }),
        complaint({ category: ['hylo_kind:other'] }),
        complaint({ category: ['hylo_kind:group_email', 'hylo_group:1 or 1=1'] }),
        complaint({ category: ['hylo_kind:constructor'] }),
        complaint({})
      )
      expect(await allSettings()).to.deep.equal(before)
    })

    it('applies an event once, so a replayed batch can\'t undo a later choice', async () => {
      const batch = signedBatch([complaint({ category: ['hylo_kind:comment_digest'] }), bounce()])
      await call('events', batch)
      expect((await userSettings()).comment_notifications).to.equal('push')

      await user.save({ settings: { comment_notifications: 'both' } }, { patch: true })
      expect((await call('events', batch)).body).to.deep.equal({ success: true })
      // The same events signed again, as SendGrid does when it resends
      await call('events', { body: batch.body, headers: sign(batch.body, now()) })
      expect(await userSettings()).to.deep.equal({ comment_notifications: 'both' })
    })

    it('asks SendGrid to send the batch again when an event can\'t be saved', async () => {
      const batch = signedBatch([bounce()])
      await bookshelf.knex.raw('alter table users rename column settings to settings_away')
      try {
        expect((await call('events', batch)).statusCode).to.equal(500)
      } finally {
        await bookshelf.knex.raw('alter table users rename column settings_away to settings')
      }
      expect((await call('events', batch)).body).to.deep.equal({ success: true })
      expect((await userSettings()).email_undeliverable.reason).to.equal('bounce')
    })

    it('answers 400 to a signed batch that is not a list', async () => {
      expect((await call('events', signedBatch({ event: 'bounce' }))).statusCode).to.equal(400)
      const body = Buffer.from('{')
      expect((await call('events', { body, headers: sign(body, now()) })).statusCode).to.equal(400)
    })

    it('gets the raw body through the app\'s middleware', async () => {
      // Not imported at the top: that loads all of GraphQL before Sails reloads its modules, and specs that
      // mock a shared module then hold a different copy of it
      const { default: customMiddleware } = require('../../../config/customMiddleware')
      const app = express()
      customMiddleware(app)
      app.post('/noo/hook/email-events', EmailController.events)
      const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)) })
      try {
        // Spacing that JSON.parse and JSON.stringify would not keep
        const body = Buffer.from(` [ ${JSON.stringify(bounce())} ]\r\n`)
        const res = await fetch(`http://127.0.0.1:${server.address().port}/noo/hook/email-events`, {
          method: 'POST', body, headers: { 'Content-Type': 'application/json', ...sign(body, now()) }
        })
        expect(res.status).to.equal(200)
        expect((await userSettings()).email_undeliverable.reason).to.equal('bounce')
      } finally {
        await new Promise(resolve => server.close(resolve))
      }
    })
  })
})
