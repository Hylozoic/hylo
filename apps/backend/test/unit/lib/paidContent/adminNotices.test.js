/* eslint-env mocha */
/* eslint-disable no-unused-expressions */
const mock = require('mock-require')
const root = require('root-path')
const setup = require(root('test/setup'))
const factories = require(root('test/setup/factories'))
const { assignAdministrator } = require(root('test/setup/roleHelpers'))
const { mockify, unspyify } = require(root('test/setup/helpers'))
/* global bookshelf, ContentAccess, Email, Frontend, Queue, StripeProduct */

const NEW_SUBSCRIBER = 'sendNewSubscriberAdminNotification'
const CANCELLED = 'sendSubscriptionCancelledAdminNotification'
const ACCOUNT = 'acct_admin_notices'

describe('paid content notices to Administrators', () => {
  let StripeController, mutations, stripeClient, originalStripe
  let subscriber, admin, frenchAdmin, group, product, queued

  const emails = methodName => queued.filter(q => q.methodName === methodName)
  const logs = logType => bookshelf.knex('stripe_logs').where({ log_type: logType })

  const waitFor = async check => {
    const deadline = Date.now() + 5000
    while (!(await check())) {
      if (Date.now() > deadline) throw new Error('timed out waiting')
      await new Promise(resolve => setTimeout(resolve, 20))
    }
  }

  const checkoutSession = (attrs = {}) => ({
    id: 'cs_notice',
    status: 'complete',
    payment_status: 'paid',
    mode: 'subscription',
    subscription: 'sub_notice',
    created: Math.floor(Date.now() / 1000),
    amount_total: 1000,
    currency: 'usd',
    customer_details: { email: 'buyer@example.com', name: 'Bea Buyer' },
    metadata: { userId: String(subscriber.id), groupId: String(group.id), offeringId: String(product.id) },
    ...attrs
  })

  const deliver = async (type, object, { id = `evt_${type}`, account = ACCOUNT } = {}) => {
    const req = factories.mock.request()
    const res = factories.mock.response()
    req.body = Buffer.from('{}')
    req.headers['stripe-signature'] = 'sig_test'
    global.__stripeWebhookConstructEvent = () => ({ id, type, account, data: { object } })
    await StripeController.webhook(req, res)
    return res
  }

  // What the success page does, with Stripe returning this session
  const fulfill = session => {
    stripeClient.checkout.sessions.retrieve = async () => session
    return mutations.fulfillStripeCheckoutSession(subscriber.id, { sessionId: session.id, offeringId: product.id })
  }

  before(() => {
    // stripe.test.js leaves copies that use its mocked StripeService in the require cache
    mock.reRequire(root('lib/paidContent/afterCheckoutGrant'))
    StripeController = mock.reRequire(root('api/controllers/StripeController'))
    mutations = mock.reRequire(root('api/graphql/mutations/stripe'))
    stripeClient = require('stripe')()
  })

  beforeEach(async () => {
    await setup.clearDb()
    queued = []
    mockify(Queue, 'classMethod', (className, methodName, data) => {
      queued.push({ className, methodName, data })
      return Promise.resolve()
    })
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test'
    const now = Math.floor(Date.now() / 1000)
    originalStripe = { sessionRetrieve: stripeClient.checkout.sessions.retrieve, subscriptionRetrieve: stripeClient.subscriptions.retrieve }
    stripeClient.subscriptions.retrieve = async () => ({ current_period_start: now, current_period_end: now + 30 * 24 * 60 * 60 })

    const stripeAccount = await factories.stripeAccount({ stripe_account_external_id: ACCOUNT }).save()
    group = await factories.group({ name: 'Garden Club', stripe_account_id: stripeAccount.id }).save()
    subscriber = await factories.user({ name: 'Sam Subscriber' }).save()
    admin = await factories.user({ name: 'Ada Admin', settings: { locale: 'en' } }).save()
    frenchAdmin = await factories.user({ name: 'Fanny Admin', settings: { locale: 'fr' } }).save()
    const member = await factories.user({ name: 'Max Member' }).save()
    await assignAdministrator(admin, group)
    await assignAdministrator(frenchAdmin, group)
    await group.addMembers([member.id])
    product = await StripeProduct.create({
      group_id: group.id,
      stripe_product_id: 'prod_notice',
      stripe_price_id: 'price_notice',
      name: 'Monthly Membership',
      description: 'monthly',
      price_in_cents: 1000,
      currency: 'usd',
      renewal_policy: 'automatic',
      duration: 'month',
      access_grants: { groupIds: [group.id] },
      publish_status: 'published'
    })

    queued = []
  })

  afterEach(() => {
    stripeClient.checkout.sessions.retrieve = originalStripe.sessionRetrieve
    stripeClient.subscriptions.retrieve = originalStripe.subscriptionRetrieve
    unspyify(Queue, 'classMethod')
    unspyify(ContentAccess, 'forStripeSession')
    delete global.__stripeWebhookConstructEvent
  })

  after(() => setup.clearDb())

  describe('new subscriber', () => {
    it('queues one email per Administrator, in their language', async () => {
      await deliver('checkout.session.completed', checkoutSession())

      const sent = emails(NEW_SUBSCRIBER)
      expect(sent.map(q => q.data.email)).to.have.members([admin.get('email'), frenchAdmin.get('email')])
      const [english, french] = [admin, frenchAdmin].map(u => sent.find(q => q.data.email === u.get('email')).data)
      expect(english.locale).to.equal('en-US')
      expect(french.locale).to.equal('fr-FR')
      expect(french.data.subscribed_at).to.equal(new Date().toLocaleDateString('fr-FR', { year: 'numeric', month: 'long', day: 'numeric' }))
      expect(english.data).to.include({
        admin_name: 'Ada Admin',
        user_name: 'Sam Subscriber',
        user_profile_url: Frontend.Route.profile(subscriber),
        offering_name: 'Monthly Membership',
        group_name: 'Garden Club',
        group_url: Frontend.Route.group(group),
        subscription_amount: '$10.00',
        subscription_period: 'monthly',
        view_content_access_url: `${Frontend.Route.group(group)}/settings/paid-content/content-access`
      })
      expect(english.data.contact_user_url).to.match(new RegExp(`/messages/new\\?participants=${subscriber.id}$`))
      expect(english.data.email_settings_url).to.contain('/notifications?').and.to.contain(`u=${admin.id}`)
    })

    it('does not email a subscriber who is an Administrator', async () => {
      await assignAdministrator(subscriber, group)
      await deliver('checkout.session.completed', checkoutSession())
      expect(emails(NEW_SUBSCRIBER).map(q => q.data.email)).to.have.members([admin.get('email'), frenchAdmin.get('email')])
    })

    it('queues nothing for a one-time purchase', async () => {
      await deliver('checkout.session.completed', checkoutSession({ mode: 'payment', subscription: null }))
      expect(emails('sendPurchaseConfirmation')).to.have.length(1)
      expect(await logs('checkout_granted')).to.have.length(1)
      expect(emails(NEW_SUBSCRIBER)).to.be.empty
    })

    it('queues once when the webhook and the success page both grant at the same moment', async () => {
      // Hold both at the "already granted?" check, so each finds nothing and grants
      const realForStripeSession = ContentAccess.forStripeSession
      const found = []
      let release
      const bothArrived = new Promise(resolve => { release = resolve })
      mockify(ContentAccess, 'forStripeSession', async sessionId => {
        const existing = await realForStripeSession.call(ContentAccess, sessionId)
        found.push(existing.length)
        if (found.length === 2) release()
        await bothArrived
        return existing
      })

      const session = checkoutSession()
      const [res, result] = await Promise.all([deliver('checkout.session.completed', session), fulfill(session)])
      expect(res.body.received).to.equal(true)
      expect(result.success).to.equal(true)
      expect(found).to.deep.equal([0, 0])

      await waitFor(() => emails(NEW_SUBSCRIBER).length >= 2)
      await new Promise(resolve => setTimeout(resolve, 200))
      expect(emails(NEW_SUBSCRIBER)).to.have.length(2)
      expect(await logs('checkout_granted')).to.have.length(1)
    })

    it('queues nothing more on a replay', async () => {
      const session = checkoutSession()
      await deliver('checkout.session.completed', session)
      await deliver('checkout.session.completed', session, { id: 'evt_replay' })
      expect((await fulfill(session)).message).to.equal('Access already granted')
      expect(emails(NEW_SUBSCRIBER)).to.have.length(2)
    })

    it('still queues when the stripe_logs row cannot be written', async () => {
      // stripe_logs.currency holds 3 characters
      const result = await fulfill(checkoutSession({ currency: 'too long' }))
      expect(result.success).to.equal(true)
      await waitFor(() => emails(NEW_SUBSCRIBER).length === 2)
      expect(await logs('checkout_granted')).to.be.empty
    })

    it('grants access when queueing fails or never finishes', async () => {
      for (const [id, queue] of [
        ['cs_throws', () => { throw new Error('queue down') }],
        ['cs_rejects', () => Promise.reject(new Error('queue down'))],
        ['cs_hangs', () => new Promise(() => {})]
      ]) {
        let attempts = 0
        mockify(Queue, 'classMethod', (className, methodName) => {
          if (methodName !== NEW_SUBSCRIBER) return Promise.resolve()
          attempts++
          return queue()
        })
        const res = await deliver('checkout.session.completed', checkoutSession({ id }), { id: `evt_${id}` })
        expect(res.body.received).to.equal(true)
        expect(attempts, id).to.equal(2)
        expect((await ContentAccess.forStripeSession(id)).length).to.equal(1)
      }
    })

    it('does not make the buyer wait for the follow-up', async () => {
      const trx = await bookshelf.knex.transaction()
      try {
        await trx.raw('lock table stripe_logs in access exclusive mode')
        const result = await fulfill(checkoutSession())
        expect(result).to.deep.equal({ success: true, message: 'Access granted' })
        expect(emails(NEW_SUBSCRIBER)).to.be.empty
      } finally {
        await trx.rollback()
      }
      await waitFor(() => emails(NEW_SUBSCRIBER).length === 2)
    })

    it('sends nothing until the SendWithUs template id is set', async () => {
      expect(await Email.sendNewSubscriberAdminNotification({ email: 'a@example.com', data: {} })).to.equal(false)
    })
  })

  describe('cancelled subscription', () => {
    const subscription = { id: 'sub_notice', cancellation_details: { reason: 'cancellation_requested' } }

    beforeEach(() => ContentAccess.create({
      user_id: subscriber.id,
      granted_by_group_id: group.id,
      group_id: group.id,
      product_id: product.id,
      access_type: ContentAccess.Type.STRIPE_PURCHASE,
      stripe_session_id: 'cs_notice',
      stripe_subscription_id: 'sub_notice',
      status: ContentAccess.Status.ACTIVE
    }))

    it('queues one email per Administrator', async () => {
      await deliver('customer.subscription.deleted', subscription)

      const sent = emails(CANCELLED)
      expect(sent.map(q => q.data.email)).to.have.members([admin.get('email'), frenchAdmin.get('email')])
      const { data, locale } = sent.find(q => q.data.email === frenchAdmin.get('email')).data
      expect(locale).to.equal('fr-FR')
      expect(data).to.include({
        admin_name: 'Fanny Admin',
        user_name: 'Sam Subscriber',
        subscription_period: 'monthly',
        view_content_access_url: `${Frontend.Route.group(group)}/settings/paid-content/content-access`
      })
      expect(data.contact_user_url).to.match(new RegExp(`/messages/new\\?participants=${subscriber.id}$`))
      expect(data.email_settings_url).to.contain(`u=${frenchAdmin.id}`)
    })

    it('queues once when Stripe delivers the event again', async () => {
      await deliver('customer.subscription.deleted', subscription)
      // As if the first delivery failed before it was marked as processed
      await bookshelf.knex('stripe_webhook_processed_events').del()
      await deliver('customer.subscription.deleted', subscription)
      expect(emails('sendSubscriptionCancelled')).to.have.length(2) // the second delivery did run
      expect(emails(CANCELLED)).to.have.length(2) // one for each Administrator
    })
  })

  describe('expired checkout', () => {
    const expired = () => checkoutSession({
      id: 'cs_expired',
      status: 'expired',
      payment_status: 'unpaid',
      subscription: null,
      customer: 'cus_secret',
      customer_email: 'buyer@example.com'
    })

    it('stores one row without customer details, and sends nothing', async () => {
      await deliver('checkout.session.expired', expired())
      await deliver('checkout.session.expired', expired(), { id: 'evt_redelivered' })

      const rows = await logs('checkout_expired')
      expect(rows).to.have.length(1)
      expect(rows[0]).to.include({ external_id: 'cs_expired', group_id: String(group.id), amount: 1000, currency: 'usd', status: 'expired' })
      expect(rows[0].metadata).to.deep.equal({ offering_id: String(product.id), mode: 'subscription' })
      expect(JSON.stringify(rows[0])).to.not.match(/buyer|Bea|cus_secret|userId/)
      expect(queued).to.be.empty
    })
  })

  it('ignores Hylo Pro checkouts on the platform account', async () => {
    const pro = { metadata: { hylo_pro: 'true', groupId: String(group.id) } }
    await deliver('checkout.session.completed', checkoutSession(pro), { account: null })
    await deliver('checkout.session.expired', checkoutSession({ ...pro, status: 'expired' }), { account: null })
    await deliver('customer.subscription.deleted', { id: 'sub_pro', ...pro }, { account: null })
    expect(queued).to.be.empty
    expect(await bookshelf.knex('stripe_logs')).to.be.empty
  })
})
