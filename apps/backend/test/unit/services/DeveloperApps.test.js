const root = require('root-path')
const setup = require(root('test/setup'))
const factories = require(root('test/setup/factories'))
const {
  createDeveloperApp,
  deleteDeveloperApp,
  listAuthorizedApps,
  listDeveloperApps,
  revokeAuthorizedApp,
  rotateDeveloperAppSecret,
  updateDeveloperApp
} = require(root('api/services/DeveloperApps'))

describe('DeveloperApps', () => {
  let user
  let other

  beforeEach(async () => {
    await setup.clearDb()
    user = await factories.user().save()
    other = await factories.user().save()
  })

  const input = {
    name: 'Field notes',
    redirectUris: ['https://notes.example/callback', 'http://localhost:3000/callback'],
    homepageUrl: 'https://notes.example'
  }

  it('creates an app, hides the secret afterwards, and rotates it', async () => {
    const created = await createDeveloperApp(user.id, input)
    expect(created.clientSecret).to.be.a('string')
    expect(created.redirectUris).to.deep.equal(input.redirectUris)

    const listed = await listDeveloperApps(user.id)
    expect(listed).to.have.length(1)
    expect(listed[0].clientSecret).to.equal(null)
    expect(await listDeveloperApps(other.id)).to.have.length(0)

    const rotated = await rotateDeveloperAppSecret(user.id, created.id)
    expect(rotated.clientSecret).to.be.a('string')
    expect(rotated.clientSecret).to.not.equal(created.clientSecret)

    await expect(updateDeveloperApp(other.id, created.id, { name: 'Stolen' }))
      .to.be.rejectedWith(/not found/)
  })

  it('drops an empty logo instead of storing null', async () => {
    const created = await createDeveloperApp(user.id, {
      ...input,
      logoUrl: 'https://notes.example/logo.png'
    })
    await updateDeveloperApp(user.id, created.id, { logoUrl: '' })
    const row = await bookshelf.knex('oidc_payloads').where({ id: created.id, type: 'Client' }).first()
    expect(row.payload).to.not.have.property('logo_uri')

    await bookshelf.knex('oidc_payloads').where({ id: created.id, type: 'Client' }).update({
      payload: bookshelf.knex.raw("jsonb_set(payload, '{logo_uri}', 'null'::jsonb)")
    })
    const Adapter = require(root('api/services/oidc/KnexAdapter'))
    const loaded = await new Adapter('Client').find(created.id)
    expect(loaded.client_id).to.equal(created.id)
    expect(loaded).to.not.have.property('logo_uri')
  })

  it('rejects a redirect URL that is not https', async () => {
    await expect(createDeveloperApp(user.id, {
      name: 'Bad',
      redirectUris: ['http://notes.example/callback']
    })).to.be.rejectedWith(/https/)
  })

  it('lists and revokes an app the user has authorized', async () => {
    const app = await createDeveloperApp(user.id, input)
    await bookshelf.knex('oidc_payloads').insert({
      id: 'grant-1',
      type: 'Grant',
      payload: {
        accountId: String(user.id),
        clientId: app.id,
        openid: { scope: 'openid email' },
        iat: Math.floor(Date.now() / 1000)
      }
    })

    const apps = await listAuthorizedApps(user.id)
    expect(apps).to.have.length(1)
    expect(apps[0].name).to.equal('Field notes')
    expect(apps[0].scopes).to.deep.equal(['openid', 'email'])

    await revokeAuthorizedApp(user.id, app.id)
    expect(await listAuthorizedApps(user.id)).to.have.length(0)
  })

  it('deletes an app the user owns', async () => {
    const app = await createDeveloperApp(user.id, input)
    await deleteDeveloperApp(user.id, app.id)
    expect(await listDeveloperApps(user.id)).to.have.length(0)
  })
})
