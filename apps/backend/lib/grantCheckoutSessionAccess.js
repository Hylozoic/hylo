/**
 * Grants group/space membership and content_access from a completed Stripe Checkout session.
 * Used by the checkout.session.completed webhook and by fulfillStripeCheckoutSession
 * (success-page fallback when the webhook is delayed or missing).
 */

const { parseJsonObject: parseAccessGrants } = require('./stripeOfferingMetadata')

/* global StripeProduct, GroupMembership, ContentAccess, Group, bookshelf, Queue */

/**
 * Group/space ids this offering should join the buyer into.
 * Always includes the selling group, plus access_grants.groupIds (paid spaces).
 *
 * @param {import('bookshelf').Model} offering
 * @returns {Set<number>}
 */
function groupIdsToJoinFromOffering (offering) {
  const accessGrants = parseAccessGrants(offering.get('access_grants'))
  const grantedByGroupIdNum = parseInt(offering.get('group_id'), 10)
  const ids = new Set()
  if (!isNaN(grantedByGroupIdNum) && grantedByGroupIdNum > 0) {
    ids.add(grantedByGroupIdNum)
  }
  for (const groupId of accessGrants.groupIds || []) {
    const groupIdNum = parseInt(groupId, 10)
    if (!isNaN(groupIdNum) && groupIdNum > 0) ids.add(groupIdNum)
  }
  return ids
}

/**
 * Whether the buyer is blocked from the group selling this offering or from any group it opens.
 * Then none of it is granted: a purchase can't be partly let in.
 */
async function isBlockedFromOffering (userId, offering) {
  for (const groupId of groupIdsToJoinFromOffering(offering)) {
    if (await GroupMembership.isBlocked(userId, groupId)) return true
  }
  return false
}

/**
 * Settles a checkout that was opened before a block and paid after it. The buyer gets nothing.
 * The purchase is recorded as revoked, its subscription is cancelled and people are asked to
 * refund it by hand. The webhook and the success page both get here, so only the first one acts.
 *
 * @returns {Promise<boolean>} true when this checkout was refused and there is money to refund
 */
async function refuseBlockedCheckout (session, { userId, offering }) {
  const groupId = offering.get('group_id')
  const stripeSubscriptionId = session.subscription || null

  return bookshelf.transaction(async transacting => {
    await bookshelf.knex.raw('select pg_advisory_xact_lock(hashtext(?))', [`blocked-checkout:${session.id}`]).transacting(transacting)
    const existing = await ContentAccess.where({ stripe_session_id: session.id }).fetch({ transacting })
    const wasPaid = session.amount_total !== 0
    // Without the marker, it was granted before the block and this is a replay
    if (existing) return wasPaid && !!existing.get('metadata')?.refusedBecauseBlocked

    const now = new Date().toISOString()
    await ContentAccess.create({
      user_id: userId,
      granted_by_group_id: groupId,
      product_id: offering.id,
      access_type: ContentAccess.Type.STRIPE_PURCHASE,
      status: ContentAccess.Status.REVOKED,
      stripe_session_id: session.id,
      stripe_subscription_id: stripeSubscriptionId,
      stripe_customer_id: session.customer || null,
      metadata: {
        paymentAmount: session.amount_total,
        currency: session.currency,
        purchasedAt: now,
        revokedAt: now,
        revokeReason: ContentAccess.BLOCKED_REASON,
        refusedBecauseBlocked: true
      }
    }, { transacting })

    // Queued before the commit, so if the queue is down nothing is recorded and Stripe's retry starts over
    if (stripeSubscriptionId) {
      await Queue.classMethod('ContentAccess', 'cancelSubscriptionsAfterBlock', { userId, groupId, subscriptionId: stripeSubscriptionId })
    }
    if (wasPaid) {
      await Queue.classMethod('ContentAccess', 'notifyPaymentAfterBlock', { userId, offeringId: offering.id, sessionId: session.id })
    }
    return wasPaid
  })
}

/**
 * @param {object} session - Stripe Checkout Session
 * @returns {Promise<{
 *   granted: boolean,
 *   already?: boolean,
 *   reason?: string,
 *   refundNeeded?: boolean, - with reason 'blocked': this checkout was paid after the block
 *   userId?: string,
 *   groupId?: string,
 *   offering?: import('bookshelf').Model,
 *   accessRecords?: object[],
 *   stripeSubscriptionId?: string|null
 * }>}
 */
async function grantCheckoutSessionAccess (session) {
  const userId = session.metadata?.userId
  const groupId = session.metadata?.groupId
  const offeringId = session.metadata?.offeringId

  if (!userId || !groupId || !offeringId) {
    return { granted: false, reason: 'missing_metadata' }
  }

  const offering = await StripeProduct.where({ id: offeringId }).fetch()
  if (!offering) {
    return { granted: false, reason: 'offering_not_found' }
  }

  const offeringGroupId = offering.get('group_id')
  if (parseInt(offeringGroupId, 10) !== parseInt(groupId, 10)) {
    return { granted: false, reason: 'group_mismatch' }
  }

  const userIdNum = parseInt(userId, 10)
  const stripeSubscriptionId = session.subscription || null

  if (await isBlockedFromOffering(userIdNum, offering)) {
    const refundNeeded = await refuseBlockedCheckout(session, { userId: userIdNum, offering })
    return { granted: false, reason: 'blocked', refundNeeded }
  }

  for (const accessGroupId of groupIdsToJoinFromOffering(offering)) {
    try {
      const membership = await GroupMembership.ensureMembership(userIdNum, accessGroupId)
      if (membership) {
        await membership.acceptAgreements()
      }
      // Spaces are not in GlobalNav; only pin the selling parent group
      const accessGroup = await Group.find(accessGroupId)
      if (accessGroup && accessGroup.get('type') !== 'space') {
        await GroupMembership.pinGroupToNav(userIdNum, accessGroupId)
      }
    } catch (error) {
      console.error(`Error ensuring membership for user ${userIdNum} in group ${accessGroupId}:`, error)
    }
  }

  const existing = await ContentAccess.forStripeSession(session.id)
  if (existing?.models?.length > 0) {
    return {
      granted: true,
      already: true,
      userId,
      groupId,
      offering,
      accessRecords: existing.models,
      stripeSubscriptionId
    }
  }

  const accessRecords = await offering.generateContentAccessRecords({
    userId: userIdNum,
    sessionId: session.id,
    stripeSubscriptionId,
    stripeCustomerId: session.customer || null,
    metadata: {
      paymentAmount: session.amount_total,
      currency: session.currency,
      purchasedAt: new Date().toISOString()
    }
  })

  return {
    granted: true,
    userId,
    groupId,
    offering,
    accessRecords,
    stripeSubscriptionId
  }
}

module.exports = {
  grantCheckoutSessionAccess,
  groupIdsToJoinFromOffering,
  isBlockedFromOffering
}
