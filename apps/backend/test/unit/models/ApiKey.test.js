const root = require('root-path')
const setup = require(root('test/setup'))
const factories = require(root('test/setup/factories'))
const { API_KEY_PREFIX } = require(root('lib/apiTokens'))

describe('ApiKey', () => {
  let user

  beforeEach(async () => {
    await setup.clearDb()
    user = await factories.user().save()
  })

  it('returns the token once and finds the key by that token', async () => {
    const { key, token } = await ApiKey.createForUser(user.id, {
      name: 'Plant sensor',
      scope: 'read',
      expiresInDays: 30
    })

    expect(token.startsWith(API_KEY_PREFIX)).to.equal(true)
    expect(key.get('token_hash')).to.not.equal(token)
    expect(key.get('last_four')).to.equal(token.slice(-4))

    const found = await ApiKey.findByToken(token)
    expect(found.id).to.equal(key.id)

    const listed = await ApiKey.forUser(user.id)
    expect(listed.models).to.have.length(1)
    expect(JSON.stringify(listed)).to.not.include(token)
  })

  it('rejects a bad expiry and a 21st active key', async () => {
    await expect(ApiKey.createForUser(user.id, { name: 'x', scope: 'read', expiresInDays: 7 }))
      .to.be.rejectedWith(/30, 90, or 365/)

    for (let i = 0; i < 20; i++) {
      await ApiKey.createForUser(user.id, { name: `key ${i}`, scope: 'read_write', expiresInDays: 90 })
    }
    await expect(ApiKey.createForUser(user.id, { name: 'one more', scope: 'read', expiresInDays: 30 }))
      .to.be.rejectedWith(/20 active/)
  })

  it('revokes a key and revokes every key when the account is deactivated', async () => {
    const { key, token } = await ApiKey.createForUser(user.id, {
      name: 'Laptop',
      scope: 'read_write',
      expiresInDays: 365
    })
    await ApiKey.revokeForUser(user.id, key.id)
    const revoked = await ApiKey.findByToken(token)
    expect(revoked.get('revoked_at')).to.not.equal(null)

    await ApiKey.createForUser(user.id, { name: 'Other', scope: 'read', expiresInDays: 30 })
    await user.deactivate('session')
    const left = await ApiKey.forUser(user.id)
    expect(left.models).to.have.length(0)
  })

  it('sends one expiry reminder per key', async () => {
    const { key } = await ApiKey.createForUser(user.id, {
      name: 'Soon',
      scope: 'read',
      expiresInDays: 30
    })
    await key.save({ expires_at: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000) }, { patch: true })

    expect(await ApiKey.sendExpiryReminders()).to.equal(1)
    expect(await ApiKey.sendExpiryReminders()).to.equal(0)
    const fresh = await ApiKey.where({ id: key.id }).fetch()
    expect(fresh.get('expiry_reminder_sent_at')).to.not.equal(null)
  })
})
