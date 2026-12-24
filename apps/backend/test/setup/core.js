process.env.NODE_ENV = 'test'

// Set test environment variables if not already set
process.env.INBOUND_EMAIL_SALT = process.env.INBOUND_EMAIL_SALT || 'FFFFAAAA123456789'
process.env.INBOUND_EMAIL_DOMAIN = process.env.INBOUND_EMAIL_DOMAIN || 'inbound-staging.hylo.com'
process.env.PLAY_APP_SECRET = process.env.PLAY_APP_SECRET || 'quxgrault12345678'
process.env.PUSH_NOTIFICATIONS_ENABLED = process.env.PUSH_NOTIFICATIONS_ENABLED || 'true'
process.env.PUSH_NOTIFICATIONS_TESTING_ENABLED = process.env.PUSH_NOTIFICATIONS_TESTING_ENABLED || 'true'
process.env.HYLO_TESTER_IDS = process.env.HYLO_TESTER_IDS || '1'
// Here rather than in ./index: a test file can load modules that build a Stripe client before it imports ./index
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || 'sk_test_fake_key_for_testing_purposes'
process.env.STRIPE_API_KEY = process.env.STRIPE_API_KEY || 'sk_test_fake_api_key_for_testing_purposes'

// Tests must never send email (#1722): sendwithus delivers mail sent with a *test* key to the account owner.
// Blank the key before lib/skiff.js runs dotenv (dotenv never overrides a variable that is already set), and give
// anything that requires 'sendwithus' a client that refuses to send (see the require hook below).
// api/services/Email.js also refuses to send under NODE_ENV=test.
process.env.SENDWITHUS_KEY = ''

// just set up the test globals, not the test database

const chai = require('chai')

chai.use(require('chai-things'))
chai.use(require('chai-spies'))
chai.use(require('chai-as-promised'))
chai.use(require('chai-datetime'))

global.spy = chai.spy
global.expect = chai.expect

// Create a global Stripe mock that can be used by test modules (`new Stripe(key)` yields this singleton).
// Webhook tests stub `global.__stripeWebhookConstructEvent` (see StripeController.test.js).
const mockStripeClient = {
  charges: {
    create: () => Promise.resolve({})
  },
  customers: {
    create: () => Promise.resolve({})
  },
  accounts: {
    create: async () => ({}),
    retrieve: async () => ({}),
    update: async () => ({})
  },
  accountLinks: {
    create: async () => ({})
  },
  products: {
    create: async () => ({}),
    update: async () => ({}),
    list: async () => ({})
  },
  prices: {
    create: async () => ({}),
    retrieve: async () => ({})
  },
  checkout: {
    sessions: {
      create: async () => ({}),
      retrieve: async () => ({})
    }
  },
  subscriptions: {
    retrieve: async () => ({})
  },
  invoices: {
    retrieve: async () => ({})
  },
  paymentIntents: {
    retrieve: async () => ({})
  },
  // Raw API calls (e.g. invoice payments, which stripe-node has no resource for); empty list by default
  rawRequest: async () => ({ data: [] }),
  webhooks: {
    constructEvent: (payload, signature, secret) => {
      if (typeof global.__stripeWebhookConstructEvent === 'function') {
        return global.__stripeWebhookConstructEvent(payload, signature, secret)
      }
      throw new Error('stripe.webhooks.constructEvent is not stubbed for this test')
    }
  }
}

function stubSendwithusClient () {
  return {
    send: (opts, callback) => callback(new Error('sendwithus is stubbed in tests (test/setup/core.js)'))
  }
}

// Mock require.cache for 'stripe' and 'sendwithus' modules
const Module = require('module')
const originalRequire = Module.prototype.require
Module.prototype.require = function (id) {
  if (id === 'sendwithus') return stubSendwithusClient
  if (id === 'stripe') {
    return function () {
      return mockStripeClient
    }
  }
  return originalRequire.apply(this, arguments)
}
