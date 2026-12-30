/* eslint-disable no-unused-expressions */
import setup from '../../../test/setup'
import factories from '../../../test/setup/factories'
import mock from 'mock-require'
const { expect } = require('chai')

/* global ContentAccess, GroupMembership, StripeAccount, StripeProduct */

const MEMBER_ROLE_ERROR = 'The All Members role cannot be edited, assigned or used as a requirement'

// Mock StripeService to avoid real API calls
let lastCreateCheckoutSessionArgs = null
let checkoutSessionFromStripe = null
const mockStripeService = {
  createConnectedAccount: async ({ email, country, businessName, groupId }) => ({
    id: 'acct_test_123',
    email: email || 'test@example.com',
    country: country || 'US',
    business_name: businessName || 'Test Business',
    charges_enabled: false,
    payouts_enabled: false,
    details_submitted: false
  }),

  connectExistingAccount: async ({ accountId, groupId }) => ({
    id: accountId,
    email: 'existing@example.com',
    country: 'US',
    business_name: 'Existing Business',
    charges_enabled: true,
    payouts_enabled: true,
    details_submitted: true
  }),

  createAccountLink: async ({ accountId, returnUrl, refreshUrl }) => ({
    url: `https://connect.stripe.com/setup/c/${accountId}`,
    expires_at: Math.floor(Date.now() / 1000) + 3600
  }),

  getAccountStatus: async (accountId) => ({
    id: accountId,
    email: 'test@example.com',
    charges_enabled: true,
    payouts_enabled: true,
    details_submitted: true,
    requirements: []
  }),

  createProduct: async ({ accountId, name, description, priceInCents, currency }) => ({
    id: 'prod_test_123',
    name,
    description: description || '',
    default_price: 'price_test_123',
    active: true
  }),

  updateProduct: async ({ accountId, productId, name, description, priceInCents, currency }) => ({
    id: productId,
    name: name || 'Updated Product',
    description: description || 'Updated description',
    default_price: {
      id: 'price_test_updated',
      unit_amount: priceInCents || 2000,
      currency: currency || 'usd'
    },
    active: true
  }),

  getProducts: async (accountId) => ({
    data: [{
      id: 'prod_test_123',
      name: 'Test Product',
      description: 'A test product',
      default_price: 'price_test_123',
      active: true
    }]
  }),

  getPrice: async (accountId, priceId) => ({
    id: priceId,
    unit_amount: priceId === 'price_unit_test' ? 100 : 2000,
    currency: 'usd'
  }),

  getCheckoutSession: async () => checkoutSessionFromStripe,

  ensureSlidingScaleUnitPriceExists: async () => 'price_unit_test',

  createCheckoutSession: async ({ accountId, priceId, quantity, applicationFeeAmount, successUrl, cancelUrl, metadata, adjustableQuantity }) => {
    lastCreateCheckoutSessionArgs = {
      accountId,
      priceId,
      quantity,
      applicationFeeAmount,
      successUrl,
      cancelUrl,
      metadata,
      adjustableQuantity
    }

    return {
      id: 'cs_test_123',
      url: 'https://checkout.stripe.com/pay/cs_test_123'
    }
  }
}

// Mock the StripeService BEFORE importing the mutations
mock('../../services/StripeService', mockStripeService)

// Now import the mutations after the mock is set up
const {
  createStripeConnectedAccount,
  createStripeAccountLink,
  createStripeOffering,
  updateStripeOffering,
  createStripeCheckoutSession,
  fulfillStripeCheckoutSession
} = mock.reRequire('./stripe')
// Files loaded later (models, controllers) must get the real service, not this partial mock
mock.stop('../../services/StripeService')

describe('Stripe Mutations', () => {
  let user, adminUser, group

  before(async () => {
    // Create test entities
    user = await factories.user().save()
    adminUser = await factories.user().save()
    group = await factories.group().save()

    // Add admin user as group administrator
    await adminUser.joinGroup(group, { assignAdministrator: true })
    // Add regular user as group member
    await user.joinGroup(group)
  })

  after(() => setup.clearDb())

  describe('createStripeConnectedAccount', () => {
    it('creates a connected account for group admins', async () => {
      const testGroup = await factories.group().save()
      await adminUser.joinGroup(testGroup, { assignAdministrator: true })

      const result = await createStripeConnectedAccount(adminUser.id, {
        groupId: testGroup.id,
        email: 'group@example.com',
        businessName: 'Test Group',
        country: 'US'
      })

      expect(result.success).to.be.true
      expect(result.accountId).to.equal('acct_test_123')
      expect(result.message).to.equal('Connected account created successfully')
    })

    it('uses group email and name as defaults', async () => {
      const testGroup = await factories.group({ name: 'Default Group' }).save()
      await adminUser.joinGroup(testGroup, { assignAdministrator: true })

      const result = await createStripeConnectedAccount(adminUser.id, {
        groupId: testGroup.id,
        country: 'CA'
      })

      expect(result.success).to.be.true
      expect(result.accountId).to.equal('acct_test_123')
    })

    it('rejects creation for non-authenticated users', async () => {
      await expect(
        createStripeConnectedAccount(null, {
          groupId: group.id,
          email: 'test@example.com',
          businessName: 'Test'
        })
      ).to.be.rejectedWith('You must be logged in to create a connected account')
    })

    it('rejects creation for non-admin users', async () => {
      await expect(
        createStripeConnectedAccount(user.id, {
          groupId: group.id,
          email: 'test@example.com',
          businessName: 'Test'
        })
      ).to.be.rejectedWith('You must be a group administrator to create a connected account')
    })

    it('rejects creation for non-existent group', async () => {
      await expect(
        createStripeConnectedAccount(adminUser.id, {
          groupId: 99999,
          email: 'test@example.com',
          businessName: 'Test'
        })
      ).to.be.rejectedWith('Group not found')
    })

    // Note: This test uses existingAccountId parameter which is not currently implemented
    it.skip('connects existing Stripe account when existingAccountId provided', async () => {
      // TODO: Implement existingAccountId parameter in createStripeConnectedAccount mutation
    })

    it('rejects connection if group already has Stripe account', async () => {
      const testGroup = await factories.group().save()
      await adminUser.joinGroup(testGroup, { assignAdministrator: true })

      // First, create an account
      await createStripeConnectedAccount(adminUser.id, {
        groupId: testGroup.id,
        email: 'group@example.com',
        businessName: 'Test Group',
        country: 'US'
      })

      // Try to create another account
      await expect(
        createStripeConnectedAccount(adminUser.id, {
          groupId: testGroup.id,
          email: 'group2@example.com',
          businessName: 'Test Group 2',
          country: 'US'
        })
      ).to.be.rejectedWith('This group already has a Stripe account connected')
    })

    // Note: These tests use existingAccountId parameter which is not currently implemented
    // in createStripeConnectedAccount mutation. Skipping until feature is added.
    it.skip('rejects connection with invalid existing account ID', async () => {
      // TODO: Implement existingAccountId parameter in createStripeConnectedAccount mutation
    })

    it.skip('allows connection of unverified accounts', async () => {
      // TODO: Implement existingAccountId parameter in createStripeConnectedAccount mutation
    })
  })

  describe('createStripeAccountLink', () => {
    it('creates an account link for group admins', async () => {
      const result = await createStripeAccountLink(adminUser.id, {
        groupId: group.id,
        accountId: 'acct_test_123',
        returnUrl: 'https://example.com/return',
        refreshUrl: 'https://example.com/refresh'
      })

      expect(result.success).to.be.true
      expect(result.url).to.equal('https://connect.stripe.com/setup/c/acct_test_123')
      expect(result.expiresAt).to.be.a('number')
    })

    it('rejects creation for non-authenticated users', async () => {
      await expect(
        createStripeAccountLink(null, {
          groupId: group.id,
          accountId: 'acct_test_123',
          returnUrl: 'https://example.com/return',
          refreshUrl: 'https://example.com/refresh'
        })
      ).to.be.rejectedWith('You must be logged in to create an account link')
    })

    it('rejects creation for non-admin users', async () => {
      await expect(
        createStripeAccountLink(user.id, {
          groupId: group.id,
          accountId: 'acct_test_123',
          returnUrl: 'https://example.com/return',
          refreshUrl: 'https://example.com/refresh'
        })
      ).to.be.rejectedWith('You must be a group administrator to manage payments')
    })
  })

  describe('createStripeOffering', () => {
    before(async () => {
      // Create a stripe_account for these tests
      const testStripeAccount = await StripeAccount.forge({
        stripe_account_external_id: 'acct_test_123'
      }).save()

      await group.save({ stripe_account_id: testStripeAccount.id })
    })

    it('creates an offering for group admins', async () => {
      const accessGrants = {
        trackIds: [1, 2],
        groupRoleIds: [1],
        groupIds: [group.id]
      }

      const result = await createStripeOffering(adminUser.id, {
        groupId: group.id,
        accountId: 'acct_test_123',
        name: 'Premium Membership',
        description: 'Access to premium content',
        priceInCents: 2000,
        currency: 'usd',
        accessGrants,
        renewalPolicy: 'manual',
        duration: 'lifetime',
        publishStatus: 'published'
      })

      expect(result.success).to.be.true
      expect(result.productId).to.equal('prod_test_123')
      expect(result.priceId).to.equal('price_test_123')
      expect(result.name).to.equal('Premium Membership')
      expect(result.databaseId).to.exist

      // Verify the product was saved to database
      const savedProduct = await StripeProduct.where({ id: result.databaseId }).fetch()
      expect(savedProduct.get('group_id')).to.equal(group.id)
      expect(savedProduct.get('stripe_product_id')).to.equal('prod_test_123')
      expect(savedProduct.get('name')).to.equal('Premium Membership')
      expect(savedProduct.get('price_in_cents')).to.equal(2000)
      expect(savedProduct.get('access_grants')).to.deep.equal(accessGrants)
      expect(savedProduct.get('renewal_policy')).to.equal('manual')
      expect(savedProduct.get('duration')).to.equal('lifetime')
      expect(savedProduct.get('publish_status')).to.equal('published')
    })

    it('creates an offering with minimal required fields', async () => {
      const result = await createStripeOffering(adminUser.id, {
        groupId: group.id,
        accountId: 'acct_test_123',
        name: 'Basic Product',
        description: 'A basic product',
        priceInCents: 1000
      })

      expect(result.success).to.be.true
      expect(result.name).to.equal('Basic Product')

      const savedProduct = await StripeProduct.where({ id: result.databaseId }).fetch()
      expect(savedProduct.get('currency')).to.equal('usd') // default
      expect(savedProduct.get('access_grants')).to.deep.equal({}) // default
      expect(savedProduct.get('renewal_policy')).to.equal('manual') // default
      expect(savedProduct.get('publish_status')).to.equal('unpublished') // default
    })

    it('rejects creation for non-authenticated users', async () => {
      await expect(
        createStripeOffering(null, {
          groupId: group.id,
          accountId: 'acct_test_123',
          name: 'Test Product',
          priceInCents: 1000
        })
      ).to.be.rejectedWith('You must be logged in to create an offering')
    })

    it('rejects creation for non-admin users', async () => {
      await expect(
        createStripeOffering(user.id, {
          groupId: group.id,
          accountId: 'acct_test_123',
          name: 'Test Product',
          priceInCents: 1000
        })
      ).to.be.rejectedWith('You must be a group administrator to create offerings')
    })

    it('rejects the Member role in access grants', async () => {
      const memberRole = await GroupRole.findAllMembersRole(group.id)
      const countOfferings = () => StripeProduct.where({ group_id: group.id }).count().then(Number)
      const before = await countOfferings()

      await expect(
        createStripeOffering(adminUser.id, {
          groupId: group.id,
          accountId: 'acct_test_123',
          name: 'Member Grant',
          priceInCents: 1000,
          accessGrants: { groupIds: [group.id], groupRoleIds: [memberRole.id] }
        })
      ).to.be.rejectedWith(MEMBER_ROLE_ERROR)
      expect(await countOfferings()).to.equal(before)
    })

    it('rejects role ids that are not plain decimal digits in access grants', async () => {
      const memberRole = await GroupRole.findAllMembersRole(group.id)
      const countOfferings = () => StripeProduct.where({ group_id: group.id }).count().then(Number)
      const before = await countOfferings()

      for (const roleId of [`+${memberRole.id}`, `${memberRole.id}x`, `${memberRole.id}.5`]) {
        await expect(
          createStripeOffering(adminUser.id, {
            groupId: group.id,
            accountId: 'acct_test_123',
            name: 'Member Grant',
            priceInCents: 1000,
            accessGrants: { groupIds: [group.id], groupRoleIds: [roleId] }
          }),
          roleId
        ).to.be.rejectedWith('Invalid role id')
      }
      expect(await countOfferings()).to.equal(before)
    })
  })

  describe('updateStripeOffering', () => {
    let testProduct

    before(async () => {
      // Create a stripe_account for these tests
      const testStripeAccount = await StripeAccount.forge({
        stripe_account_external_id: 'acct_test_123'
      }).save()

      await group.save({ stripe_account_id: testStripeAccount.id })

      // Create a test offering
      const result = await createStripeOffering(adminUser.id, {
        groupId: group.id,
        accountId: 'acct_test_123',
        name: 'Original Product',
        description: 'Original description',
        priceInCents: 1000,
        currency: 'usd',
        accessGrants: { groupIds: [group.id], trackIds: [1] },
        renewalPolicy: 'manual',
        duration: 'month',
        publishStatus: 'unpublished'
      })
      testProduct = await StripeProduct.where({ id: result.databaseId }).fetch()
    })

    it('updates offering name and description', async () => {
      const result = await updateStripeOffering(adminUser.id, {
        offeringId: testProduct.id,
        name: 'Updated Product Name',
        description: 'Updated description'
      })

      expect(result.success).to.be.true
      expect(result.message).to.equal('Offering updated successfully')

      // Verify the changes were saved (values come from mocked StripeService)
      await testProduct.refresh()
      expect(testProduct.get('name')).to.equal('Updated Product Name')
      expect(testProduct.get('description')).to.equal('Updated description')
    })

    it('updates offering price and currency', async () => {
      const result = await updateStripeOffering(adminUser.id, {
        offeringId: testProduct.id,
        priceInCents: 2500,
        currency: 'eur'
      })

      expect(result.success).to.be.true

      // Verify the changes were saved (values come from mocked StripeService)
      await testProduct.refresh()
      expect(testProduct.get('price_in_cents')).to.equal(2500)
      expect(testProduct.get('currency')).to.equal('eur')
      expect(testProduct.get('stripe_price_id')).to.equal('price_test_updated')
    })

    it('updates access grants configuration', async () => {
      const newAccessGrants = {
        trackIds: [1, 2, 3],
        groupRoleIds: [1, 2],
        groupIds: [group.id]
      }

      const result = await updateStripeOffering(adminUser.id, {
        offeringId: testProduct.id,
        accessGrants: newAccessGrants
      })

      expect(result.success).to.be.true

      // Verify the changes were saved
      await testProduct.refresh()
      expect(testProduct.get('access_grants')).to.deep.equal(newAccessGrants)
    })

    it('rejects the Member role in access grants', async () => {
      const memberRole = await GroupRole.findAllMembersRole(group.id)
      await testProduct.refresh()
      const before = testProduct.get('access_grants')

      await expect(
        updateStripeOffering(adminUser.id, {
          offeringId: testProduct.id,
          accessGrants: { groupIds: [group.id], groupRoleIds: [String(memberRole.id)] }
        })
      ).to.be.rejectedWith(MEMBER_ROLE_ERROR)

      await testProduct.refresh()
      expect(testProduct.get('access_grants')).to.deep.equal(before)
    })

    it('updates renewal policy and duration', async () => {
      const result = await updateStripeOffering(adminUser.id, {
        offeringId: testProduct.id,
        renewalPolicy: 'automatic',
        duration: 'annual'
      })

      expect(result.success).to.be.true

      // Verify the changes were saved
      await testProduct.refresh()
      expect(testProduct.get('renewal_policy')).to.equal('automatic')
      expect(testProduct.get('duration')).to.equal('annual')
    })

    it('updates publish status to all valid values', async () => {
      // Test unpublished
      let result = await updateStripeOffering(adminUser.id, {
        offeringId: testProduct.id,
        publishStatus: 'unpublished'
      })
      expect(result.success).to.be.true
      await testProduct.refresh()
      expect(testProduct.get('publish_status')).to.equal('unpublished')

      // Test unlisted
      result = await updateStripeOffering(adminUser.id, {
        offeringId: testProduct.id,
        publishStatus: 'unlisted'
      })
      expect(result.success).to.be.true
      await testProduct.refresh()
      expect(testProduct.get('publish_status')).to.equal('unlisted')

      // Test published
      result = await updateStripeOffering(adminUser.id, {
        offeringId: testProduct.id,
        publishStatus: 'published'
      })
      expect(result.success).to.be.true
      await testProduct.refresh()
      expect(testProduct.get('publish_status')).to.equal('published')

      // Test archived
      result = await updateStripeOffering(adminUser.id, {
        offeringId: testProduct.id,
        publishStatus: 'archived'
      })
      expect(result.success).to.be.true
      await testProduct.refresh()
      expect(testProduct.get('publish_status')).to.equal('archived')
    })

    it('rejects invalid publish status', async () => {
      await expect(
        updateStripeOffering(adminUser.id, {
          offeringId: testProduct.id,
          publishStatus: 'invalid_status'
        })
      ).to.be.rejectedWith('Invalid publish status. Must be unpublished, unlisted, published, or archived')
    })

    it('rejects update for non-authenticated users', async () => {
      await expect(
        updateStripeOffering(null, {
          offeringId: testProduct.id,
          name: 'Unauthorized Update'
        })
      ).to.be.rejectedWith('You must be logged in to update an offering')
    })

    it('rejects update for non-admin users', async () => {
      await expect(
        updateStripeOffering(user.id, {
          offeringId: testProduct.id,
          name: 'Unauthorized Update'
        })
      ).to.be.rejectedWith('You must be a group administrator to update offerings')
    })

    it('rejects update for non-existent offering', async () => {
      await expect(
        updateStripeOffering(adminUser.id, {
          offeringId: 99999,
          name: 'Non-existent Offering'
        })
      ).to.be.rejectedWith('Offering not found')
    })

    it('rejects update when group has no Stripe account', async () => {
      // Create a group without a Stripe account
      const groupWithoutStripe = await factories.group().save()
      await adminUser.joinGroup(groupWithoutStripe, { assignAdministrator: true })

      const productWithoutStripe = await StripeProduct.create({
        group_id: groupWithoutStripe.id,
        stripe_product_id: 'prod_no_stripe',
        stripe_price_id: 'price_no_stripe',
        name: 'Product Without Stripe',
        description: 'A product for a group without Stripe',
        price_in_cents: 1000,
        currency: 'usd'
      })

      await expect(
        updateStripeOffering(adminUser.id, {
          offeringId: productWithoutStripe.id,
          name: 'Updated Name'
        })
      ).to.be.rejectedWith('Group does not have a connected Stripe account')
    })
  })

  describe('createStripeCheckoutSession', () => {
    let testOffering

    before(async () => {
      // Create a stripe_account for these tests
      const testStripeAccount = await StripeAccount.forge({
        stripe_account_external_id: 'acct_test_123'
      }).save()

      await group.save({ stripe_account_id: testStripeAccount.id })

      // Create a test offering
      const result = await createStripeOffering(adminUser.id, {
        groupId: group.id,
        accountId: 'acct_test_123',
        name: 'Test Offering',
        description: 'A test offering',
        priceInCents: 2000,
        currency: 'usd',
        accessGrants: { groupIds: [group.id] },
        publishStatus: 'published'
      })
      testOffering = await StripeProduct.where({ id: result.databaseId }).fetch()
    })

    it('creates a checkout session using offeringId', async () => {
      const result = await createStripeCheckoutSession(user.id, {
        groupId: group.id,
        offeringId: testOffering.id,
        quantity: 1,
        successUrl: 'https://example.com/success',
        cancelUrl: 'https://example.com/cancel',
        metadata: { source: 'web' }
      })

      expect(result.success).to.be.true
      expect(result.sessionId).to.equal('cs_test_123')
      expect(result.url).to.equal('https://checkout.stripe.com/pay/cs_test_123')
    })

    it('creates a checkout session with default quantity', async () => {
      const result = await createStripeCheckoutSession(user.id, {
        groupId: group.id,
        offeringId: testOffering.id,
        successUrl: 'https://example.com/success',
        cancelUrl: 'https://example.com/cancel'
      })

      expect(result.success).to.be.true
      expect(result.sessionId).to.equal('cs_test_123')
    })

    it('forwards adjustableQuantity to StripeService and uses minimum quantity', async () => {
      lastCreateCheckoutSessionArgs = null

      const adjustableQuantity = {
        enabled: true,
        minimum: 2,
        maximum: 10
      }

      const result = await createStripeCheckoutSession(user.id, {
        groupId: group.id,
        offeringId: testOffering.id,
        adjustableQuantity,
        successUrl: 'https://example.com/success',
        cancelUrl: 'https://example.com/cancel'
      })

      expect(result.success).to.be.true
      expect(lastCreateCheckoutSessionArgs).to.not.equal(null)
      expect(lastCreateCheckoutSessionArgs.priceId).to.equal('price_unit_test')
      expect(lastCreateCheckoutSessionArgs.adjustableQuantity).to.deep.equal(adjustableQuantity)
      expect(lastCreateCheckoutSessionArgs.quantity).to.equal(2)
    })

    it('infers adjustableQuantity from offering.access_grants.slidingScale', async () => {
      lastCreateCheckoutSessionArgs = null

      const currentAccessGrants = testOffering.get('access_grants') || {}
      const slidingScale = {
        enabled: true,
        minimum: 3,
        maximum: 12
      }

      await testOffering.save({
        access_grants: {
          ...currentAccessGrants,
          slidingScale
        }
      })

      const result = await createStripeCheckoutSession(user.id, {
        groupId: group.id,
        offeringId: testOffering.id,
        successUrl: 'https://example.com/success',
        cancelUrl: 'https://example.com/cancel'
      })

      expect(result.success).to.be.true
      expect(lastCreateCheckoutSessionArgs).to.not.equal(null)
      expect(lastCreateCheckoutSessionArgs.priceId).to.equal('price_unit_test')
      expect(lastCreateCheckoutSessionArgs.adjustableQuantity).to.deep.equal({
        enabled: true,
        minimum: 3,
        maximum: 12
      })
      expect(lastCreateCheckoutSessionArgs.quantity).to.equal(3)
    })

    it('defaults slidingScale min/max when omitted', async () => {
      lastCreateCheckoutSessionArgs = null

      const currentAccessGrants = testOffering.get('access_grants') || {}
      await testOffering.save({
        access_grants: {
          ...currentAccessGrants,
          slidingScale: {
            enabled: true
          }
        }
      })

      const result = await createStripeCheckoutSession(user.id, {
        groupId: group.id,
        offeringId: testOffering.id,
        successUrl: 'https://example.com/success',
        cancelUrl: 'https://example.com/cancel'
      })

      expect(result.success).to.be.true
      expect(lastCreateCheckoutSessionArgs).to.not.equal(null)
      expect(lastCreateCheckoutSessionArgs.priceId).to.equal('price_unit_test')
      expect(lastCreateCheckoutSessionArgs.adjustableQuantity).to.deep.equal({
        enabled: true,
        minimum: 1,
        maximum: 999999
      })
      expect(lastCreateCheckoutSessionArgs.quantity).to.equal(1)
    })

    it('infers adjustableQuantity from offering.metadata.slidingScale', async () => {
      lastCreateCheckoutSessionArgs = null

      await testOffering.save({
        access_grants: { groupIds: [group.id] },
        metadata: {
          slidingScale: {
            enabled: true,
            minimum: 4,
            maximum: 9
          }
        }
      })

      const result = await createStripeCheckoutSession(user.id, {
        groupId: group.id,
        offeringId: testOffering.id,
        successUrl: 'https://example.com/success',
        cancelUrl: 'https://example.com/cancel'
      })

      expect(result.success).to.be.true
      expect(lastCreateCheckoutSessionArgs.adjustableQuantity).to.deep.equal({
        enabled: true,
        minimum: 4,
        maximum: 9
      })
      expect(lastCreateCheckoutSessionArgs.quantity).to.equal(4)
    })

    it('rejects unauthenticated checkout sessions', async () => {
      await expect(
        createStripeCheckoutSession(null, {
          groupId: group.id,
          offeringId: testOffering.id,
          successUrl: 'https://example.com/success',
          cancelUrl: 'https://example.com/cancel'
        })
      ).to.be.rejectedWith('You must be logged in to purchase an offering')
    })

    it('rejects checkout session for non-existent offering', async () => {
      await expect(
        createStripeCheckoutSession(user.id, {
          groupId: group.id,
          offeringId: 99999,
          successUrl: 'https://example.com/success',
          cancelUrl: 'https://example.com/cancel'
        })
      ).to.be.rejectedWith('Offering not found')
    })

    it('rejects checkout session when offering does not belong to group', async () => {
      const otherGroup = await factories.group().save()
      const otherStripeAccount = await StripeAccount.forge({
        stripe_account_external_id: 'acct_other_123'
      }).save()
      await otherGroup.save({ stripe_account_id: otherStripeAccount.id })

      // Make adminUser an admin of otherGroup so they can create an offering
      await adminUser.joinGroup(otherGroup, { assignAdministrator: true })

      const otherOffering = await createStripeOffering(adminUser.id, {
        groupId: otherGroup.id,
        accountId: 'acct_other_123',
        name: 'Other Group Offering',
        priceInCents: 1000
      })
      const otherOfferingModel = await StripeProduct.where({ id: otherOffering.databaseId }).fetch()

      await expect(
        createStripeCheckoutSession(user.id, {
          groupId: group.id,
          offeringId: otherOfferingModel.id,
          successUrl: 'https://example.com/success',
          cancelUrl: 'https://example.com/cancel'
        })
      ).to.be.rejectedWith('Offering does not belong to the specified group')
    })

    it('rejects checkout session when group has no Stripe account', async () => {
      const groupWithoutStripe = await factories.group().save()
      const offeringWithoutStripe = await StripeProduct.create({
        group_id: groupWithoutStripe.id,
        stripe_product_id: 'prod_no_stripe',
        stripe_price_id: 'price_no_stripe',
        name: 'Offering Without Stripe',
        price_in_cents: 1000,
        currency: 'usd'
      })

      await expect(
        createStripeCheckoutSession(user.id, {
          groupId: groupWithoutStripe.id,
          offeringId: offeringWithoutStripe.id,
          successUrl: 'https://example.com/success',
          cancelUrl: 'https://example.com/cancel'
        })
      ).to.be.rejectedWith('Group does not have a Stripe account configured')
    })
  })

  describe('fulfillStripeCheckoutSession', () => {
    let buyer, sellingGroup, offering

    beforeEach(async () => {
      buyer = await factories.user().save()
      const stripeAccount = await StripeAccount.forge({ stripe_account_external_id: 'acct_fulfill_123' }).save()
      sellingGroup = await factories.group({ stripe_account_id: stripeAccount.id }).save()
      offering = await StripeProduct.create({
        group_id: sellingGroup.id,
        stripe_product_id: 'prod_fulfill',
        stripe_price_id: 'price_fulfill',
        name: 'Membership',
        price_in_cents: 1000,
        currency: 'usd',
        access_grants: { groupIds: [sellingGroup.id] }
      })
      checkoutSessionFromStripe = {
        id: `cs_test_fulfill_${buyer.id}`,
        payment_status: 'paid',
        amount_total: 1000,
        currency: 'usd',
        metadata: { userId: String(buyer.id), offeringId: String(offering.id), groupId: String(sellingGroup.id) }
      }
    })

    const fulfill = userId => fulfillStripeCheckoutSession(userId, {
      sessionId: checkoutSessionFromStripe.id,
      offeringId: offering.id
    })

    it('reports success once the buyer is in, and again when repeated', async () => {
      expect(await fulfill(buyer.id)).to.deep.equal({ success: true, message: 'Access granted' })
      expect(await GroupMembership.hasActiveMembership(buyer.id, sellingGroup.id)).to.be.true

      expect(await fulfill(buyer.id)).to.deep.equal({ success: true, message: 'Access already granted' })
      expect((await ContentAccess.forStripeSession(checkoutSessionFromStripe.id)).length).to.equal(1)
    })

    it('fails when the buyer could not be added, and succeeds when tried again', async () => {
      const ensureMembership = GroupMembership.ensureMembership
      let calls = 0
      GroupMembership.ensureMembership = async () => {
        calls++
        throw new Error('join failed')
      }
      try {
        await expect(fulfill(buyer.id)).to.be.rejectedWith('Could not grant access: not_joined')
      } finally {
        GroupMembership.ensureMembership = ensureMembership
      }
      expect(calls).to.equal(1)

      expect((await fulfill(buyer.id)).success).to.be.true
      expect((await ContentAccess.forStripeSession(checkoutSessionFromStripe.id)).length).to.equal(1)
    })

    it('says when the payment has not gone through', async () => {
      checkoutSessionFromStripe.payment_status = 'unpaid'
      const error = await fulfill(buyer.id).catch(e => e)
      expect(error.extensions.code).to.equal('CHECKOUT_NOT_PAID')
      expect(await GroupMembership.hasActiveMembership(buyer.id, sellingGroup.id)).to.be.false
    })

    it('says when someone else made the purchase', async () => {
      const error = await fulfill(user.id).catch(e => e)
      expect(error.extensions.code).to.equal('CHECKOUT_SESSION_NOT_YOURS')
      expect(await GroupMembership.hasActiveMembership(user.id, sellingGroup.id)).to.be.false
    })
  })
})
