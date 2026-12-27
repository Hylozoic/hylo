const { GraphQLError } = require('graphql')
const { guardTokenAccess, tokenAccessFromRequest } = require('../../../api/graphql/tokenAccess')

describe('tokenAccess', () => {
  const mutations = {
    createPost: () => 'created',
    updateMe: () => 'updated',
    deactivateMe: () => 'deactivated',
    createApiKey: () => 'key'
  }

  it('leaves session callers alone', () => {
    const guarded = guardTokenAccess(mutations, { viaToken: false, readOnly: false })
    expect(guarded.createPost()).to.equal('created')
    expect(guarded.deactivateMe()).to.equal('deactivated')
  })

  it('blocks account changes for token callers and still allows other mutations', () => {
    const guarded = guardTokenAccess(mutations, { viaToken: true, readOnly: false })
    expect(guarded.createPost()).to.equal('created')
    expect(() => guarded.deactivateMe()).to.throw(GraphQLError, /signing in/)
    expect(() => guarded.createApiKey()).to.throw(GraphQLError, /signing in/)
    expect(() => guarded.updateMe(null, { changes: { email: 'a@b.co' } })).to.throw(GraphQLError, /signing in/)
    expect(() => guarded.updateMe(null, { changes: { password: 'nope' } })).to.throw(GraphQLError, /signing in/)
    expect(guarded.updateMe(null, { changes: { name: 'Ada' } })).to.equal('updated')
  })

  it('blocks every mutation for a read-only key', () => {
    const guarded = guardTokenAccess(mutations, { viaToken: true, readOnly: true })
    expect(() => guarded.createPost()).to.throw(GraphQLError, /read-only/)
  })

  it('reads access flags from the request', () => {
    expect(tokenAccessFromRequest({ api_key: { scope: 'read' } })).to.deep.equal({ viaToken: true, readOnly: true })
    expect(tokenAccessFromRequest({ api_client: { id: 'app' } })).to.deep.equal({ viaToken: true, readOnly: false })
    expect(tokenAccessFromRequest({})).to.deep.equal({ viaToken: false, readOnly: false })
  })
})
