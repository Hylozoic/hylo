import { curry, merge } from 'lodash'
import { format } from 'util'
import { normalizeLocaleToFull } from '../../lib/localeHelpers'
import { sendNativeEmail, usesNativeEmail } from '../../lib/email/send'
import { senderNameViaHylo } from '../../lib/email/senderNameViaHylo'
import sentry from '../../lib/sentry'

const api = require('sendwithus')(process.env.SENDWITHUS_KEY)
const { isDemoAddress } = require('../../lib/demo/addresses')
const EmailEvents = require('./EmailEvents')

// Sent to the current address when someone asks to change the account email. Data: name, masked_new_email, account_settings_url
// Source: scripts/i18n/i18n-templates/Email_Change_Requested_i18n/ (translations in scripts/i18n/sendwithus-locales/*.po)
const EMAIL_CHANGE_REQUESTED_TEMPLATE = 'tem_gfCWyJRpp6Q996d6ykVgJKCW'

// Task notifications: assigned, status changed, due soon. Data: email_settings_url, group_name, message,
// subject, task_title, task_url. Created in SendWithUs from scripts/i18n/i18n-templates/Task_Notification_i18n/
// (translations in scripts/i18n/sendwithus-locales/*.po).
const TASK_NOTIFICATION_TEMPLATE = 'tem_kbQqxKxXh6pJwCFTMjHfym46'

/**
 * Never send from unit tests or the isolated E2E backend (DISABLE_EMAIL_SENDING=1), whatever key the local
 * .env holds: sendwithus delivers mail sent with a test key to the account owner (#1722).
 * Checked on every send rather than at load time, so module load order can't bypass it.
 */
const emailSendingDisabled = () =>
  process.env.NODE_ENV === 'test' || process.env.DISABLE_EMAIL_SENDING === '1'

const reportSendFailure = (opts, err, extra = {}) => {
  const error = err instanceof Error ? err : new Error(String(err))
  console.error(`Error sending email ${opts.email_id}: ${error.message}`)
  sentry.error(error, null, {
    templateId: opts.email_id,
    versionName: opts.version_name,
    locale: opts.locale,
    statusCode: error.statusCode || error.code,
    ...extra
  })
}

const sendWithSendWithUs = opts =>
  new Promise((resolve, reject) =>
    api.send(opts, (err, resp) => err ? reject(err) : resolve(resp)))
    .then((resp) => {
      return resp || true
    })
    .catch(err => {
      reportSendFailure(opts, err)
      return false
    })

// Renders and sends the email ourselves (see lib/email/send.js for which templates do).
// If rendering fails the email still goes out through SendWithUs, so a template problem
// found during the move does not cost anyone an email. A delivery failure does not fall
// back: SendGrid may already have accepted the message.
const sendNatively = opts =>
  sendNativeEmail(opts)
    .then(() => true)
    .catch(err => {
      reportSendFailure(opts, err, { provider: 'native', stage: err.stage })
      return err.stage === 'render' ? sendWithSendWithUs(opts) : false
    })

// Resolves false on failure rather than rejecting: callers treat `false` as "not sent".
// Failures are reported without the recipient address or email data.
const sendEmail = opts => {
  if (emailSendingDisabled()) {
    if (process.env.NODE_ENV !== 'test') {
      console.log(`Email sending disabled; not sending ${opts.email_id} to ${opts.recipient && opts.recipient.address}`)
    }
    return Promise.resolve(false)
  }
  return usesNativeEmail(opts.email_id) ? sendNatively(opts) : sendWithSendWithUs(opts)
}

// Every sender below goes through this: no mail to an address that hard bounced or reported us as spam
// (users.email_suppressed_at, set from SendGrid's events in EmailEvents). Resolves false like other unsent mail.
const sendIfNotSuppressed = async opts => {
  // Nothing is sent when sending is disabled, so there is nothing to look up
  if (emailSendingDisabled()) return sendEmail(opts)

  let suppression = null
  try {
    suppression = await EmailEvents.findSuppression(opts.recipient && opts.recipient.address)
  } catch (err) {
    // A failed lookup must not stop mail going out
    console.error(`Could not check email suppression for ${opts.email_id}: ${err.message}`)
  }
  if (suppression) {
    console.log(`Not sending ${opts.email_id}: address of user ${suppression.userId} is suppressed (${suppression.reason})`)
    return false
  }
  return sendEmail(opts)
}

// Promise is Bluebird here (config/bootstrap.js), as sendEmail's result always was. An async function's is not.
const sendUnlessSuppressed = opts => Promise.resolve(sendIfNotSuppressed(opts))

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

const simpleEmailSender = baseOptions => (address, templateId, data, extraOptions, locale = 'en-US') => {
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
  return sendUnlessSuppressed(emailOpts)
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

  return sendUnlessSuppressed(emailOpts)
})

const sendEmailWithOptions = emailWithOptionsSender(bulkOptions)
const sendTransactionalEmailWithOptions = emailWithOptionsSender(transactionalOptions)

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
  sendAccessExpired: sendEmailWithOptions('tem_HVKwWYTMDbhWvvd3TGxtMkMG'),
  sendTrackAccessPurchased: sendTransactionalEmailWithOptions('tem_T63TXtFjmyqhyrw8yfp6YwH8'),

  sendMessageDigest: opts =>
    sendEmailWithOptions('tem_y8HpjwxFSxC9jRqwfVpPxY8d', opts),

  sendCommentDigest: opts =>
    sendEmailWithOptions('tem_Kyq6CbvMmbdjcf7KvpJJFpmX', opts),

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
