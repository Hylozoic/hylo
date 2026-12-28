/* global bookshelf */
import { uniq } from 'lodash'
import sentry from '../sentry'
import { EMAIL_UNDELIVERABLE_SETTING } from './undeliverable'
import { UNSUBSCRIBE_KIND, hasSingleSwitch } from './unsubscribeKinds'
import { createUnsubscribeToken, oneClickUrl, unsubscribePageUrl } from './unsubscribeToken'
import { emailTags } from './emailTags'

const findAccount = address =>
  bookshelf.knex('users')
    .whereIn('email', uniq([address, address.toLowerCase()]))
    .orderBy('active', 'desc')
    .first('id', 'active', bookshelf.knex.raw('settings->? as undeliverable', [EMAIL_UNDELIVERABLE_SETTING]))

/**
 * Adds the unsubscribe header, link and tags to the options of a bulk email.
 * Resolves null when the recipient's address is known to be undeliverable: don't send it.
 *
 * @param {object} emailOpts SendWithUs options
 * @param {object} [unsubscribe] What unsubscribing switches off: { kind, groupId, frequency } (see unsubscribeKinds.js)
 */
export async function prepareBulkEmail (emailOpts, unsubscribe = { kind: UNSUBSCRIBE_KIND.OTHER }) {
  const tagged = { ...emailOpts, tags: emailTags(unsubscribe) }
  const address = emailOpts.recipient.address
  if (!address) return tagged

  try {
    const account = await findAccount(address)
    if (account?.undeliverable) return null
    if (!account?.active) return tagged

    const token = createUnsubscribeToken({ userId: account.id, ...unsubscribe })
    const headers = { ...emailOpts.headers, 'List-Unsubscribe': `<${oneClickUrl(token)}>` }
    if (!hasSingleSwitch(unsubscribe)) return { ...tagged, headers }

    return {
      ...tagged,
      headers: { ...headers, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      email_data: { ...emailOpts.email_data, unsubscribe_url: unsubscribePageUrl(token) }
    }
  } catch (err) {
    // Better to send without an unsubscribe link than not at all.
    // Database errors quote the query's values, which include the address, so only the code is reported.
    sentry.error(new Error('Could not add the unsubscribe link to an email'), null, { templateId: emailOpts.email_id, code: err.code })
    return tagged
  }
}
