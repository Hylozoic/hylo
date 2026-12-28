import '../../setup'
const { expect } = require('chai')
const Stripe = require('stripe')
const StripeService = require('../../../api/services/StripeService')

describe('StripeService.createCheckoutSession', () => {
  // test/setup/core.js gives every `new Stripe()` the same mock client
  const stripeClient = new Stripe('sk_test_x')
  let originalCreate, originalEnsureDonationPriceExists, created

  beforeEach(() => {
    created = []
    originalCreate = stripeClient.checkout.sessions.create
    originalEnsureDonationPriceExists = StripeService.ensureDonationPriceExists
    stripeClient.checkout.sessions.create = async (config, options) => {
      created.push({ config, options })
      return { id: 'cs_test_1', url: 'https://checkout.stripe.com/pay/cs_test_1' }
    }
    StripeService.ensureDonationPriceExists = async () => 'price_donation'
  })

  afterEach(() => {
    stripeClient.checkout.sessions.create = originalCreate
    StripeService.ensureDonationPriceExists = originalEnsureDonationPriceExists
  })

  for (const mode of ['payment', 'subscription']) {
    it(`only offers payment methods that confirm immediately in ${mode} mode`, async () => {
      await StripeService.createCheckoutSession({
        accountId: 'acct_1',
        priceId: 'price_1',
        applicationFeeAmount: 140,
        successUrl: 'https://hylo.test/success',
        cancelUrl: 'https://hylo.test/cancel',
        mode
      })

      expect(created).to.have.length(1)
      expect(created[0].options).to.deep.equal({ stripeAccount: 'acct_1' })
      expect(created[0].config.mode).to.equal(mode)
      expect(created[0].config.allowed_payment_method_types).to.deep.equal(['card', 'link'])
    })
  }
})
