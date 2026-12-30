import Bluebird from 'bluebird'
import { v4 as uuidv4 } from 'uuid'
import { trackActivity, EVENT_TYPES } from '../../../lib/analytics/trackActivity'
import { currentPlatform } from '../../../lib/analytics/requestContext'
import sentry from '../../../lib/sentry'
import OIDCAdapter from '../../services/oidc/KnexAdapter'
import UserSession from '../../services/UserSession'

/*
  Account deletion happens in two parts.

  1. startAccountDeletion, during the request: one short transaction anonymises the users row and
     removes every way to log in. Then all sessions and tokens are ended and the rest is queued.
  2. finishAccountDeletion, in a background job: removes or blanks everything else, which can take
     longer than a web request may.

  In between, users.settings holds an `account_deletion` marker. The job clears it as its very last
  step, so an account that still has one was not fully cleaned up. Kue tries the job 3 times; after
  that the hourly cron (requeueUnfinishedDeletions) keeps queueing it until it succeeds.

  Errors thrown from here end up in the logs, in Sentry and in Kue, so they never carry the original
  database or S3 error: those can include the person's data.
*/

const MARKER = 'account_deletion'

// The address every deleted account gets. It is how a deleted account is recognised.
const DELETED_EMAIL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@hylo\.com$/
const DELETED_EMAIL_SQL = "email ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@hylo\\.com$'"

// How long the request waits for sessions and tokens to be cleared. The job clears them again.
const END_ACCESS_TIMEOUT = 10 * 1000

const REQUEUE_AFTER = 60 * 60 * 1000

const SLOW_STATEMENT = 1000

const ANONYMISED_COLUMNS = {
  active: false,
  analytics_anonymous_id: null,
  name: 'Deleted User',
  avatar_url: null,
  bio: null,
  banner_url: null,
  location: null,
  tagline: null,
  location_id: null,
  contact_email: null,
  contact_phone: null,
  first_name: null,
  last_name: null,
  work: null,
  intention: null,
  extra_info: null
}

// TODO RESP: will need to add responsibilies, roles, etc to here, where they are missing (some roles are already handled)
const CLEANUP_STATEMENTS = [
  "UPDATE posts SET name = 'Post by deleted user', description = '', location = NULL, location_id = NULL WHERE user_id = :userId",
  'DELETE FROM user_connections WHERE user_id = :userId OR other_user_id = :userId',

  "UPDATE comments SET text = 'Comment by deleted user' WHERE user_id = :userId",

  'DELETE FROM thanks WHERE comment_id in (select id from comments WHERE user_id = :userId)',
  'DELETE FROM thanks WHERE thanked_by_id = :userId',
  'DELETE FROM group_memberships_group_roles WHERE user_id = :userId',
  'DELETE FROM notifications WHERE activity_id in (select id from activities WHERE reader_id = :userId)',
  'DELETE FROM notifications WHERE activity_id in (select id from activities WHERE actor_id = :userId)',
  'DELETE FROM push_notifications WHERE user_id = :userId',
  'DELETE FROM activities WHERE actor_id = :userId',
  'DELETE FROM activities WHERE reader_id = :userId',

  'DELETE FROM contributions WHERE user_id = :userId',
  'DELETE FROM devices WHERE user_id = :userId',
  'DELETE FROM group_invites WHERE used_by_id = :userId',
  'DELETE FROM group_memberships WHERE user_id = :userId',
  'DELETE FROM linked_account WHERE user_id = :userId',
  'DELETE FROM group_join_questions_answers WHERE user_id = :userId',
  'DELETE FROM join_requests WHERE user_id = :userId',
  'DELETE FROM skills_users WHERE user_id = :userId',
  'DELETE FROM posts_about_users WHERE user_id = :userId',

  'DELETE FROM tag_follows WHERE user_id = :userId',
  'DELETE FROM user_external_data WHERE user_id = :userId',
  'DELETE FROM user_post_relevance WHERE user_id = :userId',
  'DELETE FROM activity_days WHERE user_id = :userId',
  'DELETE FROM activity_events WHERE user_id = :userId',
  'DELETE FROM user_day_activity WHERE user_id = :userId',
  'DELETE FROM user_milestones WHERE user_id = :userId',
  'DELETE FROM anonymous_events WHERE user_id = :userId',
  'DELETE FROM user_profile_links WHERE user_id = :userId',
  'UPDATE activity_events SET target_user_id = NULL WHERE target_user_id = :userId',
  'DELETE FROM posts_tags WHERE post_id in (select id from posts WHERE user_id = :userId)',
  'DELETE FROM reactions WHERE user_id = :userId',

  // Many foreign keys here are only checked at commit. Checking them now gives a slow or failing check its own step.
  'SET CONSTRAINTS ALL IMMEDIATE'
]

export const isDeletedEmail = email => DELETED_EMAIL.test(email || '')

class AccountDeletionError extends Error {}

/** Runs one step of a deletion, replacing any error with one that holds no personal data. */
async function step (userId, name, fn) {
  const startedAt = Date.now()
  try {
    return await fn()
  } catch (err) {
    if (err instanceof AccountDeletionError) throw err
    const reason = [err.code || err.name, err.constraint].filter(Boolean).join(' ')
    throw new AccountDeletionError(`Deleting account ${userId} failed at "${name}" (${reason})`)
  } finally {
    const elapsed = Date.now() - startedAt
    if (elapsed > SLOW_STATEMENT) sails.log.warn(`Deleting account ${userId}: "${name}" took ${elapsed}ms`)
  }
}

/** Ends every session and token the person has, on every device. Safe to repeat. */
async function endAllAccess (userId) {
  // First, so that a request still running on another device can't bring its session back
  await step(userId, 'block sessions', () => UserSession.blockUser(userId))
  await step(userId, 'clear sessions', () => User.clearSessionsFor({ userId }))
  await step(userId, 'revoke tokens', () => OIDCAdapter.revokeForAccount(userId))
}

/**
 * The part of account deletion that happens while the person waits. Returns false, and starts
 * nothing, when the account is already deleted or being deleted.
 */
export async function startAccountDeletion (userId) {
  const requestedAt = new Date().toISOString()

  const started = await step(userId, 'anonymise account', () => bookshelf.transaction(async trx => {
    // The email check and the update are one statement, so of two simultaneous requests only one gets through.
    // The image urls are kept for the job, which deletes the files.
    const count = await trx('users')
      .where({ id: userId })
      .whereRaw(`not (${DELETED_EMAIL_SQL})`)
      .update({
        ...ANONYMISED_COLUMNS,
        email: `${uuidv4()}@hylo.com`,
        settings: trx.raw(
          'jsonb_build_object(?::text, jsonb_build_object(\'requested_at\', ?::text, \'platform\', ?::text, \'avatar_url\', avatar_url, \'banner_url\', banner_url))',
          [MARKER, requestedAt, currentPlatform() || null]
        )
      })
    if (!count) return false

    await ApiKey.revokeAllForUser(userId, { transacting: trx })
    await trx('linked_account').where({ user_id: userId }).del()
    await trx('user_profile_links').where({ user_id: userId }).del()
    return true
  }))
  if (!started) return false

  // The account is deleted from here on, so a problem below must not tell the person it failed.
  // The job repeats the first, and the hourly cron makes up for the second.
  try {
    await Bluebird.resolve(endAllAccess(userId)).timeout(END_ACCESS_TIMEOUT, `Deleting account ${userId}: ending sessions is taking too long`)
  } catch (err) {
    report(err)
  }
  try {
    await step(userId, 'queue cleanup', () => Queue.classMethod('User', 'finishAccountDeletion', { userId }))
  } catch (err) {
    report(err)
  }
  return true
}

/**
 * Background job: removes everything startAccountDeletion left. Safe to run more than once, also
 * at the same time. Returns false when there was nothing left to do, or another run is doing it.
 */
export async function finishAccountDeletion ({ userId }) {
  const marker = await step(userId, 'remove data', () => bookshelf.transaction(async trx => {
    // Another run is at work: leave it to that one, rather than keep a worker slot waiting
    const { rows: [lock] } = await trx.raw('select pg_try_advisory_xact_lock(hashtextextended(?, 0)) as acquired', [`${MARKER}:${userId}`])
    if (!lock.acquired) return null

    // Keeps a run that is past this step from finishing until we're done, or we could delete the event it records.
    // Doesn't block other rows that refer to this user.
    const { rows: [user] } = await trx.raw('select email, settings from users where id = ? for no key update', [userId])
    if (!user || (isDeletedEmail(user.email) && !user.settings)) return null
    if (!isDeletedEmail(user.email)) throw Object.assign(new Error(), { code: 'NOT_MARKED_FOR_DELETION' })

    for (const sql of CLEANUP_STATEMENTS) {
      await step(userId, sql, () => trx.raw(sql, { userId }))
    }
    await step(userId, 'anonymise account', () => trx('users').where({ id: userId }).update(ANONYMISED_COLUMNS))
    return user.settings[MARKER] || {}
  }))
  if (!marker) return false

  await endAllAccess(userId)

  await step(userId, 'delete uploads', async () => {
    const urls = await Media.findMediaUrlsForUser(userId)
    await Media.deleteMediaByUrl({ urls: urls.concat(marker.avatar_url, marker.banner_url) })
  })

  // The cleanup removes this person's earlier events, so the deletion is recorded after it
  return step(userId, 'finish', () => bookshelf.transaction(async trx => {
    const count = await trx('users').where({ id: userId }).whereNotNull('settings').update({ settings: null })
    if (!count) return false
    await trackActivity(trx, {
      type: EVENT_TYPES.ACCOUNT_DELETED,
      userId,
      object: { type: 'user', id: userId },
      platform: marker.platform,
      occurredAt: marker.requested_at ? new Date(marker.requested_at) : new Date()
    }, { log: err => { throw err } })
    return true
  }))
}

/** Cron: queues the cleanup again for accounts whose job was lost or used up its attempts. */
export async function requeueUnfinishedDeletions () {
  const users = await bookshelf.knex('users')
    .whereRaw('settings->?::text->>\'requested_at\' < ?', [MARKER, new Date(Date.now() - REQUEUE_AFTER).toISOString()])
    .select('id')
  for (const { id } of users) {
    await Queue.classMethod('User', 'finishAccountDeletion', { userId: id })
  }
  return users.length
}

function report (err) {
  sails.log.error(err.message)
  sentry.error(err)
}
