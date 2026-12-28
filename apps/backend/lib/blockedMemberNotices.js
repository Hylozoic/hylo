/* global Frontend, MessagingService, Responsibility */
import { escape } from 'lodash'

// Axolotl messages about a blocked person's payments, for problems a person has to fix by hand.

function hyloAdminIds () {
  return (process.env.HYLO_ADMINS || '').split(',').map(id => Number(id.trim())).filter(id => id > 0)
}

async function messageAdministrators (group, text, { includeHyloAdmins = false } = {}) {
  const administrators = await group.membersWithResponsibilities([Responsibility.constants.RESP_ADMINISTRATION]).fetch()
  const administratorIds = administrators.map(user => user.id)
  if (administratorIds.length > 0) await MessagingService.sendMessageFromAxolotl(administratorIds, text)

  const hyloAdmins = hyloAdminIds()
  if (hyloAdmins.length > 0 && (includeHyloAdmins || administratorIds.length === 0)) {
    await MessagingService.sendMessageFromAxolotl(hyloAdmins, text)
  }
}

/** A blocked person's subscription is still running because Stripe didn't cancel it. */
export async function notifySubscriptionsNotCancelled ({ user, group, failed }) {
  const text = [
    `${escape(user.get('name'))} was blocked from ${escape(group.get('name'))}, but we couldn't confirm that their paid subscription was cancelled. They may still be charged.`,
    ...failed.map(({ subscriptionId, offeringName }) => `Subscription: ${offeringName ? `${escape(offeringName)} ` : ''}(${escape(subscriptionId)})`),
    'Please cancel it in your Stripe dashboard.',
    `Paid content access: ${Frontend.Route.group(group)}/settings/paid-content/content-access`
  ].join('\n')
  return messageAdministrators(group, text)
}

/** A checkout opened before the block was paid after it. The person was not let in. */
export async function notifyPaymentAfterBlock ({ user, group, offering, sessionId }) {
  const text = [
    `${escape(user.get('name'))} paid for ${escape(offering.get('name'))} in ${escape(group.get('name'))} after being blocked. They were not given access.`,
    `Please refund the payment in your Stripe dashboard. Checkout session: ${escape(sessionId)}`
  ].join('\n')
  return messageAdministrators(group, text, { includeHyloAdmins: true })
}
