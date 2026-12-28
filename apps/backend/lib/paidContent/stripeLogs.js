/* global bookshelf */

// Values of stripe_logs.log_type. (log_type, external_id) is unique.
const STRIPE_LOG_TYPES = {
  REFUND: 'refund',
  DISPUTE: 'dispute',
  ALERT: 'alert',
  CHECKOUT_GRANTED: 'checkout_granted', // external_id: checkout session id
  CHECKOUT_EXPIRED: 'checkout_expired', // external_id: checkout session id
  SUBSCRIPTION_CANCELLED: 'subscription_cancelled' // external_id: subscription id
}

/**
 * Inserts a stripe_logs row and says whether this caller was the first to do so, so that
 * work which must happen once per external_id is done by one caller only.
 * Resolves true if the row can't be written: doing the work twice beats never doing it.
 *
 * @param {object} row - stripe_logs row with log_type and external_id
 * @returns {Promise<boolean>}
 */
async function claimStripeLog (row) {
  try {
    const inserted = await bookshelf.knex('stripe_logs')
      .insert(row)
      .onConflict(['log_type', 'external_id'])
      .ignore()
      .returning('id')
    return inserted.length > 0
  } catch (error) {
    console.error(`Error recording ${row.log_type} for ${row.external_id}:`, error)
    return true
  }
}

module.exports = { STRIPE_LOG_TYPES, claimStripeLog }
