/* eslint-disable no-unused-expressions */
import '../../../test/setup'
import factories from '../../../test/setup/factories'
import { mockify, unspyify } from '../../../test/setup/helpers'
import { clearRateLimits } from '../../../lib/rateLimit'
import { createRequestHandler } from '../index'

const source = { referrer: 'news.example.org', utm_source: 'newsletter', utm_medium: 'email', utm_campaign: 'spring' }

describe('acquisition source with email sign-up', () => {
  let handler, req, email

  before(() => { handler = createRequestHandler() })

  beforeEach(() => {
    clearRateLimits()
    mockify(Queue, 'classMethod', () => Promise.resolve())
    req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    email = `source-${Date.now()}-${Math.random()}@example.com`
  })

  afterEach(() => unspyify(Queue, 'classMethod'))

  const run = async (document, variables) => {
    const { executionResult } = await handler.inject({ document, variables, serverContext: { req, res: factories.mock.response() } })
    return executionResult
  }

  const send = acquisitionSource => run(
    `mutation ($email: String!, $acquisitionSource: JSON) {
      sendEmailVerification(email: $email, acquisitionSource: $acquisitionSource) { success error }
    }`,
    { email, acquisitionSource }
  )

  const settings = async () => (await User.where({ email }).fetch()).get('settings')

  const expectSent = result => {
    expect(result.errors).to.be.undefined
    expect(result.data.sendEmailVerification).to.deep.include({ success: true })
  }

  it('saves the cleaned source when the account is created, and never again', async () => {
    expectSent(await send({ ...source, referrer: 'https://news.example.org/x?token=secret', accessCode: 'secret' }))
    expect((await settings()).acquisition_source).to.deep.equal(source)

    // Asking for another code, from another link
    expectSent(await send({ utm_source: 'later' }))
    expect((await settings()).acquisition_source).to.deep.equal(source)
  })

  it('stays empty for an account that already exists without a source', async () => {
    await factories.user({ email, active: false, settings: { locale: 'en' } }).save()
    expectSent(await send(source))
    expect(await settings()).to.deep.equal({ locale: 'en' })
  })

  it('creates the account without a source when the value is missing or malformed', async () => {
    const values = [undefined, null, 5, true, 'text', [], ['a'], {}, { utm_source: { a: 1 } }, { referrer: ['x'] }, JSON.parse('{"__proto__":{"utm_source":"x"}}'), 'x'.repeat(50000)]
    for (const value of values) {
      clearRateLimits()
      email = `bad-source-${Math.random()}@example.com`
      expectSent(await send(value))
      expect(await settings()).to.not.have.property('acquisition_source')
    }
  })

  it('stores a tag cut in the middle of an emoji, which Postgres would refuse', async () => {
    expectSent(await send({ utm_source: 'a'.repeat(63) + '\ud83c\udf31' }))
    expect((await settings()).acquisition_source).to.deep.equal({ utm_source: 'a'.repeat(63) })
  })

  it('works for clients that send no source, such as the mobile app', async () => {
    expectSent(await run('mutation ($email: String!) { sendEmailVerification(email: $email) { success error } }', { email }))
    expect(await settings()).to.not.have.property('acquisition_source')
  })

  it('is on the sign-up event once the person registers', async () => {
    await send(source)
    const user = await User.where({ email }).fetch()
    await user.save({ email_validated: true }, { patch: true })
    req.session.userId = user.id
    const result = await run('mutation { register(name: "New Person", password: "long enough password") { error me { id } } }')
    expect(result.data.register.error).to.equal(null)

    let event
    for (let i = 0; i < 100 && !event; i++) {
      event = await bookshelf.knex('activity_events').where({ user_id: user.id, event_type: 'signup_completed' }).first()
      if (!event) await new Promise(resolve => setTimeout(resolve, 20))
    }
    expect(event.properties).to.deep.equal({ acquisitionSource: source })
    expect((await settings()).acquisition_source).to.deep.equal(source)
  })

  describe('and user settings', () => {
    beforeEach(async () => {
      await send(source)
      const user = await User.where({ email }).fetch()
      await user.save({ active: true, name: 'Someone', email_validated: true }, { patch: true })
      req.session.userId = user.id
    })

    it('saving other settings keeps it', async () => {
      const result = await run('mutation { updateMe(changes: { settings: { locale: "de", signupInProgress: false } }) { id } }')
      expect(result.errors).to.be.undefined
      expect(await settings()).to.deep.include({ locale: 'de', signup_in_progress: false, acquisition_source: source })
    })

    it('cannot be changed through updateMe', async () => {
      for (const key of ['acquisitionSource', 'acquisition_source']) {
        const result = await run('mutation ($changes: MeInput) { updateMe(changes: $changes) { id } }', { changes: { settings: { [key]: { utm_source: 'mine' } } } })
        expect(result.errors[0].message).to.contain(key)
      }
      expect((await settings()).acquisition_source).to.deep.equal(source)
    })

    it('cannot be read through GraphQL', async () => {
      const result = await run('{ me { settings { acquisitionSource } } }')
      expect(result.errors[0].message).to.contain('acquisitionSource')
      const person = await run(`{ person(id: "${req.session.userId}") { settings { locale } } }`)
      expect(person.errors[0].message).to.contain('settings')
    })
  })
})
