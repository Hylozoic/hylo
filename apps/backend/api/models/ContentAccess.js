/* eslint-disable camelcase */
import { groupBy } from 'lodash'
import sentry from '../../lib/sentry'
import { notifyPaymentAfterBlock, notifySubscriptionsNotCancelled } from '../../lib/blockedMemberNotices'
const { createTrackScope, createGroupRoleScope, createGroupScope } = require('../../lib/scopes')
const StripeService = require('../services/StripeService')
const { normalizeLocaleToFull } = require('../../lib/localeHelpers')

function formatCurrencyFromMinorUnits (amountMinor, currencyCode) {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: (currencyCode || 'USD').toUpperCase()
    }).format((amountMinor || 0) / 100)
  } catch (e) {
    return `${((amountMinor || 0) / 100).toFixed(2)} ${(currencyCode || 'USD').toUpperCase()}`
  }
}

const CANCELLATION_ATTEMPTS = 3
const CANCELLATION_RETRY_DELAY = 60 * 1000

/**
 * Whether we know the record's subscription is over at Stripe. ContentAccess.revoke sets
 * subscriptionCancelled even when Stripe failed, so that marker counts only on refunds,
 * which set it after Stripe confirmed.
 */
function isSubscriptionKnownToHaveEnded (access) {
  const metadata = access.get('metadata') || {}
  return !!metadata.subscription_canceled_at ||
    !!metadata.subscriptionCancelledAt ||
    (access.get('status') === 'refunded' && !!metadata.subscriptionCancelled)
}

/** Cancels at Stripe right away, without a refund. Throws unless the subscription has ended. */
async function endSubscriptionAtStripe (access) {
  const stripeAccountId = access.related('grantedByGroup').get('stripe_account_id')
  const stripeAccount = stripeAccountId && await StripeAccount.where({ id: stripeAccountId }).fetch()
  if (!stripeAccount) throw new Error('The group has no connected Stripe account')

  const accountId = stripeAccount.get('stripe_account_external_id')
  const subscriptionId = access.get('stripe_subscription_id')
  // Stripe refuses to cancel twice, so a retry must notice that an earlier attempt worked
  const { status } = await StripeService.getSubscription(accountId, subscriptionId)
  if (status === 'canceled' || status === 'incomplete_expired') return
  await StripeService.cancelSubscription({ accountId, subscriptionId, immediately: true })
}

module.exports = bookshelf.Model.extend({
  tableName: 'content_access',
  requireFetch: false,
  hasTimestamps: true,

  /**
   * The user who has access
   */
  user: function () {
    return this.belongsTo(User, 'user_id')
  },

  /**
   * The group that grants this access
   * Required - this is the group administering the access grant
   */
  grantedByGroup: function () {
    return this.belongsTo(Group, 'granted_by_group_id')
  },

  /**
   * The group this access grant is for (optional)
   * Can be null for system-level or cross-group grants
   */
  group: function () {
    return this.belongsTo(Group, 'group_id')
  },

  /**
   * The Stripe product this access was granted for (optional - for paid access)
   */
  product: function () {
    return this.belongsTo(StripeProduct, 'product_id')
  },

  /**
   * Optional track that this access grant is for
   * If set, this grants access to a specific track within the group
   */
  track: function () {
    return this.belongsTo(Track, 'track_id')
  },

  /**
   * Optional group role that this access grant is for
   * If set, this grants a specific group role within the group
   */
  groupRole: function () {
    return this.belongsTo(GroupRole, 'group_role_id')
  },

  /**
   * The admin who granted this access (for admin-granted free access)
   */
  grantedBy: function () {
    return this.belongsTo(User, 'granted_by_id')
  },

  /**
   * Check if this access has expired
   * @returns {Boolean}
   */
  isExpired: function () {
    const expiresAt = this.get('expires_at')
    return expiresAt && new Date(expiresAt) < new Date()
  },

  /**
   * Check if this access is currently active
   * @returns {Boolean}
   */
  isActive: function () {
    return this.get('status') === 'active' && !this.isExpired()
  },

  /**
   * Get the scope string that this content access grants
   * Note: Each content_access record grants exactly ONE scope - either a track, role, or group scope
   * @returns {String|null} Single scope string (e.g., 'group:123', 'track:456', 'group_role:123:789')
   */
  getScope: function () {
    const trackId = this.get('track_id')
    const groupRoleId = this.get('group_role_id')
    const groupId = this.get('group_id')
    const grantedByGroupId = this.get('granted_by_group_id')

    // Each content_access record should only have one of these set
    if (trackId) {
      return createTrackScope(trackId)
    } else if (groupRoleId) {
      // Use group_id if available, otherwise fall back to granted_by_group_id
      const scopeGroupId = groupId || grantedByGroupId
      if (!scopeGroupId) {
        console.warn('Cannot create group role scope: missing group_id and granted_by_group_id')
        return null
      }
      return createGroupRoleScope(groupRoleId, scopeGroupId)
    } else if (groupId) {
      return createGroupScope(groupId)
    }

    return null
  }

}, {
  // Status constants
  Status: {
    ACTIVE: 'active',
    EXPIRED: 'expired',
    REVOKED: 'revoked',
    REFUNDED: 'refunded'
  },

  // Access type constants
  Type: {
    STRIPE_PURCHASE: 'stripe_purchase',
    ADMIN_GRANT: 'admin_grant'
  },

  // metadata.revokeReason of access that a block revoked
  BLOCKED_REASON: 'Blocked from group',

  wasRevokedByBlock: function (access) {
    return access.get('status') === ContentAccess.Status.REVOKED &&
      access.get('metadata')?.revokeReason === ContentAccess.BLOCKED_REASON
  },

  /**
   * Create a new content access record
   * Note: The database triggers will automatically update the user_scopes table
   * to materialize the access as scopes for the user.
   *
   * @param {Object} attrs - Access attributes
   * @param {String|Number} attrs.user_id - User receiving access
   * @param {String|Number} attrs.granted_by_group_id - Group granting the access (required)
   * @param {String|Number} [attrs.group_id] - Group the access is for (optional)
   * @param {String} attrs.access_type - Type: 'stripe_purchase' or 'admin_grant'
   * @param {String} [attrs.product_id] - Optional Stripe product ID
   * @param {String} [attrs.track_id] - Optional track ID
   * @param {String} [attrs.group_role_id] - Optional group role ID
   * @param {Date} [attrs.expires_at] - Optional expiration date
   * @param {String} [attrs.stripe_session_id] - For Stripe purchases
   * @param {String} [attrs.stripe_subscription_id] - Stripe subscription ID (for recurring purchases)
   * @param {String} [attrs.granted_by_id] - Admin who granted access
   * @param {Object} [attrs.metadata] - Additional metadata
   * @param {Object} options - Options including transacting
   * @returns {Promise<ContentAccess>}
   */
  create: async function (attrs, { transacting } = {}) {
    // Set defaults
    const defaults = {
      status: this.Status.ACTIVE,
      metadata: {}
    }

    // Filter out undefined values to prevent SQL errors
    const filteredAttrs = Object.entries(attrs).reduce((acc, [key, value]) => {
      if (value !== undefined) {
        acc[key] = value
      }
      return acc
    }, {})

    return this.forge({ ...defaults, ...filteredAttrs }).save({}, { transacting })
  },

  /**
   * Grant free access to content (admin action)
   * @param {Object} params
   * @param {String|Number} params.userId - User to grant access to
   * @param {String|Number} params.grantedByGroupId - Group granting the access (required)
   * @param {String|Number} params.groupId - Group to grant access for (optional)
   * @param {String|Number} params.grantedById - Admin granting the access (optional)
   * @param {String|Number} [params.productId] - Optional product
   * @param {String|Number} [params.trackId] - Optional track
   * @param {String|Number} [params.groupRoleId] - Optional group role
   * @param {Date} [params.expiresAt] - Optional expiration
   * @param {String} [params.reason] - Reason for granting access (stored in metadata)
   * @param {Object} options - Options including transacting
   * @returns {Promise<ContentAccess>}
   */
  grantAccess: async function ({
    userId,
    grantedByGroupId,
    groupId,
    grantedById,
    productId,
    trackId,
    groupRoleId,
    expiresAt,
    reason
  }, { transacting } = {}) {
    const metadata = {}
    if (reason) metadata.reason = reason

    return this.create({
      user_id: userId,
      granted_by_group_id: grantedByGroupId,
      group_id: groupId,
      product_id: productId,
      track_id: trackId,
      group_role_id: groupRoleId,
      access_type: this.Type.ADMIN_GRANT,
      granted_by_id: grantedById,
      expires_at: expiresAt,
      metadata
    }, { transacting })
  },

  /**
   * Record a Stripe purchase (called from webhook handler)
   * @param {Object} params
   * @param {String|Number} params.userId - User who made the purchase
   * @param {String|Number} params.grantedByGroupId - Group making the purchase available (required)
   * @param {String|Number} params.groupId - Group the purchase is for (optional)
   * @param {String|Number} params.productId - Stripe product ID (from stripe_products table)
   * @param {String|Number} [params.trackId] - Optional track
   * @param {String|Number} [params.groupRoleId] - Optional group role
   * @param {String} params.sessionId - Stripe checkout session ID
   * @param {String} [params.stripeSubscriptionId] - Stripe subscription ID (for recurring purchases)
   * @param {String} [params.stripeCustomerId] - Stripe customer ID on connected account (cus_...)
   * @param {Date} [params.expiresAt] - When access expires
   * @param {Object} [params.metadata] - Additional metadata
   * @param {Object} options - Options including transacting
   * @returns {Promise<ContentAccess>}
   */
  recordPurchase: async function ({
    userId,
    grantedByGroupId,
    groupId,
    productId,
    trackId,
    groupRoleId,
    sessionId,
    stripeSubscriptionId,
    stripeCustomerId,
    expiresAt,
    metadata = {}
  }, { transacting } = {}) {
    return this.create({
      user_id: userId,
      granted_by_group_id: grantedByGroupId,
      group_id: groupId,
      product_id: productId,
      track_id: trackId,
      group_role_id: groupRoleId,
      access_type: this.Type.STRIPE_PURCHASE,
      stripe_session_id: sessionId,
      stripe_subscription_id: stripeSubscriptionId,
      stripe_customer_id: stripeCustomerId || null,
      expires_at: expiresAt,
      metadata
    }, { transacting })
  },

  /**
   * Revoke access (changes status to revoked)
   * Also cancels any associated Stripe subscription.
   * Note: Database triggers will automatically remove the corresponding scopes
   * from the user_scopes table.
   *
   * @param {String|Number} accessId - The access record ID
   * @param {String|Number} revokedById - Admin who revoked the access
   * @param {String} [reason] - Reason for revocation
   * @param {Object} options - Options including transacting
   * @returns {Promise<ContentAccess>}
   */
  revoke: async function (accessId, revokedById, reason, { transacting } = {}) {
    const access = await this.where({ id: accessId }).fetch({
      transacting,
      withRelated: ['grantedByGroup']
    })
    if (!access) {
      throw new Error('Access record not found')
    }

    const subscriptionId = access.get('stripe_subscription_id')
    const grantedByGroup = access.related('grantedByGroup')

    // Cancel the Stripe subscription if one exists
    if (subscriptionId && grantedByGroup) {
      const stripeAccountId = grantedByGroup.get('stripe_account_id')
      if (stripeAccountId) {
        try {
          // Get the external Stripe account ID from StripeAccount model
          const stripeAccount = await StripeAccount.where({ id: stripeAccountId }).fetch()
          if (stripeAccount) {
            const externalAccountId = stripeAccount.get('stripe_account_external_id')
            await StripeService.cancelSubscription({
              accountId: externalAccountId,
              subscriptionId,
              immediately: true
            })
          }
        } catch (error) {
          // Log but don't fail the revocation if subscription cancellation fails
          console.error(`Failed to cancel subscription ${subscriptionId}:`, error.message)
        }
      }
    }

    const metadata = access.get('metadata') || {}
    metadata.revokedAt = new Date().toISOString()
    metadata.revokedBy = revokedById
    if (reason) metadata.revokeReason = reason
    if (subscriptionId) metadata.subscriptionCancelled = true

    return access.save({
      status: this.Status.REVOKED,
      metadata
    }, { transacting })
  },

  /**
   * Cancel a person's paid subscriptions right away, without a refund, and revoke the access
   * they pay for. Each subscription is cancelled once, however many access records it has.
   * Unlike revoke, it records a subscription as cancelled only when Stripe confirms, and
   * returns the ones it couldn't cancel. Safe to run again: it skips subscriptions that ended.
   *
   * @param {Object} params
   * @param {String|Number} params.userId - The subscriber
   * @param {String|Number} [params.grantedByGroupId] - Only offerings sold by this group; default all groups
   * @param {String} [params.subscriptionId] - Only this subscription
   * @param {Date|String} [params.createdBefore] - Only subscriptions bought before this time
   * @param {String|Number} [params.revokedById] - Who caused this
   * @param {String} [params.reason] - Stored as metadata.revokeReason
   * @returns {Promise<{ cancelled: String[], failed: Array<{ subscriptionId: String, offeringName: String, error: String }> }>}
   */
  cancelSubscriptions: async function ({ userId, grantedByGroupId, subscriptionId, createdBefore, revokedById, reason }) {
    const records = await ContentAccess.query(q => {
      q.where({ user_id: userId }).whereNotNull('stripe_subscription_id').orderBy('id')
      if (grantedByGroupId) q.where({ granted_by_group_id: grantedByGroupId })
      if (subscriptionId) q.where({ stripe_subscription_id: subscriptionId })
      if (createdBefore) q.where('created_at', '<', createdBefore)
    }).fetchAll({ withRelated: ['grantedByGroup', 'product'] })

    const running = Object.entries(groupBy(records.models, access => access.get('stripe_subscription_id')))
      .filter(([, accesses]) => !accesses.some(isSubscriptionKnownToHaveEnded))

    // Merged in the database, because Stripe's webhooks write to the same records
    const update = (accesses, metadata, attrs = {}) => bookshelf.knex('content_access')
      .whereIn('id', accesses.map(access => access.id))
      .update({
        ...attrs,
        metadata: bookshelf.knex.raw("coalesce(metadata, '{}'::jsonb) || ?::jsonb", [JSON.stringify(metadata)]),
        updated_at: new Date()
      })

    // Revoke first: access must end even if Stripe is down, and the webhook for a cancelled
    // subscription marks access that is still active as expired
    const active = running.flatMap(([, accesses]) => accesses)
      .filter(access => access.get('status') === ContentAccess.Status.ACTIVE)
    if (active.length > 0) {
      await update(active, {
        revokedAt: new Date().toISOString(),
        ...(revokedById ? { revokedBy: revokedById } : {}),
        ...(reason ? { revokeReason: reason } : {})
      }, { status: ContentAccess.Status.REVOKED })
    }

    const result = { cancelled: [], failed: [] }
    for (const [id, accesses] of running) {
      try {
        await endSubscriptionAtStripe(accesses[0])
      } catch (error) {
        console.error(`Failed to cancel subscription ${id}:`, error.message)
        result.failed.push({ subscriptionId: id, offeringName: accesses[0].related('product').get('name'), error: error.message })
        continue
      }
      await update(accesses, { subscriptionCancelled: true, subscriptionCancelledAt: new Date().toISOString() })
      result.cancelled.push(id)
    }
    return result
  },

  /**
   * Queue the cancellation that comes with a block. Never rejects. If the queue refuses the
   * job, it cancels here instead, with no retries.
   */
  queueCancellationAfterBlock: async function (params) {
    try {
      await Queue.classMethod('ContentAccess', 'cancelSubscriptionsAfterBlock', params)
    } catch (queueError) {
      try {
        await ContentAccess.cancelSubscriptionsAfterBlock({ ...params, attempt: CANCELLATION_ATTEMPTS })
      } catch (error) {
        console.error(`Error cancelling subscriptions of blocked user ${params.userId} in group ${params.groupId}:`, error)
        sentry.captureException(error, { extra: params })
      }
    }
  },

  /**
   * Background job: cancel what a blocked person pays the group for. Tries again a few times,
   * then tells the group's Administrators which subscriptions may still be running.
   *
   * @param {Object} params
   * @param {String|Number} params.userId - The blocked person
   * @param {String|Number} params.groupId - The group that sold the subscriptions
   * @param {String|Number} [params.blockedById]
   * @param {String} [params.blockedAt]
   * @param {String} [params.subscriptionId] - Only this subscription
   * @param {Number} [params.attempt]
   */
  cancelSubscriptionsAfterBlock: async function ({ userId, groupId, blockedById, blockedAt, subscriptionId, attempt = 1 }) {
    // Someone unblocked in the meantime may have subscribed again: leave that subscription alone
    const isStillBlocked = await GroupMembership.isBlocked(userId, groupId)
    const { failed } = await ContentAccess.cancelSubscriptions({
      userId,
      grantedByGroupId: groupId,
      subscriptionId,
      createdBefore: isStillBlocked ? null : blockedAt,
      revokedById: blockedById,
      reason: ContentAccess.BLOCKED_REASON
    })
    if (failed.length === 0) return

    if (attempt < CANCELLATION_ATTEMPTS) {
      await Queue.classMethod('ContentAccess', 'cancelSubscriptionsAfterBlock',
        { userId, groupId, blockedById, blockedAt, subscriptionId, attempt: attempt + 1 },
        CANCELLATION_RETRY_DELAY * attempt)
      return
    }
    await notifySubscriptionsNotCancelled({
      user: await User.find(userId, {}, false),
      group: await Group.find(groupId),
      failed
    })
  },

  /** Background job: ask for a refund of a checkout that was paid after the buyer was blocked. */
  notifyPaymentAfterBlock: async function ({ userId, offeringId, sessionId }) {
    const offering = await StripeProduct.where({ id: offeringId }).fetch()
    await notifyPaymentAfterBlock({
      user: await User.find(userId, {}, false),
      group: await Group.find(offering.get('group_id')),
      offering,
      sessionId
    })
  },

  /**
   * Queues the email telling the member that a purchase was refunded. Never throws,
   * so a refund that went through is not reported as failed because of the email.
   * Queued rather than sent here, so a send failure doesn't affect the request and the
   * job can be retried.
   * @param {ContentAccess} access - The refunded access record
   * @param {Object} refund
   * @param {Number} refund.amount - Amount refunded, in minor units
   * @param {String} [refund.currency]
   * @param {String} [refund.reason] - Reason given by the steward, if any
   * @returns {Promise<Boolean>} true when the email was queued
   */
  sendRefundProcessedEmail: async function (access, { amount, currency, reason } = {}) {
    /* global Queue */
    try {
      const user = await User.find(access.get('user_id'))
      if (!user || !user.get('email')) return false

      const grantedByGroup = access.relations.grantedByGroup?.id
        ? access.relations.grantedByGroup
        : await Group.find(access.get('granted_by_group_id'))
      const productId = access.get('product_id')
      const product = productId ? await StripeProduct.where({ id: productId }).fetch() : null
      const locale = user.getLocale()
      const refundCurrency = (currency || access.get('currency') || 'usd').toUpperCase()

      await Queue.classMethod('Email', 'sendRefundProcessed', {
        email: user.get('email'),
        locale,
        data: {
          user_name: user.get('name') || user.get('email'),
          offering_name: product?.get('name') || 'Paid access',
          group_name: grantedByGroup?.get('name'),
          group_url: grantedByGroup ? Frontend.Route.group(grantedByGroup) : null,
          refund_amount_formatted: formatCurrencyFromMinorUnits(amount, refundCurrency),
          currency: refundCurrency,
          refund_date: new Date().toLocaleDateString(normalizeLocaleToFull(locale), {
            year: 'numeric',
            month: 'long',
            day: 'numeric'
          }),
          refund_reason: reason || null,
          support_email: process.env.EMAIL_SENDER || 'help@hylo.com'
        }
      })
      return true
    } catch (error) {
      console.error('Failed to queue refund processed email:', error)
      return false
    }
  },

  /**
   * Check if a user has active access to content
   * @param {Object} params
   * @param {String|Number} params.userId - User to check
   * @param {String|Number} params.grantedByGroupId - Group granting the access (required)
   * @param {String|Number} [params.groupId] - Specific group access is for (optional)
   * @param {String|Number} [params.productId] - Optional product
   * @param {String|Number} [params.trackId] - Optional track
   * @param {String|Number} [params.groupRoleId] - Optional group role
   * @returns {Promise<ContentAccess|null>}
   */
  checkAccess: async function ({ userId, grantedByGroupId, groupId, productId, trackId, groupRoleId }) {
    const query = this.where({
      user_id: userId,
      granted_by_group_id: grantedByGroupId,
      status: this.Status.ACTIVE
    })

    if (groupId) query.where({ group_id: groupId })
    if (productId) query.where({ product_id: productId })
    if (trackId) query.where({ track_id: trackId })
    if (groupRoleId) query.where({ group_role_id: groupRoleId })

    const access = await query.fetch()

    // Check if expired
    if (access && access.isExpired()) {
      // Update status to expired
      await access.save({ status: this.Status.EXPIRED })
      return null
    }

    return access
  },

  /**
   * Get all active access records for a user granted by a specific group
   * @param {String|Number} userId
   * @param {String|Number} grantedByGroupId - Group granting the access
   * @returns {Promise<Collection<ContentAccess>>}
   */
  forUser: function (userId, grantedByGroupId) {
    return this.where({
      user_id: userId,
      granted_by_group_id: grantedByGroupId,
      status: this.Status.ACTIVE
    }).fetchAll()
  },

  /**
   * Get all access records for a Stripe session
   * (useful for finding all access grants from a bundle purchase)
   * @param {String} sessionId - Stripe checkout session ID
   * @returns {Promise<Collection<ContentAccess>>}
   */
  forStripeSession: function (sessionId) {
    return this.where({ stripe_session_id: sessionId }).fetchAll()
  },

  /**
   * Extend access expiration date (for subscription renewals)
   * @param {String|Number} accessId - ID of content_access record to extend
   * @param {Date} newExpiresAt - New expiration date
   * @param {Object} [extraMetadata] - Additional metadata to merge
   * @param {Object} options - Options including transacting
   * @returns {Promise<ContentAccess>}
   */
  extendAccess: async function (accessId, newExpiresAt, extraMetadata = {}, { transacting } = {}) {
    const access = await this.where({ id: accessId }).fetch({ transacting })
    if (!access) {
      throw new Error(`Content access record not found: ${accessId}`)
    }

    // Merge new metadata with existing
    const existingMetadata = access.get('metadata') || {}
    const updatedMetadata = {
      ...existingMetadata,
      ...extraMetadata,
      last_renewed_at: new Date().toISOString()
    }

    // Update expiration date and metadata
    // Note: The database trigger will handle updating user_scopes.expires_at
    return access.save({
      expires_at: newExpiresAt,
      status: this.Status.ACTIVE,
      metadata: updatedMetadata
    }, { transacting })
  },

  /**
   * Find content access records by Stripe subscription ID
   * Used for subscription renewals, cancellations, and refunds
   * @param {String} subscriptionId - Stripe subscription ID
   * @param {Object} options - Options including transacting
   * @returns {Promise<Collection<ContentAccess>>}
   */
  findBySubscriptionId: async function (subscriptionId, { transacting } = {}) {
    return this.where({ stripe_subscription_id: subscriptionId }).fetchAll({ transacting })
  },

  /**
   * Check if an access record is subscription-based
   * @param {ContentAccess} accessRecord - The access record to check
   * @returns {Boolean}
   */
  isSubscription: function (accessRecord) {
    return !!accessRecord.get('stripe_subscription_id')
  },

  /**
   * Get all active subscription-based access for a user
   * @param {String|Number} userId
   * @returns {Promise<Collection<ContentAccess>>}
   */
  getActiveSubscriptions: function (userId) {
    return this.query(qb => {
      qb.where({
        user_id: userId,
        status: this.Status.ACTIVE
      })
      qb.whereNotNull('stripe_subscription_id')
    }).fetchAll()
  },

  /**
   * Send renewal reminder emails for subscriptions renewing in 7 days
   * Called by daily cron job
   * @returns {Promise<Number>} Number of reminders sent
   */
  sendRenewalReminders: async function () {
    /* global User, Group, StripeProduct, Frontend */

    let remindersSent = 0
    const now = new Date()
    const sixDaysFromNow = new Date(now.getTime() + 6 * 24 * 60 * 60 * 1000)
    const eightDaysFromNow = new Date(now.getTime() + 8 * 24 * 60 * 60 * 1000)

    // Only query subscriptions where expires_at is in the 6-8 day window
    // We rely on expires_at from our database, no need to check Stripe
    const activeSubscriptions = await this.query(qb => {
      qb.where({
        status: this.Status.ACTIVE
      })
      qb.whereNotNull('stripe_subscription_id')
      qb.whereBetween('expires_at', [sixDaysFromNow.toISOString(), eightDaysFromNow.toISOString()])
    }).fetchAll({
      withRelated: ['user', 'product', 'group', 'grantedByGroup']
    })

    for (const access of activeSubscriptions.models) {
      try {
        const user = access.relations.user
        const product = access.relations.product
        const group = access.relations.grantedByGroup || access.relations.group

        if (!user || !product || !group) {
          continue
        }

        // Get expires_at from database (this is our renewal date)
        const expiresAt = access.get('expires_at')
        if (!expiresAt) {
          continue
        }

        const renewalDate = new Date(expiresAt)

        // Double-check it's within our window (should already be filtered by query, but safety check)
        if (renewalDate < sixDaysFromNow || renewalDate > eightDaysFromNow) {
          continue
        }

        // Check if reminder was already sent for this expiration date
        const metadata = access.get('metadata') || {}
        const lastReminderSentAt = metadata.renewal_reminder_sent_at
        const lastReminderExpiresAt = metadata.renewal_reminder_sent_for_expires_at

        // Skip if reminder already sent for this exact expiration date
        if (lastReminderExpiresAt === expiresAt) {
          continue
        }

        // Skip if reminder was sent in the last 8 days (avoid re-checking too soon)
        if (lastReminderSentAt) {
          const lastSentDate = new Date(lastReminderSentAt)
          const eightDaysAgo = new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000)
          if (lastSentDate > eightDaysAgo) {
            continue
          }
        }

        // Get subscription details for email from database
        const userLocale = user.getLocale()
        const renewalDateFormatted = renewalDate.toLocaleDateString(
          normalizeLocaleToFull(userLocale),
          {
            year: 'numeric',
            month: 'long',
            day: 'numeric'
          }
        )

        // Get renewal amount and period from product
        const priceInCents = product.get('price_in_cents') || 0
        const currency = product.get('currency') || 'usd'
        const renewalAmount = StripeService.formatPrice(priceInCents, currency)

        // Map duration to renewal period
        const duration = product.get('duration')
        let renewalPeriod = null
        if (duration === 'day') {
          renewalPeriod = 'daily'
        } else if (duration === 'month') {
          renewalPeriod = 'monthly'
        } else if (duration === 'season') {
          renewalPeriod = 'quarterly'
        } else if (duration === 'annual') {
          renewalPeriod = 'annual'
        } else if (duration) {
          renewalPeriod = duration
        }

        // Build email data
        const emailData = {
          user_name: user.get('name'),
          offering_name: product.get('name'),
          group_name: group.get('name'),
          group_url: Frontend.Route.group(group),
          renewal_date: renewalDateFormatted,
          renewal_amount: renewalAmount,
          renewal_period: renewalPeriod,
          manage_subscription_url: Frontend.Route.myTransactions(),
          update_payment_url: Frontend.Route.myTransactions(),
          group_avatar_url: group.get('avatar_url')
        }

        // Queue the email
        Queue.classMethod('Email', 'sendSubscriptionRenewalReminder', {
          email: user.get('email'),
          data: emailData,
          version: 'Redesign 2025',
          locale: userLocale
        })

        // Mark reminder as sent in metadata using expires_at
        const updatedMetadata = {
          ...metadata,
          renewal_reminder_sent_for_expires_at: expiresAt,
          renewal_reminder_sent_at: new Date().toISOString()
        }

        await access.save({ metadata: updatedMetadata })

        remindersSent++

        if (process.env.NODE_ENV === 'development') {
          console.log(`Queued renewal reminder email for user ${user.id}, expires at ${expiresAt}`)
        }
      } catch (error) {
        console.error(`Error sending renewal reminder for access ${access.id}:`, error)
        // Continue with next subscription
      }
    }

    return remindersSent
  },

  /**
   * Send expired access notification emails
   * Called by daily cron job
   * @returns {Promise<Number>} Number of notifications sent
   */
  sendExpiredAccessNotifications: async function () {
    /* global Track */

    let notificationsSent = 0
    const now = new Date()
    const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)

    // Find access records that have expired recently (within the last week)
    // This avoids constantly checking old expired records
    // Query for records where expires_at is between one week ago and now
    // (regardless of status - webhooks may have already changed it)
    const expiredAccessRecords = await this.query(qb => {
      qb.where('expires_at', '<=', now.toISOString())
      qb.where('expires_at', '>=', threeDaysAgo.toISOString())
      qb.whereNotNull('expires_at')
    }).fetchAll({
      withRelated: ['user', 'product', 'group', 'grantedByGroup', 'track']
    })

    for (const access of expiredAccessRecords.models) {
      try {
        // Skip if status is revoked (don't send expiration email for revoked access)
        if (access.get('status') === this.Status.REVOKED) {
          continue
        }

        // If status is already expired, we still might need to send the email if we haven't sent it yet
        // If status is still active, we'll update it to expired

        const currentExpiresAt = access.get('expires_at')
        if (!currentExpiresAt) {
          continue
        }

        // Check if expiration email was already sent for this specific expiration date
        // This handles renewals: if expires_at changes, we'll send again for the new expiration
        const metadata = access.get('metadata') || {}
        const lastSentForExpiresAt = metadata.expiration_email_sent_for_expires_at

        // Skip if we already sent for this exact expiration date
        if (lastSentForExpiresAt === currentExpiresAt) {
          continue
        }

        // Double-check the access is actually expired (expires_at <= now)
        const expiresAtDate = new Date(currentExpiresAt)
        if (expiresAtDate > now) {
          continue
        }

        const user = access.relations.user
        const product = access.relations.product
        const group = access.relations.grantedByGroup || access.relations.group
        const track = access.relations.track

        if (!user || !group) {
          continue
        }

        // Update status to expired (if not already) and mark email as sent for this expiration date
        const updateData = {
          metadata: {
            ...metadata,
            expiration_email_sent_for_expires_at: currentExpiresAt,
            expiration_email_sent_at: new Date().toISOString()
          }
        }

        // Only update status if it's still active (webhooks may have already set it to expired)
        if (access.get('status') === this.Status.ACTIVE) {
          updateData.status = this.Status.EXPIRED
        }

        await access.save(updateData)

        const userLocale = user.getLocale()
        const expiresAt = new Date(access.get('expires_at'))
        const expiredAtFormatted = expiresAt.toLocaleDateString(
          normalizeLocaleToFull(userLocale),
          {
            year: 'numeric',
            month: 'long',
            day: 'numeric'
          }
        )

        // Determine access type
        const accessType = track ? 'track' : 'group'

        // Get available offerings for the group
        const availableOfferings = []
        if (product) {
          // Get all published offerings for this group
          const offerings = await StripeProduct.where({
            group_id: group.id,
            publish_status: 'published'
          }).fetchAll()

          for (const offering of offerings.models) {
            const priceInCents = offering.get('price_in_cents') || 0
            const currency = offering.get('currency') || 'usd'
            const priceFormatted = StripeService.formatPrice(priceInCents, currency)

            availableOfferings.push({
              name: offering.get('name'),
              price: priceFormatted
            })
          }
        }

        const emailData = {
          user_name: user.get('name'),
          access_type: accessType,
          group_name: group.get('name'),
          group_url: Frontend.Route.group(group),
          expired_at: expiredAtFormatted,
          renew_url: Frontend.Route.group(group),
          available_offerings: availableOfferings,
          group_avatar_url: group.get('avatar_url')
        }

        // Add track info if applicable
        if (track) {
          emailData.track_name = await track.displayName()
        }

        Queue.classMethod('Email', 'sendAccessExpired', {
          email: user.get('email'),
          data: emailData,
          version: 'Redesign 2025',
          locale: userLocale
        })

        notificationsSent++

        if (process.env.NODE_ENV === 'development') {
          console.log(`Queued Access Expired email to user ${user.id} for access ${access.id}`)
        }
      } catch (error) {
        console.error(`Error sending expired access notification for access ${access.id}:`, error)
        // Continue with next access record
      }
    }

    return notificationsSent
  }
})
