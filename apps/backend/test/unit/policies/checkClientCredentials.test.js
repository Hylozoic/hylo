const root = require('root-path')
const setup = require(root('test/setup'))
const factories = require(root('test/setup/factories'))
const checkClientCredentials = require(root('api/policies/checkClientCredentials'))

describe('checkClientCredentials', () => {
  let user

  beforeEach(async () => {
    await setup.clearDb()
    user = await factories.user().save()
  })

  function request (token) {
    const req = factories.mock.request()
    req.headers = { authorization: `Bearer ${token}` }
    req.session = {}
    req.ip = '127.0.0.1'
    const res = factories.mock.response()
    return { req, res }
  }

  it('signs the request in as the key owner', async () => {
    const { token } = await ApiKey.createForUser(user.id, {
      name: 'Script',
      scope: 'read',
      expiresInDays: 30
    })
    const { req, res } = request(token)
    let continued = false
    await checkClientCredentials(req, res, () => { continued = true })

    expect(continued).to.equal(true)
    expect(String(req.session.userId)).to.equal(String(user.id))
    expect(req.api_key.scope).to.equal('read')
  })

  it('rejects a revoked key', async () => {
    const { key, token } = await ApiKey.createForUser(user.id, {
      name: 'Old',
      scope: 'read_write',
      expiresInDays: 30
    })
    await ApiKey.revokeForUser(user.id, key.id)
    const { req, res } = request(token)
    let continued = false
    await checkClientCredentials(req, res, () => { continued = true })

    expect(continued).to.equal(false)
    expect(res.statusCode).to.equal(401)
    expect(res.body.error).to.equal('This API key was revoked.')
  })

  it('accepts a key pasted with a Bearer prefix and a line break', async () => {
    const { token } = await ApiKey.createForUser(user.id, {
      name: 'Pasted',
      scope: 'read_write',
      expiresInDays: 90
    })
    const pasted = `Bearer ${token.slice(0, 12)}\n${token.slice(12)} \\`
    const { req, res } = request(pasted)
    let continued = false
    await checkClientCredentials(req, res, () => { continued = true })

    expect(continued).to.equal(true)
    expect(String(req.session.userId)).to.equal(String(user.id))
  })
})
