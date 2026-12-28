/* global Frontend */

// Shared by the emails that tell a selling group's Administrators about a subscription.

const SUBSCRIPTION_PERIODS = { day: 'daily', month: 'monthly', season: 'quarterly', annual: 'annual' }

const subscriptionPeriodFor = duration => SUBSCRIPTION_PERIODS[duration] || duration || null

/**
 * Links that are the same in each of these emails.
 *
 * @param {object} params
 * @param {object} params.admin - the User who gets the email
 * @param {object} params.group - the selling Group
 * @param {object} params.subscriber - the User who subscribed or cancelled
 * @param {string} params.emailType - `ctt` click tracking value
 */
function adminNoticeLinks ({ admin, group, subscriber, emailType }) {
  const clickthroughParams = '?' + new URLSearchParams({
    ctt: emailType,
    cti: admin.id,
    ctcn: group.get('name')
  }).toString()

  return {
    user_profile_url: Frontend.Route.profile(subscriber),
    contact_user_url: Frontend.Route.newMessage(subscriber),
    view_content_access_url: `${Frontend.Route.group(group)}/settings/paid-content/content-access`,
    email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, admin)
  }
}

module.exports = { adminNoticeLinks, subscriptionPeriodFor }
