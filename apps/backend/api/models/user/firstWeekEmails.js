/* global bookshelf, Email, Frontend, Group, User, sails */
// Two emails in a new person's first week, sent by the daily cron job (#1900):
//
//   Day 2 after finishing sign-up, "Find a group to join on Hylo": to someone in no group yet.
//   Day 3, "Introduce yourself in <group>": to someone who hasn't posted in the first group they joined.
//
// Each goes out at most once per person: a marker in users.settings is claimed right before the
// send, and only one run can claim it. A send that fails after that is not tried again.
// Nothing is claimed while an email has no SendWithUs template id (Email.firstWeekTemplatesReady).
import { getLocaleStrings } from '../../../lib/i18n/locales'
import sentry from '../../../lib/sentry'
import { groupAcceptsPostType } from '../post/validatePostData'

// users.settings key written when someone finishes sign-up (User#validateAndSave). People who
// finished before this existed don't have it and are never emailed.
export const SIGNUP_COMPLETED_SETTING = 'signup_completed_at'

export const FIRST_WEEK_EMAILS = {
  findGroup: { day: 2, setting: 'lifecycle_find_group_sent_at' },
  introduce: { day: 3, setting: 'lifecycle_introduce_sent_at' }
}

// An email is due for the 24 hours of its day, and for this many more days if daily runs were missed
export const CATCH_UP_DAYS = 2

// The most emails of each kind in one run. Anyone left over is picked up by the next run.
export const BATCH_LIMIT = 500

const DAY = 24 * 60 * 60 * 1000
const SIGNED_UP_AT = `(users.settings->>'${SIGNUP_COMPLETED_SETTING}')::timestamptz`

// "Unsubscribe from all" and "digest: never" on the page the emails link to both store digest_frequency
// 'never'. Someone who is logged in lands in their own settings instead, where a person in no group
// can only switch off email for messages and for comments.
const OPTED_OUT = `(
  coalesce(users.settings->>'digest_frequency', '') = 'never'
  or (
    coalesce(users.settings->>'dm_notifications', 'both') in ('none', 'push')
    and coalesce(users.settings->>'comment_notifications', 'both') in ('none', 'push')
  )
)`

const setSettings = values =>
  bookshelf.knex.raw('coalesce(users.settings, \'{}\'::jsonb) || ?::jsonb', [JSON.stringify(values)])

/** Stores when this person finished sign-up, once. Touches no other setting. */
export function recordSignupCompleted (userId, { transacting } = {}) {
  const query = bookshelf.knex('users')
    .where({ id: userId })
    .whereRaw(`users.settings->>'${SIGNUP_COMPLETED_SETTING}' is null`)
    .update({ settings: setSettings({ [SIGNUP_COMPLETED_SETTING]: new Date().toISOString() }) })
  return transacting ? query.transacting(transacting) : query
}

const activeGroupMembership = function () {
  this.select(bookshelf.knex.raw(1))
    .from('group_memberships')
    .join('groups', 'groups.id', 'group_memberships.group_id')
    .whereRaw('group_memberships.user_id = users.id')
    .where({ 'group_memberships.active': true, 'groups.active': true })
}

// The people an email is due for right now. Used to list them and again to claim each one, so
// anything that changed in between (joined, unsubscribed, deactivated, emailed by another run) counts.
function dueUsers (email, now) {
  const { day, setting } = FIRST_WEEK_EMAILS[email]
  const query = bookshelf.knex('users')
    .where('users.active', true)
    .whereRaw("coalesce(users.settings->>'signup_in_progress', 'false') <> 'true'")
    .whereRaw(`${SIGNED_UP_AT} <= ?`, [new Date(now.getTime() - day * DAY)])
    .whereRaw(`${SIGNED_UP_AT} > ?`, [new Date(now.getTime() - (day + 1 + CATCH_UP_DAYS) * DAY)])
    .whereRaw(`users.settings->>'${setting}' is null`)
    .whereRaw(`not ${OPTED_OUT}`)
  return email === 'findGroup'
    ? query.whereNotExists(activeGroupMembership)
    : query.whereExists(activeGroupMembership)
}

/** Marks the email as sent. Resolves true for the one caller that may send it. */
export async function claim (email, userId, now = new Date()) {
  const claimed = await dueUsers(email, now)
    .where('users.id', userId)
    .update({ settings: setSettings({ [FIRST_WEEK_EMAILS[email].setting]: new Date().toISOString() }) })
  return claimed === 1
}

/**
 * The first group this person joined that is neither a space nor archived. Resolves null when there
 * is nothing to ask there: they already posted in it or in one of its spaces, it doesn't accept
 * discussions (so the composer can't post an introduction), or they turned off its emails.
 */
export async function groupToIntroduceIn (userId) {
  const knex = bookshelf.knex
  const first = await knex('group_memberships')
    .join('groups', 'groups.id', 'group_memberships.group_id')
    .where({ 'group_memberships.user_id': userId, 'group_memberships.active': true, 'groups.active': true })
    .whereRaw("groups.type is distinct from 'space'")
    .whereRaw('groups.status is distinct from ?', [Group.Status.ARCHIVED])
    .orderBy('group_memberships.created_at')
    .orderBy('group_memberships.id')
    .first('groups.id', 'groups.accepted_post_types', 'group_memberships.settings')
  if (!first || !first.settings?.sendEmail) return null
  if (!groupAcceptsPostType(first.accepted_post_types, 'discussion')) return null

  const posted = await knex('posts')
    .join('groups_posts', 'groups_posts.post_id', 'posts.id')
    .join('groups', 'groups.id', 'groups_posts.group_id')
    .where({ 'posts.user_id': userId, 'posts.active': true })
    .where(q => q.where('groups.id', first.id).orWhere({ 'groups.type': 'space', 'groups.parent_id': first.id }))
    .first('posts.id')
  return posted ? null : Group.where({ id: first.id }).fetch()
}

const commonData = user => ({
  first_name: (user.get('name') || '').trim().split(/\s+/)[0],
  email_settings_url: Frontend.Route.notificationsSettings('', user)
})

function findGroupData (user) {
  return {
    ...commonData(user),
    subject: getLocaleStrings(user.getLocale()).findGroupEmailSubject(),
    explore_url: Frontend.Route.groupExplorer()
  }
}

async function introduceData (user) {
  const group = await groupToIntroduceIn(user.id)
  if (!group) return null
  return {
    ...commonData(user),
    subject: getLocaleStrings(user.getLocale()).introduceYourselfEmailSubject(group.get('name')),
    group_name: group.get('name'),
    introduce_url: Frontend.appendQueryString(Frontend.Route.groupHome(group), 'create=post&newPostType=discussion')
  }
}

const buildData = { findGroup: findGroupData, introduce: introduceData }
const senders = {
  findGroup: opts => Email.sendFindGroupEmail(opts),
  introduce: opts => Email.sendIntroduceYourselfEmail(opts)
}

// Resolves null when there was nothing to send, else whether the provider accepted the email
async function sendOne (email, userId, now) {
  const user = await User.find(userId)
  if (!user) return null
  // As for digests and notifications: outside production only testers get these
  if (process.env.EMAIL_NOTIFICATIONS_ENABLED !== 'true' && !(await User.isTester(userId))) return null
  const data = await buildData[email](user)
  if (!data || !(await claim(email, userId, now))) return null
  try {
    return !!(await senders[email]({ email: user.get('email'), locale: user.getLocale(), data }))
  } catch (err) {
    reportFailure(email, userId, err)
    return false
  }
}

function reportFailure (email, userId, err) {
  sails.log.error(`First-week emails: ${email} failed for user ${userId}: ${err.message}`)
  sentry.error(err)
}

async function sendDue (email, now, limit) {
  let sent = 0
  let attempted = 0
  let lastId = 0
  while (attempted < limit) {
    // Paged by id, so people who are skipped don't use up the batch
    const ids = await dueUsers(email, now).where('users.id', '>', lastId).orderBy('users.id').limit(limit).pluck('users.id')
    for (const id of ids) {
      if (attempted >= limit) break
      try {
        const result = await sendOne(email, id, now)
        if (result !== null) attempted += 1
        if (result) sent += 1
      } catch (err) {
        reportFailure(email, id, err)
      }
    }
    if (ids.length < limit) break
    lastId = ids[ids.length - 1]
  }
  return sent
}

/** The daily job. Resolves how many of each email were sent. */
export async function sendFirstWeekEmails ({ now = new Date(), limit = BATCH_LIMIT } = {}) {
  const ready = Email.firstWeekTemplatesReady()
  return {
    findGroup: ready.findGroup ? await sendDue('findGroup', now, limit) : 0,
    introduce: ready.introduce ? await sendDue('introduce', now, limit) : 0
  }
}
