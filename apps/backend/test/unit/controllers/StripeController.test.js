/* eslint-disable no-unused-expressions */
const root = require('root-path')
const setup = require(root('test/setup'))
const factories = require(root('test/setup/factories'))
const { mockify, unspyify } = require(root('test/setup/helpers'))
/* global bookshelf, ContentAccess, StripeAccount, StripeProduct, SubscriptionChangeEvent, Frontend, Queue */

let currentWebhookEvent = null

describe('StripeController.webhook', () => {
  let StripeController
  let originalHandlers
  let req
  let res

  before(() => {
    StripeController = require(root('api/controllers/StripeController'))
    originalHandlers = {
      handleInvoicePaid: StripeController.handleInvoicePaid,
      handleInvoicePaymentFailed: StripeController.handleInvoicePaymentFailed
    }
  })

  afterEach(() => {
    Object.assign(StripeController, originalHandlers)
  })

  after(() => {
    delete global.__stripeWebhookConstructEvent
  })

  beforeEach(async () => {
    await setup.clearDb()
    req = factories.mock.request()
    res = factories.mock.response()
    req.body = Buffer.from('fake-body')
    req.headers['stripe-signature'] = 'sig_test'
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test'
    currentWebhookEvent = null
    global.__stripeWebhookConstructEvent = () => currentWebhookEvent
  })

  it('skips webhook when connect account is unknown', async () => {
    currentWebhookEvent = {
      id: 'evt_unknown_acct',
      type: 'invoice.paid',
      account: 'acct_unknown',
      data: { object: { id: 'in_test', subscription: 'sub_test' } }
    }

    StripeController.handleInvoicePaid = spy(async () => {})

    await StripeController.webhook(req, res)

    expect(res.body.received).to.equal(true)
    expect(res.body.skipped).to.equal('unknown_connect_account')
    expect(StripeController.handleInvoicePaid).to.not.have.been.called()

    const stored = await bookshelf.knex('stripe_webhook_processed_events')
      .where({ stripe_event_id: 'evt_unknown_acct' })
      .first()
    expect(stored).to.equal(undefined)
  })

  it('skips duplicate webhook events', async () => {
    await bookshelf.knex('stripe_webhook_processed_events').insert({
      stripe_event_id: 'evt_duplicate'
    })

    currentWebhookEvent = {
      id: 'evt_duplicate',
      type: 'invoice.paid',
      data: { object: { id: 'in_test', subscription: 'sub_test' } }
    }

    StripeController.handleInvoicePaid = spy(async () => {})

    await StripeController.webhook(req, res)

    expect(res.body.received).to.equal(true)
    expect(res.body.duplicate).to.equal(true)
    expect(StripeController.handleInvoicePaid).to.not.have.been.called()
  })

  it('marks webhook as processed after successful handler run', async () => {
    currentWebhookEvent = {
      id: 'evt_success',
      type: 'invoice.payment_failed',
      data: { object: { id: 'in_fail', subscription: null } }
    }

    StripeController.handleInvoicePaymentFailed = spy(async () => {})

    await StripeController.webhook(req, res)

    expect(res.body.received).to.equal(true)
    expect(StripeController.handleInvoicePaymentFailed).to.have.been.called()

    const stored = await bookshelf.knex('stripe_webhook_processed_events')
      .where({ stripe_event_id: 'evt_success' })
      .first()
    expect(stored).to.not.equal(undefined)
  })

  it('does not mark webhook as processed when handler throws', async () => {
    currentWebhookEvent = {
      id: 'evt_fail',
      type: 'invoice.payment_failed',
      data: { object: { id: 'in_fail', subscription: null } }
    }

    StripeController.handleInvoicePaymentFailed = spy(async () => {
      throw new Error('handler boom')
    })

    await StripeController.webhook(req, res)

    expect(res.statusCode).to.equal(400)
    expect(res.body.error).to.equal('Webhook processing failed')
    expect(res.body.message).to.equal('handler boom')

    const stored = await bookshelf.knex('stripe_webhook_processed_events')
      .where({ stripe_event_id: 'evt_fail' })
      .first()
    expect(stored).to.equal(undefined)
  })

  it('applies scheduled membership change sync on customer.subscription.updated', async () => {
    const user = await factories.user().save()
    const group = await factories.group().save()
    const fromProduct = await StripeProduct.create({
      group_id: group.id,
      stripe_product_id: 'prod_from_sched',
      stripe_price_id: 'price_from_sched',
      name: 'From Scheduled',
      description: 'from',
      price_in_cents: 1000,
      currency: 'usd',
      renewal_policy: 'automatic',
      duration: 'month',
      access_grants: { groupIds: [group.id] },
      publish_status: 'published'
    })
    const toProduct = await StripeProduct.create({
      group_id: group.id,
      stripe_product_id: 'prod_to_sched',
      stripe_price_id: 'price_to_sched',
      name: 'To Scheduled',
      description: 'to',
      price_in_cents: 2000,
      currency: 'usd',
      renewal_policy: 'automatic',
      duration: 'month',
      access_grants: { groupIds: [group.id] },
      publish_status: 'published'
    })

    await ContentAccess.create({
      user_id: user.id,
      granted_by_group_id: group.id,
      group_id: group.id,
      product_id: fromProduct.id,
      access_type: ContentAccess.Type.STRIPE_PURCHASE,
      stripe_session_id: 'cs_sched',
      stripe_subscription_id: 'sub_sched_123',
      status: ContentAccess.Status.ACTIVE
    })

    await SubscriptionChangeEvent.forge({
      user_id: user.id,
      group_id: group.id,
      correlation_id: 'corr_sched_123',
      from_product_id: fromProduct.id,
      to_product_id: toProduct.id,
      mode: 'scheduled_period_end',
      stripe_subscription_id: 'sub_sched_123',
      status: 'pending',
      payload: {
        targetStripePriceId: 'price_to_sched'
      }
    }).save()

    currentWebhookEvent = {
      id: 'evt_sched_apply',
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub_sched_123',
          status: 'active',
          cancel_at_period_end: false,
          cancel_at: null,
          metadata: {
            hylo_correlation_id: 'corr_sched_123'
          },
          items: {
            data: [
              { id: 'si_123', price: { id: 'price_to_sched' } }
            ]
          }
        }
      }
    }

    await StripeController.webhook(req, res)

    expect(res.body.received).to.equal(true)

    const refreshedAccess = await ContentAccess.where({ stripe_subscription_id: 'sub_sched_123' }).fetch()
    expect(refreshedAccess.get('product_id')).to.equal(toProduct.id)

    const changeEvent = await SubscriptionChangeEvent.where({ correlation_id: 'corr_sched_123' }).fetch()
    expect(changeEvent.get('status')).to.equal('applied')
    const payload = changeEvent.get('payload') || {}
    expect(payload.applied).to.equal(true)
    expect(payload.syncedContentAccessCount).to.equal(1)
  })

  it('marks lifetime_no_proration pending event applied on customer.subscription.deleted', async () => {
    const user = await factories.user().save()
    const group = await factories.group().save()

    await SubscriptionChangeEvent.forge({
      user_id: user.id,
      group_id: group.id,
      correlation_id: 'corr_lifetime_123',
      from_product_id: null,
      to_product_id: null,
      mode: 'lifetime_no_proration',
      stripe_subscription_id: 'sub_lifetime_123',
      status: 'pending',
      payload: {
        requiresLifetimeCheckout: true
      }
    }).save()

    currentWebhookEvent = {
      id: 'evt_lifetime_deleted',
      type: 'customer.subscription.deleted',
      data: {
        object: {
          id: 'sub_lifetime_123',
          status: 'canceled'
        }
      }
    }

    await StripeController.webhook(req, res)

    expect(res.body.received).to.equal(true)

    const changeEvent = await SubscriptionChangeEvent.where({ correlation_id: 'corr_lifetime_123' }).fetch()
    expect(changeEvent.get('status')).to.equal('applied')
    expect(changeEvent.get('applied_at')).to.exist
    const payload = changeEvent.get('payload') || {}
    expect(payload.applied).to.equal(true)
    expect(payload.appliedFromWebhookType).to.equal('customer.subscription.deleted')
    expect(payload.appliedFromWebhookEventId).to.equal('evt_lifetime_deleted')
  })

  describe('Hylo Pro events', () => {
    const stripeMock = new (require('stripe'))('sk_test_fake')
    let group, savedSubscriptions, savedHandlers

    beforeEach(async () => {
      group = await factories.group().save()
      await bookshelf.knex('groups').where({ id: group.id }).update({ hylo_pro_stripe_customer_id: 'cus_pro' })
      savedSubscriptions = stripeMock.subscriptions
      savedHandlers = {
        handleSubscriptionUpdated: StripeController.handleSubscriptionUpdated,
        handleCheckoutSessionCompleted: StripeController.handleCheckoutSessionCompleted
      }
      StripeController.handleSubscriptionUpdated = spy(async () => {})
      StripeController.handleCheckoutSessionCompleted = spy(async () => {})
    })

    afterEach(() => {
      stripeMock.subscriptions = savedSubscriptions
      Object.assign(StripeController, savedHandlers)
    })

    function proSubscription (overrides = {}) {
      return {
        id: 'sub_pro_webhook',
        object: 'subscription',
        status: 'active',
        customer: 'cus_pro',
        cancel_at_period_end: false,
        metadata: { hylo_pro: 'true', group_id: String(group.id) },
        items: { data: [{ current_period_end: 4102444800, price: { id: 'price_y', recurring: { interval: 'year' } } }] },
        ...overrides
      }
    }

    it('syncs platform Pro events and keeps them away from the Connect handlers', async () => {
      const retrieved = []
      stripeMock.subscriptions = {
        retrieve: async id => {
          retrieved.push(id)
          return proSubscription()
        }
      }
      currentWebhookEvent = {
        id: 'evt_pro_updated',
        type: 'customer.subscription.updated',
        data: { object: proSubscription() }
      }

      await StripeController.webhook(req, res)

      expect(res.body.received).to.equal(true)
      expect(retrieved).to.deep.equal(['sub_pro_webhook'])
      expect(StripeController.handleSubscriptionUpdated).to.not.have.been.called()
      expect(await group.hasPro()).to.be.true

      const stored = await bookshelf.knex('stripe_webhook_processed_events').where({ stripe_event_id: 'evt_pro_updated' }).first()
      expect(stored).to.not.equal(undefined)
    })

    it('skips a Pro event already processed', async () => {
      await bookshelf.knex('stripe_webhook_processed_events').insert({ stripe_event_id: 'evt_pro_dup' })
      const retrieved = []
      stripeMock.subscriptions = { retrieve: async id => { retrieved.push(id); return proSubscription() } }
      currentWebhookEvent = { id: 'evt_pro_dup', type: 'customer.subscription.updated', data: { object: proSubscription() } }

      await StripeController.webhook(req, res)

      expect(res.body.duplicate).to.equal(true)
      expect(retrieved).to.deep.equal([])
    })

    it('does not mark a Pro event processed when syncing fails, so Stripe retries it', async () => {
      stripeMock.subscriptions = { retrieve: async () => { throw new Error('stripe down') } }
      currentWebhookEvent = { id: 'evt_pro_fail', type: 'customer.subscription.updated', data: { object: proSubscription() } }

      await StripeController.webhook(req, res)

      expect(res.statusCode).to.equal(400)
      const stored = await bookshelf.knex('stripe_webhook_processed_events').where({ stripe_event_id: 'evt_pro_fail' }).first()
      expect(stored).to.equal(undefined)
    })

    it('records refunds of Pro payments without running the Connect refund handler', async () => {
      const savedCharges = stripeMock.charges
      const savedHandler = StripeController.handleChargeRefunded
      StripeController.handleChargeRefunded = spy(async () => {})
      const proCharge = { id: 'ch_pro', object: 'charge', customer: 'cus_pro', amount: 1000, amount_refunded: 1000, refunded: true, currency: 'usd', refunds: { data: [] } }
      stripeMock.charges = { retrieve: async () => proCharge }
      try {
        currentWebhookEvent = { id: 'evt_pro_refund', type: 'charge.refunded', data: { object: proCharge } }
        await StripeController.webhook(req, res)

        expect(res.body).to.deep.equal({ received: true })
        expect(StripeController.handleChargeRefunded).to.not.have.been.called()
        const log = await bookshelf.knex('stripe_logs').where({ log_type: 'hylo_pro_refund', external_id: 'ch_pro' }).first()
        expect(log.group_id).to.equal(group.id)
        const stored = await bookshelf.knex('stripe_webhook_processed_events').where({ stripe_event_id: 'evt_pro_refund' }).first()
        expect(stored).to.not.equal(undefined)

        // A refund of some other platform charge still goes the old way
        currentWebhookEvent = { id: 'evt_other_refund', type: 'charge.refunded', data: { object: { ...proCharge, id: 'ch_other', customer: 'cus_someone' } } }
        res = factories.mock.response()
        await StripeController.webhook(req, res)
        expect(StripeController.handleChargeRefunded).to.have.been.called()
      } finally {
        stripeMock.charges = savedCharges
        StripeController.handleChargeRefunded = savedHandler
      }
    })

    it('sends Connect events to the Connect handlers even if their metadata looks like Pro', async () => {
      await StripeAccount.forge({ stripe_account_external_id: 'acct_known_pro_lookalike' }).save()
      const retrieved = []
      stripeMock.subscriptions = { retrieve: async id => { retrieved.push(id); return proSubscription() } }
      currentWebhookEvent = {
        id: 'evt_connect_lookalike',
        type: 'customer.subscription.updated',
        account: 'acct_known_pro_lookalike',
        data: { object: proSubscription() }
      }

      await StripeController.webhook(req, res)

      expect(res.body.received).to.equal(true)
      expect(StripeController.handleSubscriptionUpdated).to.have.been.called()
      expect(retrieved).to.deep.equal([])
      expect(await group.hasPro()).to.be.false
    })
  })

  describe('signature verification', () => {
    const stripeMock = new (require('stripe'))('sk_test_fake')
    let savedWebhooks, savedEnv, triedSecrets

    // Stripe signs each endpoint with its own secret; this fake accepts only `validSecret`
    function signedWith (validSecret, event = { id: `evt_signed_${validSecret}`, type: 'product.created', data: { object: {} } }) {
      triedSecrets = []
      stripeMock.webhooks = {
        constructEvent: (payload, signature, secret) => {
          triedSecrets.push(secret)
          if (secret !== validSecret) throw new Error('No signatures found matching the expected signature for payload')
          return event
        }
      }
    }

    beforeEach(() => {
      delete global.__stripeWebhookConstructEvent
      savedWebhooks = stripeMock.webhooks
      savedEnv = {
        STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
        STRIPE_PLATFORM_WEBHOOK_SECRET: process.env.STRIPE_PLATFORM_WEBHOOK_SECRET,
        STRIPE_WEBHOOK_BYPASS_SIGNATURE: process.env.STRIPE_WEBHOOK_BYPASS_SIGNATURE
      }
      delete process.env.STRIPE_WEBHOOK_BYPASS_SIGNATURE
      process.env.STRIPE_WEBHOOK_SECRET = 'whsec_connect'
      process.env.STRIPE_PLATFORM_WEBHOOK_SECRET = 'whsec_platform'
    })

    afterEach(() => {
      stripeMock.webhooks = savedWebhooks
      for (const [key, value] of Object.entries(savedEnv)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    })

    it('accepts events signed by the Connect endpoint secret', async () => {
      signedWith('whsec_connect')
      await StripeController.webhook(req, res)
      expect(res.statusCode).to.not.equal(400)
      expect(res.body.received).to.equal(true)
      expect(triedSecrets).to.deep.equal(['whsec_connect'])
    })

    it('accepts events signed by the platform endpoint secret', async () => {
      signedWith('whsec_platform')
      await StripeController.webhook(req, res)
      expect(res.body.received).to.equal(true)
      expect(triedSecrets).to.deep.equal(['whsec_connect', 'whsec_platform'])
      const stored = await bookshelf.knex('stripe_webhook_processed_events').where({ stripe_event_id: 'evt_signed_whsec_platform' }).first()
      expect(stored).to.not.equal(undefined)
    })

    it('acknowledges non-Pro platform endpoint events without running the Connect handlers', async () => {
      const savedHandler = StripeController.handleChargeRefunded
      StripeController.handleChargeRefunded = spy(async () => {})
      try {
        // e.g. a refund of a platform charge that isn't a Hylo Pro payment
        signedWith('whsec_platform', { id: 'evt_platform_refund', type: 'charge.refunded', data: { object: { id: 'ch_1', metadata: {} } } })
        await StripeController.webhook(req, res)
        expect(res.body).to.deep.equal({ received: true, skipped: 'platform_event' })
        expect(StripeController.handleChargeRefunded).to.not.have.been.called()
        const stored = await bookshelf.knex('stripe_webhook_processed_events').where({ stripe_event_id: 'evt_platform_refund' }).first()
        expect(stored).to.not.equal(undefined)

        // The same event type from the Connect endpoint still reaches its handler
        await StripeAccount.forge({ stripe_account_external_id: 'acct_refund' }).save()
        signedWith('whsec_connect', { id: 'evt_connect_refund', type: 'charge.refunded', account: 'acct_refund', data: { object: { id: 'ch_2' } } })
        res = factories.mock.response()
        await StripeController.webhook(req, res)
        expect(res.body).to.deep.equal({ received: true })
        expect(StripeController.handleChargeRefunded).to.have.been.called()
      } finally {
        StripeController.handleChargeRefunded = savedHandler
      }
    })

    it('works with only the platform secret set', async () => {
      delete process.env.STRIPE_WEBHOOK_SECRET
      signedWith('whsec_platform')
      await StripeController.webhook(req, res)
      expect(res.body.received).to.equal(true)
      expect(triedSecrets).to.deep.equal(['whsec_platform'])
    })

    it('rejects events no configured secret signed', async () => {
      signedWith('whsec_someone_else')
      await StripeController.webhook(req, res)
      expect(res.statusCode).to.equal(400)
      expect(res.body).to.deep.equal({ error: 'Invalid signature' })
    })

    it('fails when no secret is configured', async () => {
      delete process.env.STRIPE_WEBHOOK_SECRET
      delete process.env.STRIPE_PLATFORM_WEBHOOK_SECRET
      signedWith('whsec_connect')
      await StripeController.webhook(req, res)
      expect(res.statusCode).to.equal(500)
      expect(triedSecrets).to.deep.equal([])
    })
  })
})

describe('subscription email links', () => {
  let StripeController, user, group, product, queued

  before(() => {
    StripeController = require(root('api/controllers/StripeController'))
  })

  beforeEach(async () => {
    await setup.clearDb()
    user = await factories.user().save()
    group = await factories.group().save()
    product = await StripeProduct.create({
      group_id: group.id,
      stripe_product_id: 'prod_links',
      stripe_price_id: 'price_links',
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
    mockify(Queue, 'classMethod', (className, methodName, data) => {
      queued.push({ className, methodName, data })
      return Promise.resolve()
    })
  })

  afterEach(() => unspyify(Queue, 'classMethod'))

  it('links the payment failed email to my transactions', async () => {
    await ContentAccess.create({
      user_id: user.id,
      granted_by_group_id: group.id,
      group_id: group.id,
      product_id: product.id,
      access_type: ContentAccess.Type.STRIPE_PURCHASE,
      stripe_session_id: 'cs_links_failed',
      stripe_subscription_id: 'sub_links_failed',
      status: ContentAccess.Status.ACTIVE
    })

    await StripeController.handleInvoicePaymentFailed({
      data: { object: { id: 'in_links_failed', subscription: 'sub_links_failed', last_payment_error: { message: 'Card declined' } } }
    })

    const email = queued.find(q => q.methodName === 'sendPaymentFailed')
    expect(email).to.exist
    expect(email.data.data.manage_subscription_url).to.equal(Frontend.Route.myTransactions())
    expect(email.data.data.update_payment_url).to.equal(Frontend.Route.myTransactions())
    expect(Frontend.Route.myTransactions()).to.match(/\/my\/transactions$/)
  })

  it('links the renewal reminder email to my transactions', async () => {
    await ContentAccess.create({
      user_id: user.id,
      granted_by_group_id: group.id,
      group_id: group.id,
      product_id: product.id,
      access_type: ContentAccess.Type.STRIPE_PURCHASE,
      stripe_session_id: 'cs_links_reminder',
      stripe_subscription_id: 'sub_links_reminder',
      status: ContentAccess.Status.ACTIVE,
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
    })

    await ContentAccess.sendRenewalReminders()

    const email = queued.find(q => q.methodName === 'sendSubscriptionRenewalReminder')
    expect(email).to.exist
    expect(email.data.data.manage_subscription_url).to.equal(Frontend.Route.myTransactions())
    expect(email.data.data.update_payment_url).to.equal(Frontend.Route.myTransactions())
  })

  describe('with a stubbed subscription', () => {
    let stripeClient, originalSubscriptionRetrieve
    const now = Math.floor(Date.now() / 1000)

    beforeEach(() => {
      stripeClient = require('stripe')()
      originalSubscriptionRetrieve = stripeClient.subscriptions.retrieve
      stripeClient.subscriptions.retrieve = async () => ({ current_period_start: now, current_period_end: now + 30 * 24 * 60 * 60 })
    })

    afterEach(() => {
      stripeClient.subscriptions.retrieve = originalSubscriptionRetrieve
    })

    it('links the purchase confirmation email to my transactions', async () => {
      await StripeController.handleCheckoutSessionCompleted({
        data: {
          object: {
            id: 'cs_links_purchase',
            payment_status: 'paid',
            mode: 'subscription',
            subscription: 'sub_links_purchase',
            created: now,
            amount_total: 1000,
            currency: 'usd',
            metadata: { userId: String(user.id), groupId: String(group.id), offeringId: String(product.id) }
          }
        }
      })

      const email = queued.find(q => q.methodName === 'sendPurchaseConfirmation')
      expect(email).to.exist
      expect(email.data.data.is_subscription).to.be.ok
      expect(email.data.data.manage_subscription_url).to.equal(Frontend.Route.myTransactions())
    })

    it('links the subscription renewed email to my transactions', async () => {
      await ContentAccess.create({
        user_id: user.id,
        granted_by_group_id: group.id,
        group_id: group.id,
        product_id: product.id,
        access_type: ContentAccess.Type.STRIPE_PURCHASE,
        stripe_session_id: 'cs_links_renewed',
        stripe_subscription_id: 'sub_links_renewed',
        status: ContentAccess.Status.ACTIVE
      })

      await StripeController.handleInvoicePaid({
        data: {
          object: {
            id: 'in_links_renewed',
            subscription: 'sub_links_renewed',
            billing_reason: 'subscription_cycle',
            amount_paid: 1000,
            currency: 'usd',
            created: now
          }
        }
      })

      const email = queued.find(q => q.methodName === 'sendSubscriptionRenewed')
      expect(email).to.exist
      expect(email.data.data.manage_subscription_url).to.equal(Frontend.Route.myTransactions())
    })
  })
})

describe('StripeController.handleChargeRefunded', () => {
  let StripeController, stripeClient, originalRetrieve, originalList, sessionListCalls, user, group, product, sentEmails

  const chargeRefundedEvent = {
    id: 'evt_charge_refunded',
    type: 'charge.refunded',
    data: {
      object: {
        id: 'ch_refunded',
        payment_intent: 'pi_refunded',
        amount: 1500,
        amount_refunded: 1500,
        refunded: true,
        currency: 'usd'
      }
    }
  }

  const purchase = (attrs = {}) => ContentAccess.create({
    user_id: user.id,
    granted_by_group_id: group.id,
    group_id: group.id,
    product_id: product.id,
    access_type: ContentAccess.Type.STRIPE_PURCHASE,
    stripe_session_id: 'cs_refunded',
    status: ContentAccess.Status.ACTIVE,
    ...attrs
  })

  before(() => {
    StripeController = require(root('api/controllers/StripeController'))
    stripeClient = require('stripe')()
  })

  beforeEach(async () => {
    await setup.clearDb()
    user = await factories.user({ settings: { locale: 'fr' } }).save()
    group = await factories.group({ name: 'Garden Club' }).save()
    product = await StripeProduct.create({
      group_id: group.id,
      stripe_product_id: 'prod_refunded',
      stripe_price_id: 'price_refunded',
      name: 'Season Pass',
      description: 'season',
      price_in_cents: 1500,
      currency: 'usd',
      renewal_policy: 'manual',
      duration: 'season',
      access_grants: { groupIds: [group.id] },
      publish_status: 'published'
    })
    originalRetrieve = stripeClient.paymentIntents.retrieve
    originalList = stripeClient.checkout.sessions.list
    // Checkout never writes the real session id onto the payment intent
    stripeClient.paymentIntents.retrieve = async () => ({ metadata: { session_id: 'placeholder' } })
    sessionListCalls = []
    stripeClient.checkout.sessions.list = async (params, options) => {
      sessionListCalls.push({ params, options })
      return { data: params.payment_intent === 'pi_refunded' ? [{ id: 'cs_refunded' }] : [] }
    }
    sentEmails = []
    mockify(Queue, 'classMethod', (className, methodName, data) => {
      if (className === 'Email' && methodName === 'sendRefundProcessed') sentEmails.push(data)
      return Promise.resolve()
    })
  })

  afterEach(() => {
    stripeClient.paymentIntents.retrieve = originalRetrieve
    stripeClient.checkout.sessions.list = originalList
    unspyify(Queue, 'classMethod')
  })

  it('emails the member once for a refund issued from the Stripe dashboard', async () => {
    const groupAccess = await purchase()
    const roleAccess = await purchase({ metadata: { accessType: 'role' } })

    await StripeController.handleChargeRefunded(chargeRefundedEvent)

    expect(sessionListCalls).to.deep.equal([{ params: { payment_intent: 'pi_refunded', limit: 1 }, options: {} }])
    expect((await ContentAccess.where({ id: groupAccess.id }).fetch()).get('status')).to.equal(ContentAccess.Status.REFUNDED)
    expect((await ContentAccess.where({ id: roleAccess.id }).fetch()).get('status')).to.equal(ContentAccess.Status.REFUNDED)
    expect(sentEmails).to.have.length(1)
    expect(sentEmails[0].email).to.equal(user.get('email'))
    expect(sentEmails[0].locale).to.equal('fr-FR')
    expect(sentEmails[0].data).to.include({
      offering_name: 'Season Pass',
      group_name: 'Garden Club',
      refund_amount_formatted: '$15.00',
      currency: 'USD',
      refund_reason: null
    })
  })

  it('sends nothing when the refund was made through Hylo, which already emailed the member', async () => {
    await purchase({ status: ContentAccess.Status.REFUNDED })
    const otherAccess = await purchase()

    await StripeController.handleChargeRefunded(chargeRefundedEvent)

    expect((await ContentAccess.where({ id: otherAccess.id }).fetch()).get('status')).to.equal(ContentAccess.Status.REFUNDED)
    expect(sentEmails).to.have.length(0)
  })

  it('looks the session up on the connected account and logs the refund for its group', async () => {
    const stripeAccount = await factories.stripeAccount({ stripe_account_external_id: 'acct_refunded' }).save()
    await group.save({ stripe_account_id: stripeAccount.id }, { patch: true })
    const access = await purchase()

    await StripeController.handleChargeRefunded({ ...chargeRefundedEvent, account: 'acct_refunded' })

    expect(sessionListCalls[0].options).to.deep.equal({ stripeAccount: 'acct_refunded' })
    expect((await ContentAccess.where({ id: access.id }).fetch()).get('status')).to.equal(ContentAccess.Status.REFUNDED)
    const log = await bookshelf.knex('stripe_logs').where({ log_type: 'refund', external_id: 'ch_refunded' }).first()
    expect(String(log.group_id)).to.equal(String(group.id))
    expect(Number(log.amount)).to.equal(1500)
  })

  it('does nothing when no checkout session matches the payment intent', async () => {
    const access = await purchase()

    await StripeController.handleChargeRefunded({
      ...chargeRefundedEvent,
      data: { object: { ...chargeRefundedEvent.data.object, payment_intent: 'pi_subscription_invoice' } }
    })

    expect((await ContentAccess.where({ id: access.id }).fetch()).get('status')).to.equal(ContentAccess.Status.ACTIVE)
    expect(sentEmails).to.have.length(0)
  })

  it('keeps access and sends nothing for a partial refund, but still logs it', async () => {
    const stripeAccount = await factories.stripeAccount({ stripe_account_external_id: 'acct_partial' }).save()
    await group.save({ stripe_account_id: stripeAccount.id }, { patch: true })
    const access = await purchase()

    await StripeController.handleChargeRefunded({
      ...chargeRefundedEvent,
      account: 'acct_partial',
      data: { object: { ...chargeRefundedEvent.data.object, amount_refunded: 500, refunded: false } }
    })

    expect((await ContentAccess.where({ id: access.id }).fetch()).get('status')).to.equal(ContentAccess.Status.ACTIVE)
    expect(sentEmails).to.have.length(0)
    const log = await bookshelf.knex('stripe_logs').where({ log_type: 'refund', external_id: 'ch_refunded' }).first()
    expect(Number(log.amount)).to.equal(500)
  })
})
