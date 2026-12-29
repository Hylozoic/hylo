/* global bookshelf */
import { chunk, uniq } from 'lodash'
import { isValidSendgridSignature } from '../../lib/sendgridSignature'

// Stored on users.email_suppressed_reason
const SUPPRESSED_BOUNCE = 'bounce'
const SUPPRESSED_SPAM_REPORT = 'spamreport'

const INSERT_CHUNK_SIZE = 500

const isNonEmptyString = value => typeof value === 'string' && value.trim() !== ''
// Postgres refuses NUL characters in text, and one refused value would fail the whole batch
const text = value => isNonEmptyString(value) ? value.replace(/\0/g, '') : null
const truncate = (value, length) => isNonEmptyString(value) ? text(value).slice(0, length) : null

/**
 * Which email this was: the `hylo_template` custom argument when the send set one, else its first category.
 * SendGrid puts custom arguments at the top level of the event, and `category` is a string or an array.
 */
const templateFor = event => {
  if (isNonEmptyString(event.hylo_template)) return event.hylo_template
  const category = Array.isArray(event.category) ? event.category[0] : event.category
  return isNonEmptyString(category) ? category : null
}

/**
 * Turns one SendGrid event into an email_events row, or null when it lacks what we need to store it.
 */
const toRow = event => {
  if (!event || typeof event !== 'object') return null
  const { email, event: type, sg_event_id: eventId, timestamp } = event
  const seconds = Number(timestamp)
  if (!isNonEmptyString(email) || !isNonEmptyString(type) || !isNonEmptyString(eventId)) return null
  // Unix seconds. Anything past the year 5000 is not a time Postgres or we can use.
  if (!timestamp || !Number.isFinite(seconds) || seconds <= 0 || seconds >= 1e11) return null
  const occurredAt = new Date(seconds * 1000)
  if (isNaN(occurredAt.getTime())) return null
  if (email.length > 255 || type.length > 32 || eventId.length > 255) return null
  if ([email, type, eventId].some(value => value.includes('\0'))) return null

  return {
    // SendGrid's `type` on a bounce event: 'bounce' (hard bounce) or 'blocked'
    bounce_type: type === 'bounce' ? truncate(event.type, 32) : null,
    email: email.trim().toLowerCase(),
    event: type,
    occurred_at: occurredAt,
    reason: text(event.reason),
    sg_event_id: eventId,
    sg_message_id: truncate(event.sg_message_id, 255),
    template: truncate(templateFor(event), 255),
    url: text(event.url)
  }
}

/**
 * Why this event means we must stop emailing the address, or null when it doesn't.
 * Only hard bounces count: SendGrid reports those as event `bounce` with type `bounce`. Type `blocked`
 * (the receiving server refused this message) and `deferred` events are temporary.
 */
const suppressionReasonFor = row => {
  if (row.event === 'spamreport') return SUPPRESSED_SPAM_REPORT
  if (row.event === 'bounce' && row.bounce_type === 'bounce') return SUPPRESSED_BOUNCE
  return null
}

module.exports = {
  SUPPRESSED_BOUNCE,
  SUPPRESSED_SPAM_REPORT,

  /**
   * Checks a request against SendGrid's Signed Event Webhook key.
   * Returns 'valid', 'invalid', or 'not-configured' when SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY is not set.
   * Unsigned events are never accepted: anyone could post bounces for other people's addresses.
   */
  signatureStatus: function (headers, rawBody) {
    const publicKey = process.env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY
    if (!publicKey) return 'not-configured'
    return isValidSendgridSignature(publicKey, headers, rawBody) ? 'valid' : 'invalid'
  },

  /**
   * Stores a batch of SendGrid events and suppresses the users whose address hard bounced or reported spam.
   * Safe to run again with the same events: SendGrid retries, and can deliver an event more than once.
   * Events that can't be stored are skipped rather than failing the batch.
   */
  ingest: async function (events) {
    const rows = []
    let skipped = 0
    for (const event of events) {
      const row = toRow(event)
      if (row) rows.push(row)
      else skipped += 1
    }

    const userIdsByEmail = {}
    for (const emails of chunk(uniq(rows.map(row => row.email)), INSERT_CHUNK_SIZE)) {
      const users = await bookshelf.knex('users')
        .select('id', bookshelf.knex.raw('lower(email) as email'))
        .whereIn(bookshelf.knex.raw('lower(email)'), emails)
      users.forEach(user => { userIdsByEmail[user.email] = user.id })
    }
    rows.forEach(row => { row.user_id = userIdsByEmail[row.email] || null })

    let stored = 0
    for (const batch of chunk(rows, INSERT_CHUNK_SIZE)) {
      const inserted = await bookshelf.knex('email_events').insert(batch)
        .onConflict('sg_event_id').ignore().returning('id')
      stored += inserted.length
    }

    // Applied for every event in the request, stored just now or not, so a retry after a failure
    // part way through still suppresses. The earliest event for a user wins.
    const suppressions = {}
    for (const row of rows) {
      const reason = suppressionReasonFor(row)
      if (!reason || !row.user_id) continue
      const existing = suppressions[row.user_id]
      if (!existing || row.occurred_at < existing.at) suppressions[row.user_id] = { at: row.occurred_at, reason }
    }

    let suppressed = 0
    for (const [userId, { at, reason }] of Object.entries(suppressions)) {
      suppressed += await bookshelf.knex('users')
        .where('id', userId)
        .whereNull('email_suppressed_at')
        .update({ email_suppressed_at: at, email_suppressed_reason: reason })
    }

    return { received: events.length, skipped, stored, suppressed }
  },

  /**
   * The suppression on an address, or null when we may email it.
   * Returns { userId, reason } so callers can log it without the address.
   */
  findSuppression: async function (address) {
    if (!isNonEmptyString(address)) return null
    const user = await bookshelf.knex('users')
      .whereRaw('lower(email) = lower(?)', address.trim())
      .whereNotNull('email_suppressed_at')
      .first('id', 'email_suppressed_reason')
    return user ? { userId: user.id, reason: user.email_suppressed_reason } : null
  }
}
