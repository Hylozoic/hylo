/* global Frontend, Group, Queue, Responsibility, User */
const StripeService = require('../../api/services/StripeService')
const { normalizeLocaleToFull } = require('../localeHelpers')
const { adminNoticeLinks, subscriptionPeriodFor } = require('./adminNotices')
const { STRIPE_LOG_TYPES, claimStripeLog } = require('./stripeLogs')

/**
 * Queues the "new subscriber" email to each Administrator of the selling group, other than
 * the subscriber. Doesn't wait for the queue: a slow or broken Redis must not hold up the caller.
 */
async function queueNewSubscriberNotices ({ userId, groupId, offering }) {
  const subscriber = await User.find(userId)
  const group = await Group.find(groupId)
  if (!subscriber || !group) return

  const admins = await group.membersWithResponsibilities([Responsibility.constants.RESP_ADMINISTRATION]).fetch()
  const subscribedAt = new Date()

  for (const admin of admins.models) {
    if (String(admin.id) === String(subscriber.id)) continue
    const onError = error => console.error(`Error queueing new subscriber email to admin ${admin.id}:`, error)

    try {
      const locale = admin.getLocale()
      Promise.resolve(Queue.classMethod('Email', 'sendNewSubscriberAdminNotification', {
        email: admin.get('email'),
        locale,
        data: {
          ...adminNoticeLinks({ admin, group, subscriber, emailType: 'new_subscriber_admin_email' }),
          admin_name: admin.get('name'),
          user_name: subscriber.get('name'),
          offering_name: offering.get('name'),
          group_name: group.get('name'),
          group_url: Frontend.Route.group(group),
          group_avatar_url: group.get('avatar_url'),
          subscribed_at: subscribedAt.toLocaleDateString(normalizeLocaleToFull(locale), { year: 'numeric', month: 'long', day: 'numeric' }),
          subscription_amount: StripeService.formatPrice(offering.get('price_in_cents') || 0, offering.get('currency') || 'usd'),
          subscription_period: subscriptionPeriodFor(offering.get('duration'))
        }
      })).catch(onError)
    } catch (error) {
      onError(error)
    }
  }
}

/**
 * What follows a paid checkout's grant. Both the checkout.session.completed webhook and the
 * success page's fulfillStripeCheckoutSession call this, sometimes at the same moment, so a
 * stripe_logs row per session decides which one tells the Administrators.
 * Never rejects: the buyer has paid and has access, whatever happens here.
 *
 * @param {object} params
 * @param {object} params.grant - result of grantCheckoutSessionAccess
 * @param {object} params.session - Stripe Checkout Session
 */
async function afterCheckoutGrant ({ grant, session }) {
  try {
    if (!grant.granted || grant.already) return

    const isFirst = await claimStripeLog({
      group_id: grant.groupId,
      content_access_id: grant.accessRecords?.[0]?.id || null,
      log_type: STRIPE_LOG_TYPES.CHECKOUT_GRANTED,
      external_id: session.id,
      amount: session.amount_total ?? null,
      currency: session.currency || null,
      status: session.payment_status || null,
      metadata: { offering_id: String(grant.offering.id), mode: session.mode || null }
    })
    if (!isFirst) return

    // One-time purchases don't notify Administrators
    if (session.mode !== 'subscription' || !grant.stripeSubscriptionId) return

    await queueNewSubscriberNotices(grant)
  } catch (error) {
    console.error(`Error following up the grant for checkout session ${session?.id}:`, error)
  }
}

module.exports = { afterCheckoutGrant }
