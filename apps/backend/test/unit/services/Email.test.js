import fs from 'fs'
import os from 'os'
import path from 'path'
import { mockify, unspyify } from '../../setup/helpers'

const nock = require('nock')
const Module = require('module')
const root = require('root-path')
require(root('test/setup'))
const { normalizeLocaleToFull } = require(root('lib/localeHelpers'))

const SENDWITHUS_SEND_PATH = '/api/v1_0/send'

// A fresh Email.js built on the REAL sendwithus client with a key set, bypassing the stub in test/setup/core.js,
// so only Email.js's own guard stands between a send and the network.
const loadEmailWithRealClient = key => {
  process.env.SENDWITHUS_KEY = key
  const emailPath = root('api/services/Email.js')
  const realSendwithusPath = require.resolve('sendwithus')
  const stubbedRequire = Module.prototype.require
  Module.prototype.require = function (id) {
    return stubbedRequire.call(this, id === 'sendwithus' ? realSendwithusPath : id)
  }
  const cached = require.cache[emailPath]
  delete require.cache[emailPath]
  try {
    const loaded = require(emailPath)
    // This copy is evicted from the cache below, so callers that need its Sentry
    // cannot look the dependency up on the module the rest of the suite uses.
    const loadedModule = require.cache[emailPath]
    loaded.__sentry = loadedModule && loadedModule.children.find(m => m.id.endsWith(`${path.sep}lib${path.sep}sentry.js`))?.exports
    return loaded
  } finally {
    Module.prototype.require = stubbedRequire
    // keep the instance the rest of the suite (and sails' global Email) uses
    if (cached) require.cache[emailPath] = cached
    else delete require.cache[emailPath]
  }
}

describe('Email', function () {
  describe('reply address', () => {
    // this expects dev environment variables:
    // INBOUND_EMAIL_SALT=FFFFAAAA123456789
    // INBOUND_EMAIL_DOMAIN=inbound-staging.hylo.com
    // PLAY_APP_SECRET=quxgrault12345678
    const postId = '7823'
    const userId = '5942'
    const email = 'reply-8c26a271fe72895d4e3c20a6893d9c0ee9c9041235c9ce207c0a627196396807@inbound-staging.hylo.com'

    describe('.postReplyAddress', () => {
      it('encrypts the post and user ids', () => {
        expect(Email.postReplyAddress(postId, userId)).to.equal(email)
      })
    })

    describe('.decodePostReplyAddress', () => {
      it('works with human-readable formats', () => {
        var address = `"${email}" <${email}>`

        expect(Email.decodePostReplyAddress(address)).to.deep.equal({postId, userId})
      })
    })
  })

  // #1722: sendwithus delivers mail sent with a *test* key to the account owner, so tests must never send.
  describe('in tests', () => {
    let previousEnv

    beforeEach(() => {
      previousEnv = {
        NODE_ENV: process.env.NODE_ENV,
        SENDWITHUS_KEY: process.env.SENDWITHUS_KEY,
        DISABLE_EMAIL_SENDING: process.env.DISABLE_EMAIL_SENDING
      }
      nock.disableNetConnect()
    })

    afterEach(() => {
      Object.entries(previousEnv).forEach(([key, value]) => {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      })
      nock.enableNetConnect()
    })

    const interceptSendwithus = () =>
      nock('https://api.sendwithus.com').post(/.*/).reply(200, { success: true })

    it('blanks SENDWITHUS_KEY and stubs the sendwithus client', done => {
      expect(previousEnv.SENDWITHUS_KEY).to.equal('')
      require('sendwithus')('test_dummy').send({}, err => {
        expect(err.message).to.match(/stubbed in tests/)
        done()
      })
    })

    it('does not send under NODE_ENV=test even with a real client and a key', async () => {
      const scope = interceptSendwithus()
      const RealEmail = loadEmailWithRealClient('test_dummy')

      expect(await RealEmail.sendSimpleEmail('someone@example.com', 'tem_x', {})).to.equal(false)
      expect(await RealEmail.sendPasswordReset({ email: 'someone@example.com', templateData: {} })).to.equal(false)
      expect(await RealEmail.sendInvitation('someone@example.com', { inviter_name: 'Joe' })).to.equal(false)
      expect(await RealEmail.sendCommentDigest({ email: 'someone@example.com', data: {} })).to.equal(false)
      expect(scope.isDone()).to.equal(false)
    })

    it('does not send when DISABLE_EMAIL_SENDING=1 (isolated E2E backend)', async () => {
      const scope = interceptSendwithus()
      const RealEmail = loadEmailWithRealClient('test_dummy')
      process.env.NODE_ENV = 'development'
      process.env.DISABLE_EMAIL_SENDING = '1'

      expect(await RealEmail.sendSimpleEmail('someone@example.com', 'tem_x', {})).to.equal(false)
      expect(scope.isDone()).to.equal(false)
    })

    it('would reach sendwithus outside tests (shows the checks above can see a send)', async () => {
      const scope = interceptSendwithus()
      const RealEmail = loadEmailWithRealClient('test_dummy')
      process.env.NODE_ENV = 'development'
      delete process.env.DISABLE_EMAIL_SENDING

      expect(await RealEmail.sendSimpleEmail('someone@example.com', 'tem_x', {})).to.deep.equal({ success: true })
      expect(scope.isDone()).to.equal(true)
    })

    it('sends task notifications with the Task Notification template', async () => {
      let body
      const scope = nock('https://api.sendwithus.com')
        .post(/.*/, b => { body = b; return true })
        .reply(200, { success: true })
      const RealEmail = loadEmailWithRealClient('test_dummy')
      process.env.NODE_ENV = 'development'
      delete process.env.DISABLE_EMAIL_SENDING

      const data = {
        email_settings_url: 'https://www.hylo.com/my/notifications',
        group_name: 'Gardeners',
        message: 'Joe assigned you to "Mend the fence"',
        subject: 'Joe assigned you to "Mend the fence"',
        task_title: 'Mend the fence',
        task_url: 'https://www.hylo.com/groups/gardeners/post/1'
      }
      const result = await RealEmail.sendTaskNotification({
        email: 'someone@example.com',
        locale: 'es',
        sender: { address: 'reply@example.com', reply_to: 'reply@example.com', name: 'Joe (via Hylo)' },
        data
      })

      expect(result).to.deep.equal({ success: true })
      expect(scope.isDone()).to.equal(true)
      expect(body.email_id).to.equal('tem_kbQqxKxXh6pJwCFTMjHfym46')
      expect(body.recipient).to.deep.equal({ address: 'someone@example.com' })
      expect(body.email_data).to.deep.equal(data)
      expect(body.locale).to.equal(normalizeLocaleToFull('es'))
      expect(body.sender.name).to.equal('Joe (via Hylo)')
      expect(body.sender.reply_to).to.equal('reply@example.com')
    })
  })

  describe('suppressed recipients', () => {
    const factories = require(root('test/setup/factories'))
    let previousEnv

    beforeEach(async () => {
      previousEnv = {
        NODE_ENV: process.env.NODE_ENV,
        SENDWITHUS_KEY: process.env.SENDWITHUS_KEY,
        DISABLE_EMAIL_SENDING: process.env.DISABLE_EMAIL_SENDING
      }
      await factories.user({
        email: 'Bounced@Example.com',
        email_suppressed_at: new Date(),
        email_suppressed_reason: 'bounce'
      }).save()
      await factories.user({ email: 'reachable@example.com' }).save()
      // The send guard refuses NODE_ENV=test, so leave that mode to see what would reach SendWithUs
      process.env.NODE_ENV = 'development'
      delete process.env.DISABLE_EMAIL_SENDING
      nock.disableNetConnect()
    })

    afterEach(async () => {
      Object.entries(previousEnv).forEach(([key, value]) => {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      })
      nock.cleanAll()
      nock.enableNetConnect()
      await bookshelf.knex('users').whereIn('email', ['Bounced@Example.com', 'reachable@example.com']).del()
    })

    it('sends nothing to a user whose address is suppressed, through every sender', async () => {
      const scope = nock('https://api.sendwithus.com').post(/.*/).reply(200, { success: true })
      const RealEmail = loadEmailWithRealClient('test_dummy')

      // bulk and transactional, simple and with options, in a different case than the stored address
      expect(await RealEmail.sendSimpleEmail('bounced@example.com', 'tem_x', {})).to.equal(false)
      expect(await RealEmail.sendPasswordReset({ email: 'bounced@example.com', templateData: {} })).to.equal(false)
      expect(await RealEmail.sendCommentDigest({ email: 'BOUNCED@example.com', data: {} })).to.equal(false)
      expect(await RealEmail.sendExportMembersList({ email: 'bounced@example.com', data: {} })).to.equal(false)
      expect(scope.isDone()).to.equal(false)
    })

    it('still sends to other users and to addresses with no account', async () => {
      const scope = nock('https://api.sendwithus.com').post(/.*/).times(2).reply(200, { success: true })
      const RealEmail = loadEmailWithRealClient('test_dummy')

      expect(await RealEmail.sendSimpleEmail('reachable@example.com', 'tem_x', {})).to.deep.equal({ success: true })
      expect(await RealEmail.sendSimpleEmail('no-account@example.com', 'tem_x', {})).to.deep.equal({ success: true })
      expect(scope.isDone()).to.equal(true)
    })

    it('sends when the suppression lookup fails', async () => {
      const scope = nock('https://api.sendwithus.com').post(/.*/).reply(200, { success: true })
      const RealEmail = loadEmailWithRealClient('test_dummy')
      const EmailEvents = require(root('api/services/EmailEvents'))
      mockify(EmailEvents, 'findSuppression', () => Promise.reject(new Error('database is away')))

      try {
        expect(await RealEmail.sendSimpleEmail('bounced@example.com', 'tem_x', {})).to.deep.equal({ success: true })
        expect(scope.isDone()).to.equal(true)
      } finally {
        unspyify(EmailEvents, 'findSuppression')
      }
    })
  })

  // #1789: templates named in NATIVE_EMAIL_TEMPLATES are rendered here and sent through SendGrid
  describe('rendered in the repo', () => {
    const ENV_KEYS = [
      'DISABLE_EMAIL_SENDING', 'EMAIL_FILE_DIR', 'EMAIL_PROVIDER', 'EMAIL_TRANSPORT',
      'NATIVE_EMAIL_TEMPLATES', 'NODE_ENV', 'SENDGRID_API_KEY', 'SENDWITHUS_KEY'
    ]
    let previousEnv, dir, RealEmail

    const interceptSendwithus = () =>
      nock('https://api.sendwithus.com').post(/.*/).reply(200, { success: true })

    const writtenEmail = () => {
      const file = fs.readdirSync(dir).find(f => f.endsWith('.json'))
      return file && JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
    }

    beforeEach(() => {
      previousEnv = {}
      ENV_KEYS.forEach(key => { previousEnv[key] = process.env[key] })
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hylo-email-test-'))
      RealEmail = loadEmailWithRealClient('test_dummy')
      mockify(RealEmail.__sentry, 'error', () => {})
      // the send guard refuses NODE_ENV=test
      process.env.NODE_ENV = 'development'
      delete process.env.DISABLE_EMAIL_SENDING
      delete process.env.EMAIL_PROVIDER
      process.env.EMAIL_FILE_DIR = dir
      process.env.EMAIL_TRANSPORT = 'file'
      process.env.NATIVE_EMAIL_TEMPLATES = 'Password_Reset,Dumb_Template'
      nock.disableNetConnect()
    })

    afterEach(() => {
      ENV_KEYS.forEach(key => {
        if (previousEnv[key] === undefined) delete process.env[key]
        else process.env[key] = previousEnv[key]
      })
      unspyify(RealEmail.__sentry, 'error')
      fs.rmSync(dir, { force: true, recursive: true })
      nock.cleanAll()
      nock.enableNetConnect()
    })

    it('sends a listed template without SendWithUs', async () => {
      const scope = interceptSendwithus()

      const result = await RealEmail.sendPasswordReset({
        email: 'someone@example.com',
        locale: 'es',
        templateData: { login_url: 'https://hylo.com/reset' }
      })

      expect(result).to.equal(true)
      expect(scope.isDone()).to.equal(false)
      const email = writtenEmail()
      expect(email.to).to.equal('someone@example.com')
      expect(email.subject).to.equal('Restablece tu contraseña de Hylo')
      expect(email.from).to.deep.equal({ address: process.env.EMAIL_SENDER, name: 'The Team at Hylo' })
      // an account email: no `Precedence: bulk`
      expect(email.headers).to.deep.equal({ 'X-Auto-Response-Suppress': 'All' })
    })

    it('keeps sending other templates through SendWithUs', async () => {
      const scope = interceptSendwithus()

      const result = await RealEmail.sendPostNotification({ email: 'someone@example.com', data: {} })

      expect(result).to.deep.equal({ success: true })
      expect(scope.isDone()).to.equal(true)
      expect(writtenEmail()).to.equal(undefined)
    })

    it('passes the sender, reply address and bulk header through', async () => {
      const result = await RealEmail.sendRawEmail({
        email: 'someone@example.com',
        data: { body: '<p>Hello</p>', subject: 'A notice' },
        extraOptions: { sender: { address: 'dev+bot@hylo.com', name: 'Hylo Platform Alerts', reply_to: 'reply@hylo.com' } }
      })

      expect(result).to.equal(true)
      const email = writtenEmail()
      expect(email.subject).to.equal('A notice')
      expect(email.from).to.deep.equal({ address: 'dev+bot@hylo.com', name: 'Hylo Platform Alerts' })
      expect(email.replyTo).to.equal('reply@hylo.com')
      expect(email.headers.Precedence).to.equal('bulk')
    })

    it('falls back to SendWithUs when the email cannot be rendered', async () => {
      const scope = interceptSendwithus()

      // the raw email template needs a subject
      const result = await RealEmail.sendRawEmail({ email: 'someone@example.com', data: { body: 'hi' } })

      expect(result).to.deep.equal({ success: true })
      expect(scope.isDone()).to.equal(true)
      expect(writtenEmail()).to.equal(undefined)
      const [, , extra] = RealEmail.__sentry.error.__spy.calls[0]
      expect(extra).to.include({ provider: 'native', stage: 'render' })
    })

    it('sends through SendGrid, tagged with the template name', async () => {
      process.env.EMAIL_TRANSPORT = 'sendgrid'
      process.env.SENDGRID_API_KEY = 'SG.test'
      let body
      const sendgrid = nock('https://api.sendgrid.com')
        .post('/v3/mail/send', b => { body = b; return true })
        .reply(202, '', { 'x-message-id': 'abc123' })

      const result = await RealEmail.sendPasswordReset({
        email: 'someone@example.com',
        templateData: { login_url: 'https://hylo.com/reset' }
      })

      expect(result).to.equal(true)
      expect(sendgrid.isDone()).to.equal(true)
      expect(body.personalizations[0].to).to.deep.equal([{ email: 'someone@example.com' }])
      expect(body.subject).to.equal('Reset your Hylo password')
      expect(body.categories).to.deep.equal(['Password_Reset'])
      expect(body.custom_args).to.deep.equal({ hylo_template: 'Password_Reset' })
      expect(body.headers).to.deep.equal({ 'X-Auto-Response-Suppress': 'All' })
      expect(body.content.map(c => c.type)).to.deep.equal(['text/plain', 'text/html'])
    })

    it('resolves false when SendGrid refuses, without falling back or naming the recipient', async () => {
      process.env.EMAIL_TRANSPORT = 'sendgrid'
      process.env.SENDGRID_API_KEY = 'SG.test'
      const sendgrid = nock('https://api.sendgrid.com').post('/v3/mail/send').reply(500, { errors: [{ message: 'nope' }] })
      const sendwithus = interceptSendwithus()

      const result = await RealEmail.sendPasswordReset({
        email: 'failing-recipient@example.com',
        templateData: { login_url: 'https://hylo.com/reset' }
      })

      expect(result).to.equal(false)
      expect(sendgrid.isDone()).to.equal(true)
      expect(sendwithus.isDone()).to.equal(false)
      const [error, , extra] = RealEmail.__sentry.error.__spy.calls[0]
      expect(extra).to.include({ provider: 'native', stage: 'transport' })
      expect(JSON.stringify([error.message, extra])).to.not.contain('failing-recipient')
    })

    it('still sends nothing under NODE_ENV=test', async () => {
      process.env.NODE_ENV = 'test'

      const result = await RealEmail.sendPasswordReset({ email: 'someone@example.com', templateData: {} })

      expect(result).to.equal(false)
      expect(writtenEmail()).to.equal(undefined)
    })
  })

  describe('delivery failures', () => {
    const recipient = 'failing-recipient@example.com'
    let previousEnv

    beforeEach(() => {
      previousEnv = {
        NODE_ENV: process.env.NODE_ENV,
        SENDWITHUS_KEY: process.env.SENDWITHUS_KEY,
        DISABLE_EMAIL_SENDING: process.env.DISABLE_EMAIL_SENDING
      }
      // The send guard refuses NODE_ENV=test. These tests have to leave that mode
      // so a nocked SendWithUs response can exercise the failure report.
      process.env.NODE_ENV = 'development'
      delete process.env.DISABLE_EMAIL_SENDING
      nock.disableNetConnect()
    })

    afterEach(() => {
      Object.entries(previousEnv).forEach(([key, value]) => {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      })
      nock.cleanAll()
      nock.enableNetConnect()
    })

    it('resolves false and reports the template to Sentry without the recipient', async () => {
      nock('https://api.sendwithus.com').post(SENDWITHUS_SEND_PATH).reply(500, { success: false })
      const RealEmail = loadEmailWithRealClient('test_dummy')
      const realSentry = RealEmail.__sentry
      mockify(realSentry, 'error', () => {})

      try {
        const result = await RealEmail.sendPostNotification({ email: recipient, data: { post: { title: 'hi' } } })

        expect(result).to.equal(false)
        expect(realSentry.error).to.have.been.called.exactly(1)
        const [error, , extra] = realSentry.error.__spy.calls[0]
        expect(error).to.be.an.instanceof(Error)
        expect(extra.templateId).to.equal('tem_cPYpXw7d9pCdm6M8QmtPvPGG')
        expect(extra.statusCode).to.equal(500)
        expect(JSON.stringify(extra)).not.to.contain(recipient)
      } finally {
        unspyify(realSentry, 'error')
      }
    })

    it('resolves the SendWithUs response when the send succeeds', async () => {
      nock('https://api.sendwithus.com').post(SENDWITHUS_SEND_PATH).reply(200, { success: true, status: 'OK' })
      const RealEmail = loadEmailWithRealClient('test_dummy')
      const realSentry = RealEmail.__sentry
      mockify(realSentry, 'error', () => {})

      try {
        const result = await RealEmail.sendPostNotification({ email: recipient, data: {} })

        expect(result).to.deep.equal({ success: true, status: 'OK' })
        expect(realSentry.error).not.to.have.been.called()
      } finally {
        unspyify(realSentry, 'error')
      }
    })
  })

  describe('headers', () => {
    let sentBody
    let previousEnv
    let RealEmail

    beforeEach(() => {
      previousEnv = {
        NODE_ENV: process.env.NODE_ENV,
        SENDWITHUS_KEY: process.env.SENDWITHUS_KEY,
        DISABLE_EMAIL_SENDING: process.env.DISABLE_EMAIL_SENDING
      }
      process.env.NODE_ENV = 'development'
      delete process.env.DISABLE_EMAIL_SENDING
      nock.disableNetConnect()
      RealEmail = loadEmailWithRealClient('test_dummy')
    })

    afterEach(() => {
      Object.entries(previousEnv).forEach(([key, value]) => {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      })
      nock.cleanAll()
      nock.enableNetConnect()
    })

    const captureSend = () => {
      sentBody = null
      nock('https://api.sendwithus.com')
        .post(SENDWITHUS_SEND_PATH, body => { sentBody = body; return true })
        .reply(200, { success: true })
    }

    it('sends account emails without Precedence: bulk', async () => {
      for (const send of ['sendPasswordReset', 'sendEmailVerification', 'sendFinishRegistration', 'sendEmailChangeRequested']) {
        captureSend()
        await RealEmail[send]({ email: 'member@example.com', templateData: {}, locale: 'es' })
        expect(sentBody.headers, send).to.deep.equal({ 'X-Auto-Response-Suppress': 'All' })
        expect(sentBody.locale, send).to.equal('es-ES')
        expect(sentBody.sender.name, send).to.equal('The Team at Hylo')
      }
    })

    it('sends purchase and refund receipts without Precedence: bulk', async () => {
      for (const send of ['sendPurchaseConfirmation', 'sendTrackAccessPurchased', 'sendSubscriptionRenewed', 'sendRefundProcessed']) {
        captureSend()
        await RealEmail[send]({ email: 'member@example.com', data: {}, locale: 'en' })
        expect(sentBody.headers, send).to.deep.equal({ 'X-Auto-Response-Suppress': 'All' })
      }
    })

    it('keeps Precedence: bulk on digests and notifications', async () => {
      captureSend()
      await RealEmail.sendSimpleEmail('member@example.com', 'tem_t7rmGfJKvqXrvmrVWJjjWkg4', {}, { version: 'Spaces' })
      expect(sentBody.headers).to.deep.equal({ Precedence: 'bulk', 'X-Auto-Response-Suppress': 'All' })

      captureSend()
      await RealEmail.sendCommentDigest({ email: 'member@example.com', data: {} })
      expect(sentBody.headers).to.deep.equal({ Precedence: 'bulk', 'X-Auto-Response-Suppress': 'All' })
    })
  })
})
