import { curry, merge } from 'lodash'
import { format } from 'util'
import { normalizeLocaleToFull } from '../../lib/localeHelpers'
import { ESSENTIAL_TAGS } from '../../lib/email/emailTags'
import { prepareBulkEmail } from '../../lib/email/prepareBulkEmail'
import { senderNameViaHylo } from '../../lib/email/senderNameViaHylo'
import { UNSUBSCRIBE_KIND } from '../../lib/email/unsubscribeKinds'
import sentry from '../../lib/sentry'

const api = require('sendwithus')(process.env.SENDWITHUS_KEY)
const { isDemoAddress } = require('../../lib/demo/addresses')

// Sent to the current address when someone asks to change the account email. Data: name, masked_new_email, account_settings_url
// Source: scripts/i18n/i18n-templates/Email_Change_Requested_i18n/ (translations in scripts/i18n/sendwithus-locales/*.po)
const EMAIL_CHANGE_REQUESTED_TEMPLATE = 'tem_gfCWyJRpp6Q996d6ykVgJKCW'

// Task notifications: assigned, status changed, due soon. Data: email_settings_url, group_name, message,
// subject, task_title, task_url. Created in SendWithUs from scripts/i18n/i18n-templates/Task_Notification_i18n/
// (translations in scripts/i18n/sendwithus-locales/*.po).
const TASK_NOTIFICATION_TEMPLATE = 'tem_kbQqxKxXh6pJwCFTMjHfym46'

// Tells a group's Administrators about a new subscriber. Data: admin_name, contact_user_url, email_settings_url,
// group_avatar_url, group_name, group_url, offering_name, subscribed_at, subscription_amount, subscription_period,
// user_name, user_profile_url, view_content_access_url.
// Source: scripts/i18n/i18n-templates/New_Subscriber_Admin_i18n/ (translations in scripts/i18n/sendwithus-locales/*.po).
// TODO: this template does not exist in SendWithUs yet. Create it by following "Adding a New Email Template" in
// docs/SENDWITHUS_I18N_WORKFLOW.md, then set its ID here. Until then sendNewSubscriberAdminNotification sends nothing.
const NEW_SUBSCRIBER_ADMIN_TEMPLATE_ID = null

/**
 * Never send from unit tests or the isolated E2E backend (DISABLE_EMAIL_SENDING=1), whatever key the local
 * .env holds: sendwithus delivers mail sent with a test key to the account owner (#1722).
 * Checked on every send rather than at load time, so module load order can't bypass it.
 */
const emailSendingDisabled = () =>
  process.env.NODE_ENV === 'test' || process.env.DISABLE_EMAIL_SENDING === '1'

// Resolves false on failure rather than rejecting: callers treat `false` as "not sent".
// Failures are reported without the recipient address or email data.
const sendEmail = opts => {
  if (emailSendingDisabled()) {
    if (process.env.NODE_ENV !== 'test') {
      console.log(`Email sending disabled; not sending ${opts.email_id} to ${opts.recipient && opts.recipient.address}`)
    }
    return Promise.resolve(false)
  }
  return new Promise((resolve, reject) =>
    api.send(opts, (err, resp) => err ? reject(err) : resolve(resp)))
    .then((resp) => {
      return resp || true
    })
    .catch(err => {
      const error = err instanceof Error ? err : new Error(String(err))
      console.error(`Error sending email ${opts.email_id}: ${error.message}`)
      sentry.error(error, null, {
        templateId: opts.email_id,
        versionName: opts.version_name,
        locale: opts.locale,
        statusCode: error.statusCode
      })
      return false
    })
}

const sender = {
  address: process.env.EMAIL_SENDER,
  name: 'The Team at Hylo'
}

const bulkOptions = {
  sender,
  locale: 'en-US',
  headers: {
    Precedence: 'bulk',
    'X-Auto-Response-Suppress': 'All'
  }
}

// Account emails and receipts must not say `Precedence: bulk`. Built separately
// because merging over bulkOptions cannot remove that header.
const transactionalOptions = {
  sender,
  locale: 'en-US',
  headers: {
    'X-Auto-Response-Suppress': 'All'
  }
}

// Resolved instead of `false` when the address is undeliverable, so that callers don't retry
const SKIPPED = 'skipped'

const deliver = async (baseOptions, emailOpts, unsubscribe) => {
  if (baseOptions === transactionalOptions) return sendEmail({ ...emailOpts, tags: ESSENTIAL_TAGS })
  if (emailSendingDisabled()) return sendEmail(emailOpts)
  const prepared = await prepareBulkEmail(emailOpts, unsubscribe)
  return prepared ? sendEmail(prepared) : SKIPPED
}

// `unsubscribe` in extraOptions or opts says what a one-click unsubscribe from the email switches off
// (see lib/email/unsubscribeKinds.js). Without it the email links to the notification settings.
const simpleEmailSender = baseOptions => (address, templateId, data, { unsubscribe, ...extraOptions } = {}, locale = 'en-US') => {
  if (isDemoAddress(address)) return Promise.resolve(false)
  const emailOpts = merge({}, baseOptions, {
    email_id: templateId,
    recipient: { address },
    email_data: data,
    locale: normalizeLocaleToFull(locale)
  }, extraOptions)
  if (emailOpts.version) {
    emailOpts.version_name = emailOpts.version
    delete emailOpts.version
  }
  return deliver(baseOptions, emailOpts, unsubscribe)
}

const sendSimpleEmail = simpleEmailSender(bulkOptions)
const sendTransactionalSimpleEmail = simpleEmailSender(transactionalOptions)

const emailWithOptionsSender = baseOptions => curry((templateId, opts) => {
  if (isDemoAddress(opts && opts.email)) return Promise.resolve(false)
  const emailOpts = merge({}, baseOptions, {
    email_id: templateId,
    recipient: { address: opts.email },
    email_data: opts.data,
    locale: normalizeLocaleToFull(opts.locale),
    sender: opts.sender, // expects {name, reply_to}
    files: opts.files
  })

  // Only include version_name if provided (SendWithUs will use most recent published version if not specified)
  if (opts.version) {
    emailOpts.version_name = opts.version
  }

  return deliver(baseOptions, emailOpts, opts.unsubscribe)
})

const sendEmailWithOptions = emailWithOptionsSender(bulkOptions)
const sendTransactionalEmailWithOptions = emailWithOptionsSender(transactionalOptions)

// First-week emails (api/models/user/firstWeekEmails.js). Not created in SendWithUs yet: while an id is null
// that email is not sent and nobody is marked as having had it. To switch one on, create the template from the
// folder in scripts/i18n/i18n-templates/ (see docs/SENDWITHUS_I18N_WORKFLOW.md) and put its id here.
// Data for both: subject, first_name, email_settings_url
const FIND_GROUP_TEMPLATE = null // Lifecycle_Find_A_Group_i18n. Also: explore_url
const INTRODUCE_YOURSELF_TEMPLATE = null // Lifecycle_Introduce_Yourself_i18n. Also: group_name, introduce_url
const sendIfTemplateExists = templateId => opts =>
  templateId ? sendEmailWithOptions(templateId, opts) : Promise.resolve(false)

module.exports = {
  sendSimpleEmail,

  sendRawEmail: ({ email, data, extraOptions }) =>
    sendSimpleEmail(email, 'tem_jFYJ3bxMyfbbtbwgDGS4JGfK', data, extraOptions),

  sendPasswordReset: opts =>
    sendTransactionalSimpleEmail(opts.email, 'tem_phRPHm3y6RHvRFww6Vc3VBVB', opts.templateData, {}, normalizeLocaleToFull(opts.locale)),

  sendEmailVerification: opts =>
    sendTransactionalSimpleEmail(opts.email, 'tem_h99yGHv9MXTpMrPSDVTjQFyB', opts.templateData, {}, normalizeLocaleToFull(opts.locale)),

  sendEmailChangeRequested: opts =>
    sendTransactionalSimpleEmail(opts.email, EMAIL_CHANGE_REQUESTED_TEMPLATE, opts.templateData, {}, normalizeLocaleToFull(opts.locale)),

  sendFinishRegistration: opts =>
    sendTransactionalSimpleEmail(opts.email, 'tem_fqGSrDrSK6WpjTBFXSfY79k4', opts.templateData, {}, normalizeLocaleToFull(opts.locale)),

  sendModerationAction: ({ email, templateData, locale }) =>
    sendSimpleEmail(email, 'tem_BXYk4Hxt74R9jH3pkdGfqbJM', templateData, {}, normalizeLocaleToFull(locale)),

  sendTaskNotification: sendEmailWithOptions(TASK_NOTIFICATION_TEMPLATE),

  sendInvitation: (email, data) =>
    sendEmailWithOptions('tem_GTwXKBfkTpTHRfHpmJWbYr9d', {
      email,
      data,
      locale: normalizeLocaleToFull(data.locale) || 'en-US',
      sender: {
        name: senderNameViaHylo(data.inviter_name, data.locale),
        reply_to: data.inviter_email
      }
    }),

  // TODO: not used, remove this
  sendTagInvitation: (email, data) =>
    sendEmailWithOptions('tem_dwY7bkbHhxrb4vdc8mhjTBgQ', {
      email,
      data,
      locale: normalizeLocaleToFull(data.locale) || 'en-US',
      sender: {
        name: senderNameViaHylo(data.inviter_name, data.locale),
        reply_to: data.inviter_email
      }
    }),

  sendPostNotification: sendEmailWithOptions('tem_cPYpXw7d9pCdm6M8QmtPvPGG'),
  sendPostMentionNotification: sendEmailWithOptions('tem_77d99tkvmTBJt7rD83DD4XRP'),
  sendJoinRequestNotification: sendEmailWithOptions('tem_Dkvtfv9HGgYgjqD4KCXPPdy6'),
  sendApprovedJoinRequestNotification: sendEmailWithOptions('tem_JjPbSJqj4wbJqSydqw49VrfT'),
  sendMemberJoinedGroupNotification: sendEmailWithOptions('tem_rvbqYrfMK8VQkqCPJXBRd6KR'),
  sendDonationToEmail: sendEmailWithOptions('tem_MyJccrgp83dCcb9jtP6pRfG3'),
  sendDonationFromEmail: sendEmailWithOptions('tem_vc664DPVTSTY6JSmpcjt8xTb'),
  sendEventInvitationEmail: sendEmailWithOptions('tem_8pt9FjFkxRGQ7XYhRRW3BBrK'),
  sendEventRsvpEmail: sendEmailWithOptions('tem_93YXdBV6bg4WmD8w3krpGP7H'),
  sendEventRsvpUpdateEmail: sendEmailWithOptions('tem_77XY6QJTVYKKFhDtkVgW3W93'),
  sendEventRsvpCancelEmail: sendEmailWithOptions('tem_YCTQy4pJywkRDw6pfhShDg9H'),
  sendGroupChildGroupInviteNotification: sendEmailWithOptions('tem_7tcVCp6WrxFSRRt9qxfmMm9K'),
  sendGroupChildGroupInviteAcceptedNotification: sendEmailWithOptions('tem_VYrh6YFTB3X6yq66Rm6qMtgD'),
  sendGroupParentGroupJoinRequestNotification: sendEmailWithOptions('tem_PVd9yJtHHBVK4jhm3fpdVBMV'),
  sendGroupParentGroupJoinRequestAcceptedNotification: sendEmailWithOptions('tem_mm6hdXBxRc9dckCp6C386rGG'),
  sendGroupPeerGroupInviteNotification: sendEmailWithOptions('tem_8SjfcXpkCgdCVxrBXd9KD8YY'),
  sendGroupPeerGroupInviteAcceptedNotification: sendEmailWithOptions('tem_W7Vm9KqfKHBvTDJvJYDkHHK4'),
  sendExportMembersList: sendEmailWithOptions('tem_qRkBwBC4MVwqww87gDgRdHSG'),
  sendExportUserAccount: sendEmailWithOptions('tem_qRkBwBC4MVwqww87gDgRdHSG'),
  sendTrackCompletedEmail: sendEmailWithOptions('tem_G69qyjJ6xVHxMJMqcwp98dfF'),
  sendTrackEnrollmentEmail: sendEmailWithOptions('tem_tFrcKvJvTRVYMbDYSrTHwVfV'),
  sendWelcomeEmail: sendEmailWithOptions('tem_jkdjbcSVK9cmGvwXbtX9PQbJ'),
  // Callers check this before marking anyone as emailed
  firstWeekTemplatesReady: () => ({ findGroup: !!FIND_GROUP_TEMPLATE, introduce: !!INTRODUCE_YOURSELF_TEMPLATE }),
  sendFindGroupEmail: sendIfTemplateExists(FIND_GROUP_TEMPLATE),
  sendIntroduceYourselfEmail: sendIfTemplateExists(INTRODUCE_YOURSELF_TEMPLATE),
  sendGroupCreatedEmail: sendEmailWithOptions('tem_7dHq84ct6mJS847pTVJK6b4P'),
  sendFundingRoundNewSubmissionEmail: sendEmailWithOptions('tem_dMt4Dwm493JvYdXGWBpTxxR7'),
  sendFundingRoundPhaseTransitionEmail: sendEmailWithOptions('tem_RpRYTwYhTpRmy3Y6tcrCGMwB'),
  sendFundingRoundReminderEmail: sendEmailWithOptions('tem_RpRYTwYhTpRmy3Y6tcrCGMwB'),

  /**
   * Sends a plain-text alert to the Hylo stewards email (NEW_GROUP_EMAIL) about a Stripe
   * dispute or refund threshold being exceeded for a connected group.
   *
   * Uses the generic raw-email template so we control the full subject + body.
   *
   * @param {object} opts
   * @param {string} opts.groupName
   * @param {string} opts.groupSlug
   * @param {string} opts.groupUrl
   * @param {string} opts.stripeAccountId - External Stripe account ID (acct_...)
   * @param {string} opts.stripeDashboardUrl
   * @param {string} opts.alertType - One of: dispute_rate_warning, dispute_rate_critical, dispute_spike
   * @param {string} opts.thresholdTriggered - Human-readable threshold label
   * @param {number} opts.disputeCount90d
   * @param {number} opts.disputeCount7d
   * @param {number} opts.refundCount90d
   * @param {number} opts.totalCharges90d
   * @param {number|null} opts.disputeRate90d - Rate as decimal e.g. 0.0082 for 0.82%
   */
  sendStripeAlertEmail: function (opts) {
    const recipient = process.env.NEW_GROUP_EMAIL
    if (!recipient) return Promise.resolve(false)

    const rateDisplay = opts.disputeRate90d != null
      ? `${(opts.disputeRate90d * 100).toFixed(2)}%`
      : 'N/A'

    const subject = `[Hylo Alert] Stripe ${opts.thresholdTriggered} — Group: ${opts.groupName}`

    const body = `A Stripe alert threshold has been triggered for a group on Hylo. Details below.

WHY THIS MATTERS
----------------
Stripe monitors dispute rates for connected accounts and can suspend or terminate accounts that
exceed their thresholds (warning at 0.75%, critical at 1.0%). A sudden spike in disputes or
refunds may also indicate that a group is misusing the platform — for example by selling
access to content that doesn't match expectations, misleading members, or operating in a way
that's generating buyer complaints.

THRESHOLD TRIGGERED
-------------------
${opts.thresholdTriggered}

GROUP DETAILS
-------------
Name:              ${opts.groupName}
Slug:              ${opts.groupSlug}
URL:               ${opts.groupUrl}
Stripe Account ID: ${opts.stripeAccountId}
Stripe Dashboard:  ${opts.stripeDashboardUrl}

STATS (last 90 days unless noted)
----------------------------------
Total charges:      ${opts.totalCharges90d ?? 'N/A'}
Disputes (90d):     ${opts.disputeCount90d ?? 'N/A'}
Dispute rate (90d): ${rateDisplay}
Disputes (7d):      ${opts.disputeCount7d ?? 'N/A'}
Refunds (90d):      ${opts.refundCount90d ?? 'N/A'}

RECOMMENDED NEXT STEPS
-----------------------
1. Review the group's Stripe dashboard (link above) for dispute details and evidence requirements.
2. Check the group's offerings and recent activity on Hylo for any policy violations.
3. If disputes appear fraudulent or the rate is very high, pause the group's sales in
   Hylo Management > Paid Content > Disputes & Refunds until you've spoken with stewards.
4. Reach out to the group stewards directly to understand what's happening.

This alert will not repeat for this group for 24 hours.`

    return sendSimpleEmail(recipient, 'tem_jFYJ3bxMyfbbtbwgDGS4JGfK', { subject, body }, {
      sender: {
        name: 'Hylo Platform Alerts',
        address: 'dev+bot@hylo.com'
      }
    })
  },

  /**
   * Notifies platform payments staff when a group creates a new Stripe Connect account.
   * Requires PAYMENTS_NOTIFICATION_EMAIL; no email is sent if unset.
   *
   * @param {object} opts
   * @param {string} opts.groupName
   * @param {string} opts.groupSlug
   * @param {string} opts.groupUrl - Absolute URL to the group on Hylo
   * @param {string} opts.groupId - Group database id
   * @param {string} opts.stripeAccountExternalId - Stripe acct_... id
   * @param {string} opts.actorName - Name of the admin who created the connection
   * @param {string} opts.actorEmail
   * @param {string} opts.actorProfileUrl - Absolute URL to the member profile
   */
  sendNewStripeConnectedAccountAdminNotification: function (opts) {
    const recipient = process.env.PAYMENTS_NOTIFICATION_EMAIL
    if (!recipient) return Promise.resolve(false)

    const subject = `New Stripe Account: ${opts.groupName}`

    const body = `A group created a new Stripe Connect account on Hylo.

GROUP
-----
Name:                        ${opts.groupName}
Slug:                        ${opts.groupSlug}
Hylo group ID:               ${opts.groupId}
Group URL:                   ${opts.groupUrl}
Stripe connected account ID: ${opts.stripeAccountExternalId}

INITIATED BY
------------
Name:    ${opts.actorName}
Email:   ${opts.actorEmail}
Profile: ${opts.actorProfileUrl}
`

    return sendSimpleEmail(recipient, 'tem_jFYJ3bxMyfbbtbwgDGS4JGfK', { subject, body }, {
      sender: {
        name: 'Hylo Platform Alerts',
        address: 'dev+bot@hylo.com'
      }
    })
  },

  // Paid content email templates
  sendPurchaseConfirmation: sendTransactionalEmailWithOptions('tem_9gQQRW8XgygjQpGGxQKYGdMS'),
  sendAccessGranted: sendEmailWithOptions('tem_jfBqFPmhPP9jjfgSPB87YpDV'),
  sendSubscriptionRenewalReminder: sendEmailWithOptions('tem_DrD9kmkKTkTCxTM7PhpW4jKf'),
  sendSubscriptionRenewed: sendTransactionalEmailWithOptions('tem_gvBCMVVxrCbt8S9cK98kYP9Q'),
  sendPaymentFailed: sendEmailWithOptions('tem_YCXQrSjjqj8VqJWjhqHw66mF'),
  sendRefundProcessed: sendTransactionalEmailWithOptions('tem_qKY6tQFyBcyBXry9wm8yvbxJ'),
  sendSubscriptionCancelled: sendEmailWithOptions('tem_XfXjrYGdvDrPK4Sjprq7FtbS'),
  sendSubscriptionCancelledAdminNotification: sendEmailWithOptions('tem_9ySxcvxKGKBXFQHJm4vS8cDC'),
  sendNewSubscriberAdminNotification: opts => NEW_SUBSCRIBER_ADMIN_TEMPLATE_ID
    ? sendEmailWithOptions(NEW_SUBSCRIBER_ADMIN_TEMPLATE_ID, opts)
    : Promise.resolve(false),
  sendAccessExpired: sendEmailWithOptions('tem_HVKwWYTMDbhWvvd3TGxtMkMG'),
  sendTrackAccessPurchased: sendTransactionalEmailWithOptions('tem_T63TXtFjmyqhyrw8yfp6YwH8'),

  sendMessageDigest: opts =>
    sendEmailWithOptions('tem_y8HpjwxFSxC9jRqwfVpPxY8d', { ...opts, unsubscribe: { kind: UNSUBSCRIBE_KIND.MESSAGE_DIGEST } }),

  sendCommentDigest: opts =>
    sendEmailWithOptions('tem_Kyq6CbvMmbdjcf7KvpJJFpmX', { ...opts, unsubscribe: { kind: UNSUBSCRIBE_KIND.COMMENT_DIGEST } }),

  sendChatDigest: opts =>
    sendEmailWithOptions('tem_XjjSPdy6ykMpwq4JGpchmFk6', opts),

  postReplyAddress: function (postId, userId) {
    const plaintext = format('%s%s|%s', process.env.INBOUND_EMAIL_SALT, postId, userId)
    return format('reply-%s@%s', PlayCrypto.encrypt(plaintext), process.env.INBOUND_EMAIL_DOMAIN)
  },

  decodePostReplyAddress: function (address) {
    const salt = new RegExp(format('^%s', process.env.INBOUND_EMAIL_SALT))
    const match = address.match(/reply-(.*?)@/)
    const plaintext = PlayCrypto.decrypt(match[1]).replace(salt, '')
    const ids = plaintext.split('|')
    return { postId: ids[0], userId: ids[1] }
  },

  postCreationAddress: function (groupId, userId, type) {
    const plaintext = format('%s%s|%s|', process.env.INBOUND_EMAIL_SALT, groupId, userId, type)
    return format('create-%s@%s', PlayCrypto.encrypt(plaintext), process.env.INBOUND_EMAIL_DOMAIN)
  },

  decodePostCreationAddress: function (address) {
    const salt = new RegExp(format('^%s', process.env.INBOUND_EMAIL_SALT))
    const match = address.match(/create-(.*?)@/)
    const plaintext = PlayCrypto.decrypt(match[1]).replace(salt, '')
    const decodedData = plaintext.split('|')

    return { groupId: decodedData[0], userId: decodedData[1], type: decodedData[2] }
  },

  formToken: function (groupId, userId) {
    const plaintext = format('%s%s|%s|', process.env.INBOUND_EMAIL_SALT, groupId, userId)
    return PlayCrypto.encrypt(plaintext)
  },

  decodeFormToken: function (token) {
    const salt = new RegExp(format('^%s', process.env.INBOUND_EMAIL_SALT))
    const plaintext = PlayCrypto.decrypt(token).replace(salt, '')
    const decodedData = plaintext.split('|')

    return { groupId: decodedData[0], userId: decodedData[1] }
  }

}
