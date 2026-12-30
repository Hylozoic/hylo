const setup = require('../../setup')
const SessionController = require('../../../api/controllers/SessionController')
var factories = require('../../setup/factories')
var passport = require('passport')
const OIDCAdapter = require('../../../api/services/oidc/KnexAdapter')

describe('SessionController.findUser', () => {
  var u1, u2
  var findUser = SessionController.findUser

  before(() => {
    u1 = factories.user()
    u2 = factories.user()
    return Promise.all([u1.save(), u2.save()])
  })

  describe('with no directly linked user', () => {
    it('picks a user with matching email address', () => {
      return findUser('facebook', u2.get('email'), 'foo')
        .then(user => {
          expect(user.id).to.equal(u2.id)
        })
    })
  })

  describe('with a directly linked user', () => {
    before(() => {
      return LinkedAccount.create(u1.id, {type: 'facebook', profile: {id: 'foo'}})
    })

    after(() => {
      return LinkedAccount.query().where('user_id', u1.id).del()
    })

    it('returns that user, not one with a matching email address', () => {
      return findUser('facebook', u2.get('email'), 'foo')
        .then(user => {
          expect(user.id).to.equal(u1.id)
        })
    })
  })
})

describe('SessionController.upsertLinkedAccount', () => {
  var user, req, profile
  const upsertLinkedAccount = SessionController.upsertLinkedAccount
  const facebookUrl = 'http://facebook.com/foo'

  before(() => {
    profile = {
      id: 'foo',
      _json: {
        link: facebookUrl
      }
    }
    user = factories.user()
    return user.save()
      .then(() => {
        req = {session: {userId: user.id}}
      })
  })

  describe('with a directly linked user ', () => {
    before(() => {
      return LinkedAccount.create(user.id, {type: 'facebook', profile: {id: profile.id}})
    })

    after(() => {
      return LinkedAccount.query().where('user_id', user.id).del()
    })

    it('updates the user avatar from facebook', () => {
      return upsertLinkedAccount(req, 'facebook', profile)
        .then(() => user.refresh())
        .then(() => {
          expect(user.get('avatar_url')).to.contain('graph.facebook.com/foo/picture')
        })
    })
  })

  describe('when the social account belongs to another user', () => {
    let owner

    before(async () => {
      owner = await factories.user().save()
      await LinkedAccount.create(owner.id, { type: 'google', profile: { id: 'owned-by-someone-else' } })
    })

    after(() => LinkedAccount.query().where('user_id', owner.id).del())

    it('refuses to move it to the current user', async () => {
      await expect(upsertLinkedAccount(req, 'google', { id: 'owned-by-someone-else' }))
        .to.be.rejectedWith('linked-account-in-use')
      const account = await LinkedAccount.where({ provider_key: 'google', provider_user_id: 'owned-by-someone-else' }).fetch()
      expect(account.get('user_id')).to.equal(owner.id)
    })
  })
})

describe('SessionController', function () {
  var req, res, cat

  before(() => {
    req = factories.mock.request()
    res = factories.mock.response()
  })

  describe('.create', function () {
    before(() => {
      _.extend(req, {
        params: {
          email: 'iam@cat.org',
          password: 'password'
        }
      })

      cat = new User({name: 'Cat', email: 'iam@cat.org', active: true})
      return cat.save().then(() =>
        new LinkedAccount({
          provider_user_id: '$2a$10$UPh85nJvMSrm6gMPqYIS.OPhLjAMbZiFnlpjq1xrtoSBTyV6fMdJS',
          provider_key: 'password',
          user_id: cat.id
        }).save())
    })

    it('works with a valid username and password', function () {
      return SessionController.create(req, res)
        .then(() => User.find(cat.id))
        .then(user => {
          expect(res.status).not.to.have.been.called()
          expect(res.ok).to.have.been.called()
          expect(req.session.userId).to.equal(cat.id)
          expect(user.get('last_login_at').getTime()).to.be.closeTo(new Date().getTime(), 2000)
        })
    })
  })

  describe('.createWithToken', () => {
    var user, token

    before(() => {
      UserSession.login = spy(UserSession.login)
      user = factories.user()
      return user.save({created_at: new Date()})
        .then(() => user.generateToken())
        .then(t => token = t)
    })

    const tokenRequest = (method, params) => {
      const tokenReq = factories.mock.request()
      _.extend(tokenReq.params, { u: user.id, t: token }, params)
      tokenReq.method = method
      return tokenReq
    }

    it('does not log in with a valid token, and forwards web links to the linked page', () => {
      const next = Frontend.Route.evo.passwordSetting()
      const tokenReq = tokenRequest('GET', { n: next })
      const tokenRes = factories.mock.response()

      SessionController.createWithToken(tokenReq, tokenRes)

      expect(UserSession.login).not.to.have.been.called()
      expect(tokenReq.session.userId).to.equal(undefined)
      expect(tokenRes.redirected).to.equal(next)
    })

    it('sends web links without a next page to the login page', () => {
      const tokenRes = factories.mock.response()

      SessionController.createWithToken(tokenRequest('GET'), tokenRes)

      expect(tokenRes.redirected).to.equal(`${Frontend.Route.prefix}/login`)
    })

    it('rejects API (POST) requests', () => {
      let error
      const tokenRes = factories.mock.response()
      tokenRes.send = spy(function (msg) { error = msg })

      SessionController.createWithToken(tokenRequest('POST'), tokenRes)

      expect(UserSession.login).not.to.have.been.called()
      expect(tokenRes.statusCode).to.equal(422)
      expect(error).to.equal('Link expired')
    })
  })

  describe('.finishAppleOAuth', () => {
    const appleSigninAuth = require('apple-signin-auth').default
    let originalVerify, victim

    before(async () => {
      originalVerify = appleSigninAuth.verifyIdToken
      victim = await factories.user({ email: 'apple-victim@example.com' }).save()
    })

    after(() => {
      appleSigninAuth.verifyIdToken = originalVerify
    })

    it('ignores an email in the request body and uses the verified token email', async () => {
      appleSigninAuth.verifyIdToken = spy(async () => ({
        sub: 'apple-attacker-sub',
        email: 'attacker@privaterelay.appleid.com',
        email_verified: 'true'
      }))
      const appleReq = factories.mock.request()
      appleReq.body = {
        user: 'apple-attacker-sub',
        identityToken: 'token',
        email: victim.get('email'),
        fullName: { givenName: 'Apple', familyName: 'Attacker' }
      }
      appleReq.get = () => undefined
      const appleRes = factories.mock.response()

      await SessionController.finishAppleOAuth(appleReq, appleRes)

      expect(appleRes.ok).to.have.been.called()
      expect(appleReq.session.userId).to.not.equal(victim.id)
      const created = await User.where({ email: 'attacker@privaterelay.appleid.com' }).fetch()
      expect(created).to.exist
      expect(appleReq.session.userId).to.equal(created.id)
    })

    it('rejects a token that does not verify', async () => {
      appleSigninAuth.verifyIdToken = spy(async () => { throw new Error('bad audience') })
      const appleReq = factories.mock.request()
      appleReq.body = { user: 'x', identityToken: 'token', email: victim.get('email') }
      appleReq.get = () => undefined
      const appleRes = factories.mock.response()

      await SessionController.finishAppleOAuth(appleReq, appleRes)

      expect(appleRes.statusCode).to.equal(401)
      expect(appleReq.session.userId).to.not.equal(victim.id)
    })
  })

  describe('.createWithJWT', () => {
    var user, token

    before(async () => {
      user = factories.user()
      await user.save({created_at: new Date()})
        .then(() => user.generateJWT())
        .then(t => token = t)
      req.url = `https://hylo.com?u=${user.id}&token=${token}`
      // the checkJWT policy logs the user in before this action runs
      req.session.userId = user.id
    })

    it('for valid JWT and GET it will redirect', () => {
      _.extend(req.params, {u: user.id, token})
      req.method = 'GET'
      req.session.authenticated = true

      return SessionController.createWithJWT(req, res)
        .then(() => {
          expect(res.redirect).to.have.been.called()
          expect(res.redirected).to.equal(Frontend.Route.evo.passwordSetting())
        })
    })

    it('for valid JWT and POST returns success', () => {
      _.extend(req.params, {u: user.id, token})
      req.method = 'POST'
      req.session.authenticated = true

      return SessionController.createWithJWT(req, res)
        .then(() => {
          expect(res.ok).to.have.been.called()
        })
    })

    it('for invalid token and GET it will still redirect', () => {
      req.method = 'GET'
      req.session.authenticated = false

      return SessionController.createWithJWT(req, res)
        .then(() => {
          expect(res.redirect).to.have.been.called()
          expect(res.redirected).to.equal(Frontend.Route.evo.passwordSetting())
        })
    })

    describe('redirect target (n param)', () => {
      const defaultUrl = () => Frontend.Route.evo.passwordSetting()
      const origin = () => new URL(defaultUrl()).origin

      const redirectFor = async (n, { loggedIn = true } = {}) => {
        const r = factories.mock.request()
        r.method = 'GET'
        r.params = { n }
        r.session.userId = loggedIn ? user.id : null
        const s = factories.mock.response()
        s.status = spy(() => ({ send: spy() }))
        await SessionController.createWithJWT(r, s)
        return s.redirected
      }

      it('follows relative paths and same-origin URLs', async () => {
        expect(await redirectFor('/groups/foo')).to.equal(`${origin()}/groups/foo`)
        expect(await redirectFor(`${origin()}/post/1?x=y`)).to.equal(`${origin()}/post/1?x=y`)
      })

      it('ignores off-site targets and falls back to the default', async () => {
        for (const n of ['https://evil.example', '//evil.example/x', '/\\evil.example', 'javascript:alert(1)']) {
          expect(await redirectFor(n)).to.equal(defaultUrl())
        }
      })

      it('does not redirect off-site when the link is invalid', async () => {
        expect(await redirectFor('https://evil.example', { loggedIn: false })).to.be.undefined
      })
    })

    it('for invalid token and POST it returns error', () => {
      let error
      const send = spy(function (msg) { error = msg })
      res.status = spy(() => ({ send }))
      req.method = 'POST'
      req.session.userId = null

      return SessionController.createWithJWT(req, res)
        .then(() => {
          expect(res.status).to.have.been.called()
          expect(error).to.equal('Invalid link, please try again')
        })
    })
  })
})

describe('SessionController.fromToken', () => {
  const tokenId = 'from-token-test-access-token'
  let user

  before(async () => {
    user = await factories.user().save()
    await new OIDCAdapter('AccessToken').upsert(tokenId, {
      accountId: String(user.id),
      exp: Math.floor(Date.now() / 1000) + 3600
    }, 3600)
  })

  after(() => new OIDCAdapter('AccessToken').destroy(tokenId))

  it('logs the user into a new session, not the one the WebView already had', async () => {
    const req = factories.mock.request()
    req.headers.authorization = `Bearer ${tokenId}`
    const oldSession = req.session
    oldSession.userId = 999
    oldSession.regenerate = spy(cb => {
      req.session = {}
      cb()
    })
    const res = factories.mock.response()

    await SessionController.fromToken(req, res)

    expect(oldSession.regenerate).to.have.been.called()
    expect(req.session).to.not.equal(oldSession)
    expect(req.session.userId).to.equal(user.id)
    expect(res.ok).to.have.been.called()
  })
})

describe('SessionController Google sign-in: acquisition source', () => {
  const source = { referrer: 'news.example.org', utm_source: 'newsletter', channel: 'invite' }
  let originalAuthenticate, startOptions, profile

  beforeEach(() => {
    originalAuthenticate = passport.authenticate
    // Stands in for Google: starting records the options, finishing hands back `profile`
    passport.authenticate = (strategy, options) => () => {
      if (typeof options === 'function') return options(null, profile)
      startOptions = { strategy, options }
    }
    profile = { id: `google-${Date.now()}-${Math.random()}`, name: 'Goo Gle', email: `google-${Date.now()}-${Math.random()}@example.com`, _json: {} }
  })

  afterEach(() => { passport.authenticate = originalAuthenticate })

  const signIn = async (acquisitionSource, { finish = 'finishGoogleOAuth', headers = {} } = {}) => {
    const req = factories.mock.request()
    req.headers = headers
    req.params = { returnDomain: 'http://localhost:3000', authContext: 'login', acquisitionSource }
    SessionController.startGoogleOAuth(req, factories.mock.response())
    const stored = req.session.acquisitionSource
    const res = factories.mock.response()
    await SessionController[finish](req, res)
    expect(res.viewAttrs.error).to.equal(undefined)
    return { req, res, stored, user: await User.where({ email: profile.email }).fetch() }
  }

  it('saves the cleaned source on the new account and the sign-up event', async () => {
    const { req, res, stored, user } = await signIn(JSON.stringify({ ...source, referrer: 'https://news.example.org/a?token=secret', accessCode: 'secret' }))
    expect(stored).to.deep.equal(source)
    expect(req.session).to.not.have.property('acquisitionSource')
    expect(user.getSetting('acquisition_source')).to.deep.equal(source)
    expect(user.getSetting('signup_in_progress')).to.equal(true)
    expect(JSON.stringify(res.viewAttrs)).to.not.contain('newsletter')

    // track() isn't awaited by the code under test
    let event
    for (let i = 0; i < 100 && !event; i++) {
      event = await bookshelf.knex('activity_events').where({ user_id: user.id, event_type: 'signup_completed' }).first()
      if (!event) await new Promise(resolve => setTimeout(resolve, 20))
    }
    expect(event.properties).to.deep.equal({ acquisitionSource: source })
  })

  it('sends nothing extra to Google', async () => {
    await signIn(JSON.stringify(source))
    expect(startOptions).to.deep.equal({ strategy: 'google', options: { scope: ['email', 'profile'] } })
  })

  it('never changes an account that already exists', async () => {
    await signIn(JSON.stringify(source))
    const { req, user } = await signIn(JSON.stringify({ utm_source: 'later' }))
    expect(user.getSetting('acquisition_source')).to.deep.equal(source)
    expect(req.session).to.not.have.property('acquisitionSource')

    profile = { ...profile, id: 'other-google-id', email: `existing-${Date.now()}@example.com` }
    await factories.user({ email: profile.email, settings: { locale: 'en' } }).save()
    const { user: existing } = await signIn(JSON.stringify(source))
    expect(existing.get('settings')).to.deep.equal({ locale: 'en' })
  })

  it('signs up without a source when the value is missing or unusable', async () => {
    for (const value of [undefined, '', 'not json', '[]', 'x'.repeat(50000), { nested: { a: 1 } }, ['a'], '{"__proto__":{"utm_source":"x"}}', '{"utm_source":{"a":1}}']) {
      profile = { ...profile, id: `bad-${Math.random()}`, email: `bad-${Math.random()}@example.com` }
      const { stored, user } = await signIn(value)
      expect(stored).to.equal(undefined)
      expect(user.id).to.be.ok
      expect(user.get('settings')).to.not.have.property('acquisition_source')
    }
  })

  it('a new start without a source drops the one an abandoned start left', () => {
    const req = factories.mock.request()
    req.session.acquisitionSource = source
    SessionController.startGoogleOAuth(req, factories.mock.response())
    expect(req.session).to.not.have.property('acquisitionSource')
  })

  it('leaves the mobile token path alone', async () => {
    const { user } = await signIn(JSON.stringify(source), { finish: 'finishGoogleTokenOAuth' })
    expect(user.get('settings')).to.not.have.property('acquisition_source')
  })
})
