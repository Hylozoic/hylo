/* eslint-disable no-unused-expressions */
/* global bookshelf, EmailEvents */
const crypto = require('crypto')
const root = require('root-path')
const setup = require(root('test/setup'))
const factories = require(root('test/setup/factories'))
const { mockify, unspyify } = require(root('test/setup/helpers'))
const EmailEventsController = require(root('api/controllers/EmailEventsController'))

describe('EmailEventsController.sendgridWebhook', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  let req, res, user

  const sign = body => {
    const timestamp = String(Math.floor(Date.now() / 1000))
    req.body = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))
    req.headers['x-twilio-email-event-webhook-timestamp'] = timestamp
    req.headers['x-twilio-email-event-webhook-signature'] =
      crypto.sign('sha256', Buffer.concat([Buffer.from(timestamp), req.body]), privateKey).toString('base64')
  }

  const bounce = () => ({
    email: user.get('email'),
    event: 'bounce',
    sg_event_id: 'evt-bounce-1',
    sg_message_id: 'msg-1',
    timestamp: 1767000000,
    type: 'bounce'
  })

  beforeEach(async () => {
    await setup.clearDb()
    user = await factories.user({ email: 'someone@example.com' }).save()
    req = factories.mock.request()
    res = factories.mock.response()
    process.env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  })

  afterEach(() => {
    delete process.env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY
  })

  it('stores signed events and suppresses a hard-bounced user', async () => {
    sign([bounce(), { email: 'broken' }])

    await EmailEventsController.sendgridWebhook(req, res)

    expect(res.statusCode).to.equal(200)
    expect(res.body).to.deep.equal({ received: 2, skipped: 1, stored: 1, suppressed: 1 })
    expect((await bookshelf.knex('email_events')).length).to.equal(1)
    const fresh = await bookshelf.knex('users').where('id', user.id).first()
    expect(fresh.email_suppressed_reason).to.equal('bounce')
  })

  it('answers 200 when SendGrid sends the same batch again', async () => {
    sign([bounce()])
    await EmailEventsController.sendgridWebhook(req, res)

    res = factories.mock.response()
    await EmailEventsController.sendgridWebhook(req, res)

    expect(res.statusCode).to.equal(200)
    expect(res.body.stored).to.equal(0)
    expect((await bookshelf.knex('email_events')).length).to.equal(1)
  })

  it('refuses a body that does not match its signature', async () => {
    sign([bounce()])
    req.body = Buffer.from(req.body.toString().replace('someone@', 'someone-else@'))

    await EmailEventsController.sendgridWebhook(req, res)

    expect(res.statusCode).to.equal(403)
    expect((await bookshelf.knex('email_events')).length).to.equal(0)
  })

  it('refuses unsigned requests', async () => {
    req.body = Buffer.from(JSON.stringify([bounce()]))

    await EmailEventsController.sendgridWebhook(req, res)

    expect(res.statusCode).to.equal(403)
    expect((await bookshelf.knex('email_events')).length).to.equal(0)
  })

  it('refuses everything, signed or not, when the key is not configured', async () => {
    sign([bounce()])
    delete process.env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY

    await EmailEventsController.sendgridWebhook(req, res)

    expect(res.statusCode).to.equal(503)
    expect((await bookshelf.knex('email_events')).length).to.equal(0)
    const fresh = await bookshelf.knex('users').where('id', user.id).first()
    expect(fresh.email_suppressed_at).to.equal(null)
  })

  it('answers 400 to a signed body that is not a JSON array', async () => {
    sign(Buffer.from('not json'))
    await EmailEventsController.sendgridWebhook(req, res)
    expect(res.statusCode).to.equal(400)

    res = factories.mock.response()
    sign({ email: 'someone@example.com' })
    await EmailEventsController.sendgridWebhook(req, res)
    expect(res.statusCode).to.equal(400)
  })

  it('answers 500 so SendGrid retries when the events cannot be stored', async () => {
    sign([bounce()])
    mockify(EmailEvents, 'ingest', () => Promise.reject(new Error('insert failed for someone@example.com')))

    try {
      await EmailEventsController.sendgridWebhook(req, res)
      expect(res.statusCode).to.equal(500)
      expect(JSON.stringify(res.body)).not.to.include('someone@example.com')
    } finally {
      unspyify(EmailEvents, 'ingest')
    }
  })
})
