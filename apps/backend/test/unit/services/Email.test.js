const nock = require('nock')
const Module = require('module')
const root = require('root-path')
require(root('test/setup'))
const { normalizeLocaleToFull } = require(root('lib/localeHelpers'))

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
        return require(emailPath)
      } finally {
        Module.prototype.require = stubbedRequire
        // keep the instance the rest of the suite (and sails' global Email) uses
        if (cached) require.cache[emailPath] = cached
        else delete require.cache[emailPath]
      }
    }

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
})
