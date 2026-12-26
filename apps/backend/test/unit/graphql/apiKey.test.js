const root = require('root-path')
require(root('test/setup'))
const factories = require(root('test/setup/factories'))
const { createRequestHandler } = require(root('api/graphql'))
const { API_KEY_PREFIX } = require(root('lib/apiTokens'))

describe('API key GraphQL', () => {
  let handler
  let user

  before(async () => {
    handler = createRequestHandler()
  })

  beforeEach(async () => {
    user = await factories.user().save()
    await LinkedAccount.create(user.id, { type: 'password', password: 'password!!' })
  })

  async function run (document, variables, reqExtras = {}) {
    const req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    req.session = { userId: user.id, destroy: () => {} }
    Object.assign(req, reqExtras)
    const { executionResult } = await handler.inject({
      document,
      variables,
      serverContext: { req, res: factories.mock.response() }
    })
    return executionResult
  }

  it('creates a key and then refuses account changes from that key', async () => {
    const created = await run(`
      mutation ($password: String!) {
        createApiKey(name: "Script", scope: "read_write", expiresInDays: 30, password: $password) {
          token
          apiKey { id name lastFour scope }
        }
      }
    `, { password: 'password!!' })

    expect(created.errors).to.equal(undefined)
    const token = created.data.createApiKey.token
    expect(token.startsWith(API_KEY_PREFIX)).to.equal(true)
    expect(created.data.createApiKey.apiKey.lastFour).to.equal(token.slice(-4))

    const listed = await run('{ myApiKeys { id name } }')
    expect(listed.data.myApiKeys).to.have.length(1)
    expect(JSON.stringify(listed.data)).to.not.include(token)

    const blocked = await run('mutation { deactivateMe { success } }', {}, {
      api_key: { id: created.data.createApiKey.apiKey.id, scope: 'read_write' }
    })
    expect(blocked.errors[0].message).to.match(/signing in/)
  })

  it('rejects mutations from a read-only key', async () => {
    const result = await run('mutation { blockUser(blockedUserId: "1") { success } }', {}, {
      api_key: { id: '1', scope: 'read' }
    })
    expect(result.errors[0].message).to.match(/read-only/)
  })
})
