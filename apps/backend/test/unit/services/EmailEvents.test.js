/* eslint-disable no-unused-expressions */
/* global bookshelf */
const crypto = require('crypto')
const root = require('root-path')
const setup = require(root('test/setup'))
const factories = require(root('test/setup/factories'))
const EmailEvents = require(root('api/services/EmailEvents'))

describe('EmailEvents', () => {
  describe('.signatureStatus', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const body = Buffer.from(JSON.stringify([{ email: 'a@example.com', event: 'delivered' }]))
    const timestamp = '1767000000'
    const signedHeaders = (payload = body) => ({
      'x-twilio-email-event-webhook-signature':
        crypto.sign('sha256', Buffer.concat([Buffer.from(timestamp), payload]), privateKey).toString('base64'),
      'x-twilio-email-event-webhook-timestamp': timestamp
    })

    beforeEach(() => {
      process.env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
    })

    afterEach(() => {
      delete process.env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY
    })

    it('accepts a body signed with the configured key', () => {
      expect(EmailEvents.signatureStatus(signedHeaders(), body)).to.equal('valid')
    })

    it('rejects a body that was changed after signing', () => {
      const tampered = Buffer.from(body.toString().replace('delivered', 'spamreport'))
      expect(EmailEvents.signatureStatus(signedHeaders(), tampered)).to.equal('invalid')
    })

    it('rejects a different timestamp than the signed one', () => {
      const headers = { ...signedHeaders(), 'x-twilio-email-event-webhook-timestamp': '1767000001' }
      expect(EmailEvents.signatureStatus(headers, body)).to.equal('invalid')
    })

    it('rejects a signature made with another key', () => {
      const other = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
      const headers = {
        ...signedHeaders(),
        'x-twilio-email-event-webhook-signature':
          crypto.sign('sha256', Buffer.concat([Buffer.from(timestamp), body]), other.privateKey).toString('base64')
      }
      expect(EmailEvents.signatureStatus(headers, body)).to.equal('invalid')
    })

    it('rejects requests without the signature or timestamp header', () => {
      const { 'x-twilio-email-event-webhook-signature': signature, ...noSignature } = signedHeaders()
      const { 'x-twilio-email-event-webhook-timestamp': time, ...noTimestamp } = signedHeaders()
      expect(EmailEvents.signatureStatus(noSignature, body)).to.equal('invalid')
      expect(EmailEvents.signatureStatus(noTimestamp, body)).to.equal('invalid')
      expect(EmailEvents.signatureStatus({}, body)).to.equal('invalid')
    })

    it('rejects a body that is not the raw bytes', () => {
      expect(EmailEvents.signatureStatus(signedHeaders(), JSON.parse(body.toString()))).to.equal('invalid')
    })

    it('never accepts anything when no key is configured', () => {
      delete process.env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY
      expect(EmailEvents.signatureStatus(signedHeaders(), body)).to.equal('not-configured')
      expect(EmailEvents.signatureStatus({}, body)).to.equal('not-configured')
    })
  })

  describe('.ingest', () => {
    let user, other
    let counter = 0
    const event = attrs => ({
      email: user.get('email'),
      event: 'delivered',
      sg_event_id: `evt-${++counter}`,
      sg_message_id: 'msg-1.filter0001',
      timestamp: 1767000000,
      ...attrs
    })
    const stored = () => bookshelf.knex('email_events').orderBy('id')
    const reload = u => bookshelf.knex('users').where('id', u.id).first()

    beforeEach(async () => {
      await setup.clearDb()
      user = await factories.user({ email: 'Bouncy.Person@Example.com' }).save()
      other = await factories.user({ email: 'other@example.com' }).save()
    })

    it('stores events with the matching user, ignoring the case of the address', async () => {
      const result = await EmailEvents.ingest([
        event({ email: 'bouncy.person@example.COM', event: 'click', url: 'https://www.hylo.com/groups/x' }),
        event({ email: 'nobody@example.com', event: 'processed' })
      ])

      expect(result).to.deep.equal({ received: 2, skipped: 0, stored: 2, suppressed: 0 })
      const rows = await stored()
      expect(rows.length).to.equal(2)
      expect(String(rows[0].user_id)).to.equal(String(user.id))
      expect(rows[0].email).to.equal('bouncy.person@example.com')
      expect(rows[0].event).to.equal('click')
      expect(rows[0].url).to.equal('https://www.hylo.com/groups/x')
      expect(rows[0].sg_message_id).to.equal('msg-1.filter0001')
      expect(rows[0].occurred_at.toISOString()).to.equal(new Date(1767000000 * 1000).toISOString())
      expect(rows[1].user_id).to.equal(null)
      expect(rows[1].email).to.equal('nobody@example.com')
    })

    it('takes the template from the hylo_template custom argument, else the first category', async () => {
      await EmailEvents.ingest([
        event({ hylo_template: 'digest', category: ['other'] }),
        event({ category: ['post-notification', 'bulk'] }),
        event({ category: 'welcome' }),
        event()
      ])

      expect((await stored()).map(row => row.template)).to.deep.equal(['digest', 'post-notification', 'welcome', null])
    })

    it('stores an event once when SendGrid delivers it again', async () => {
      const first = event({ event: 'open' })
      const second = event()
      expect((await EmailEvents.ingest([first])).stored).to.equal(1)

      const result = await EmailEvents.ingest([first, second, second])
      expect(result).to.deep.equal({ received: 3, skipped: 0, stored: 1, suppressed: 0 })
      expect((await stored()).length).to.equal(2)
    })

    it('skips malformed events and stores the rest', async () => {
      const result = await EmailEvents.ingest([
        null,
        'nope',
        event({ email: undefined }),
        event({ sg_event_id: undefined }),
        event({ event: 42 }),
        event({ timestamp: 'yesterday' }),
        event({ timestamp: 1767000000 * 1e9 }),
        event({ sg_event_id: 'evt-\0' }),
        event({ event: 'dropped', reason: 'Bounced\0 Address', type: 'bounce' })
      ])

      expect(result).to.deep.equal({ received: 9, skipped: 8, stored: 1, suppressed: 0 })
      const rows = await stored()
      expect(rows.length).to.equal(1)
      expect(rows[0].reason).to.equal('Bounced Address')
      // `type` only means something on bounce events
      expect(rows[0].bounce_type).to.equal(null)
    })

    it('suppresses the user on a hard bounce', async () => {
      const result = await EmailEvents.ingest([
        event({ event: 'bounce', type: 'bounce', reason: '550 5.1.1 The email account does not exist' })
      ])

      expect(result.suppressed).to.equal(1)
      const row = (await stored())[0]
      expect(row.bounce_type).to.equal('bounce')
      expect(row.reason).to.equal('550 5.1.1 The email account does not exist')
      const fresh = await reload(user)
      expect(fresh.email_suppressed_reason).to.equal('bounce')
      expect(fresh.email_suppressed_at.toISOString()).to.equal(new Date(1767000000 * 1000).toISOString())
      expect((await reload(other)).email_suppressed_at).to.equal(null)
    })

    it('suppresses the user on a spam report', async () => {
      await EmailEvents.ingest([event({ event: 'spamreport' })])

      const fresh = await reload(user)
      expect(fresh.email_suppressed_reason).to.equal('spamreport')
      expect(fresh.email_suppressed_at).to.be.an.instanceof(Date)
    })

    it('does not suppress on blocked, deferred, dropped or unsubscribe events', async () => {
      const result = await EmailEvents.ingest([
        event({ event: 'bounce', type: 'blocked', reason: '554 blocked by policy' }),
        event({ event: 'deferred', response: '451 try again later' }),
        event({ event: 'dropped', reason: 'Bounced Address' }),
        event({ event: 'unsubscribe' })
      ])

      expect(result).to.deep.equal({ received: 4, skipped: 0, stored: 4, suppressed: 0 })
      const fresh = await reload(user)
      expect(fresh.email_suppressed_at).to.equal(null)
      expect(fresh.email_suppressed_reason).to.equal(null)
    })

    it('keeps the first suppression when more events arrive', async () => {
      await EmailEvents.ingest([event({ event: 'bounce', type: 'bounce' })])
      const result = await EmailEvents.ingest([event({ event: 'spamreport', timestamp: 1767009999 })])

      expect(result.suppressed).to.equal(0)
      const fresh = await reload(user)
      expect(fresh.email_suppressed_reason).to.equal('bounce')
      expect(fresh.email_suppressed_at.toISOString()).to.equal(new Date(1767000000 * 1000).toISOString())
    })

    it('still suppresses when a retried batch holds an event that was already stored', async () => {
      const bounce = event({ event: 'bounce', type: 'bounce' })
      await EmailEvents.ingest([bounce])
      await bookshelf.knex('users').where('id', user.id).update({ email_suppressed_at: null, email_suppressed_reason: null })

      const result = await EmailEvents.ingest([bounce])
      expect(result).to.deep.equal({ received: 1, skipped: 0, stored: 0, suppressed: 1 })
    })

    it('keeps the events when the user is deleted', async () => {
      await EmailEvents.ingest([event()])
      await bookshelf.knex('users').where('id', user.id).del()

      const rows = await stored()
      expect(rows.length).to.equal(1)
      expect(rows[0].user_id).to.equal(null)
    })
  })

  describe('.findSuppression', () => {
    let user

    beforeEach(async () => {
      await setup.clearDb()
      user = await factories.user({
        email: 'Gone@Example.com',
        email_suppressed_at: new Date(),
        email_suppressed_reason: 'bounce'
      }).save()
      await factories.user({ email: 'fine@example.com' }).save()
    })

    it('finds a suppressed address whatever its case', async () => {
      const suppression = await EmailEvents.findSuppression(' gone@example.COM ')
      expect(String(suppression.userId)).to.equal(String(user.id))
      expect(suppression.reason).to.equal('bounce')
    })

    it('is null for other users, unknown addresses and no address', async () => {
      expect(await EmailEvents.findSuppression('fine@example.com')).to.equal(null)
      expect(await EmailEvents.findSuppression('unknown@example.com')).to.equal(null)
      expect(await EmailEvents.findSuppression(undefined)).to.equal(null)
    })
  })
})
