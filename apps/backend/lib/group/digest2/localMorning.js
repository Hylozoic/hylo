/* global bookshelf */
/**
 * When each member's digest goes out, and the record of what was sent.
 *
 * A "slot" is a scheduled send: 08:00 in the member's time zone (users.settings.timezone,
 * reported by their browser), every day for daily digests and on their local Wednesday for
 * weekly ones. Members with no time zone keep the noon Pacific send.
 *
 * The marker (group_memberships.settings.dailyDigestSentFor / weeklyDigestSentFor) holds the
 * slot the last digest was for. It is claimed before the send and put back if the send fails,
 * so a repeated run can't send twice, and each digest starts where the last one ended.
 */
import { DateTime, IANAZone } from 'luxon'
import { chunk, groupBy } from 'lodash'

export const LOCAL_SEND_HOUR = 8
export const FALLBACK_TIMEZONE = 'America/Los_Angeles'
export const FALLBACK_SEND_HOUR = 12
// Luxon weekday: 1 = Monday ... 3 = Wednesday
const WEEKLY_SEND_WEEKDAY = 3
// A missed or failed send is retried by the hourly runs for this long
export const CATCH_UP_HOURS = 6
// A slot closer than this to the last one is skipped. It only happens after a time zone change;
// the next digest then covers the skipped time.
export const MIN_GAP_HOURS = { daily: 8, weekly: 3 * 24 }

export const SENT_FOR_SETTING = {
  daily: 'dailyDigestSentFor',
  weekly: 'weeklyDigestSentFor'
}

const ONE_PERIOD = { daily: { days: 1 }, weekly: { weeks: 1 } }
const LONGEST_WINDOW = { daily: { days: 2 }, weekly: { weeks: 2 } }
const HOUR_MS = 60 * 60 * 1000
const UPDATE_CHUNK_SIZE = 5000

/** IANA names only: the pattern leaves out UTC offsets like '+05:30', which Intl also accepts. */
export const isValidTimezone = timezone =>
  typeof timezone === 'string' &&
  timezone.length <= 64 &&
  /^[A-Za-z][\w+\-/]*$/.test(timezone) &&
  IANAZone.isValidZone(timezone)

// Always the same format, so markers can be compared as text in SQL
const toMarker = time => time.toUTC().toISO()

// A slot is only sent to members whose last one was at or before this
const latestMarkerBefore = (type, slot) => toMarker(slot.minus({ hours: MIN_GAP_HOURS[type] }))

const toDateTime = at => DateTime.isDateTime(at) ? at : DateTime.fromJSDate(new Date(at))

/** The latest scheduled send at or before `at`, in the member's zone. */
export function latestSlot (type, timezone, at) {
  const [zone, hour] = isValidTimezone(timezone)
    ? [timezone, LOCAL_SEND_HOUR]
    : [FALLBACK_TIMEZONE, FALLBACK_SEND_HOUR]
  const local = toDateTime(at).setZone(zone)
  let slot = local.startOf('day').set({ hour })
  if (slot > local) slot = slot.minus({ days: 1 })
  if (type === 'weekly') slot = slot.minus({ days: (slot.weekday - WEEKLY_SEND_WEEKDAY + 7) % 7 })
  return slot
}

/**
 * The time a digest for this slot covers: from where the last one ended, at most two days
 * (two weeks) back, or one day (week) when there is no last one.
 */
export function windowFor (type, slot, sentFor) {
  if (!sentFor) return [slot.minus(ONE_PERIOD[type]), slot]
  const last = DateTime.fromISO(sentFor, { zone: slot.zone })
  const earliest = slot.minus(LONGEST_WINDOW[type])
  return [last > earliest ? last : earliest, slot]
}

/**
 * Whether it is within the catch-up time of a weekly slot in any time zone. Local Wednesday 08:00
 * runs from Tuesday 18:00 UTC (UTC+14) to Wednesday 20:00 UTC (UTC-12, and noon Pacific in winter).
 */
function weeklySlotIsRecentSomewhere (at) {
  const utc = toDateTime(at).toUTC()
  const hoursIntoWeek = (utc.weekday - 1) * 24 + utc.hour
  return hoursIntoWeek >= 24 + 18 && hoursIntoWeek <= 48 + 20 + CATCH_UP_HOURS
}

/** The stored time zones ('' for none) with a slot recent enough to send now: [{ timezone, slot, isSlotHour }] */
async function dueTimezones (type, at) {
  if (type === 'weekly' && !weeklySlotIsRecentSomewhere(at)) return []
  const { rows } = await bookshelf.knex.raw(
    "select distinct coalesce(settings->>'timezone', '') as timezone from users where active"
  )
  const now = toDateTime(at).toMillis()
  return rows
    .map(({ timezone }) => {
      const slot = latestSlot(type, timezone, at)
      const age = now - slot.toMillis()
      return { timezone, slot, age, isSlotHour: age < HOUR_MS }
    })
    .filter(({ age }) => age < CATCH_UP_HOURS * HOUR_MS)
}

// Who gets this digest. Used to find the members and again when claiming, in case something changed since.
const RECEIVES_DIGEST = `
  users.active
  and group_memberships.active
  and group_memberships.settings->>'digestFrequency' = ?
  and group_memberships.settings->>'sendEmail' = 'true'`

const markerColumn = type => `(group_memberships.settings->>'${SENT_FOR_SETTING[type]}') collate "C"`

/**
 * The memberships to send to in the run at `at`. A membership with no marker is only due in the
 * hour of its slot; one with a marker is also caught up afterwards.
 * @returns {Promise<Array<{ id, groupId, userId, slot, sentFor }>>}
 */
export async function dueMemberships (type, at, groupIds = null) {
  const timezones = await dueTimezones(type, at)
  if (timezones.length === 0) return []

  const values = timezones.map(() => '(?::text, ?::text, ?::boolean)').join(', ')
  const bindings = timezones.flatMap(({ timezone, slot, isSlotHour }) =>
    [timezone, latestMarkerBefore(type, slot), isSlotHour])

  const { rows } = await bookshelf.knex.raw(`
    with due (timezone, latest_marker, is_slot_hour) as (values ${values})
    select group_memberships.id, group_memberships.group_id, group_memberships.user_id,
      due.timezone, ${markerColumn(type)} as sent_for
    from due
    join users on coalesce(users.settings->>'timezone', '') = due.timezone
    join group_memberships on group_memberships.user_id = users.id
    join groups on groups.id = group_memberships.group_id
    where ${RECEIVES_DIGEST}
      and groups.active
      and (groups.type is null or groups.type <> 'space')
      and case when ${markerColumn(type)} is null
        then due.is_slot_hour
        else ${markerColumn(type)} <= due.latest_marker
      end
      ${groupIds ? `and groups.id in (${groupIds.map(() => '?').join(', ')})` : ''}
    order by group_memberships.group_id, group_memberships.user_id`,
  [...bindings, type, ...(groupIds || [])])

  const slots = new Map(timezones.map(({ timezone, slot }) => [timezone, slot]))
  return rows.map(row => ({
    id: row.id,
    groupId: row.group_id,
    userId: row.user_id,
    slot: slots.get(row.timezone),
    sentFor: row.sent_for
  }))
}

const setMarker = 'settings = coalesce(group_memberships.settings, \'{}\'::jsonb) || jsonb_build_object(?::text, ?::text)'

const inIds = ids => `group_memberships.id in (${ids.map(() => '?').join(', ')})`

// Runs `update(ids, marker)` in chunks for the members that share a marker value
async function eachMarker (members, markerOf, update) {
  for (const [marker, sameMarker] of Object.entries(groupBy(members, markerOf))) {
    for (const ids of chunk(sameMarker.map(member => member.id), UPDATE_CHUNK_SIZE)) await update(ids, marker)
  }
}

/**
 * Gives members with no marker one that says where their first digest starts, so that it is caught
 * up like any other if this run stops or the send fails.
 */
export async function startMarkers (type, members) {
  const unmarked = members.filter(member => !member.sentFor)
  await eachMarker(unmarked, ({ slot }) => toMarker(windowFor(type, slot, null)[0]), (ids, marker) =>
    bookshelf.knex.raw(
      `update group_memberships set ${setMarker} where ${inIds(ids)} and ${markerColumn(type)} is null`,
      [SENT_FOR_SETTING[type], marker, ...ids]
    ))
  unmarked.forEach(member => { member.sentFor = toMarker(windowFor(type, member.slot, null)[0]) })
}

/**
 * Marks the members' digests as sent for their slot.
 * @returns {Promise<Array>} the members this call claimed; the others were already sent to, or no longer get this digest
 */
export async function claimSlot (type, members, { transacting } = {}) {
  const claimed = new Set()
  await eachMarker(members, ({ slot }) => toMarker(slot), async (ids, marker) => {
    const query = bookshelf.knex.raw(`
      update group_memberships set ${setMarker}
      from users
      where users.id = group_memberships.user_id
        and ${inIds(ids)}
        and ${RECEIVES_DIGEST}
        and (${markerColumn(type)} is null or ${markerColumn(type)} < ?)
      returning group_memberships.id`,
    [SENT_FOR_SETTING[type], marker, ...ids, type, marker])
    if (transacting) query.transacting(transacting)
    const { rows } = await query
    rows.forEach(row => claimed.add(row.id))
  })
  return members.filter(member => claimed.has(member.id))
}

/**
 * Claims one combined digest: all the groups it covers at once, or nothing when a combined digest
 * already went out for this slot or shortly before it. A group that could not be prepared then waits for the next
 * digest rather than arriving as a second email.
 */
export function claimCombinedSlot (type, userId, members) {
  return bookshelf.transaction(async transacting => {
    // Two runs may cover different groups, so lock on the person rather than on the memberships
    await bookshelf.knex.raw('select pg_advisory_xact_lock(hashtextextended(?, 0))', [`digest:${type}:${userId}`])
      .transacting(transacting)
    const { rows } = await bookshelf.knex.raw(
      `select 1 from group_memberships where user_id = ? and ${markerColumn(type)} > ? limit 1`,
      [userId, latestMarkerBefore(type, members[0].slot)]
    ).transacting(transacting)
    return rows.length > 0 ? [] : claimSlot(type, members, { transacting })
  })
}

/** Puts the markers back after a failed send, so a later run tries again. */
export async function releaseSlot (type, members) {
  for (const { id, slot, sentFor } of members) {
    await bookshelf.knex.raw(
      `update group_memberships set ${setMarker} where id = ? and ${markerColumn(type)} = ?`,
      [SENT_FOR_SETTING[type], sentFor, id, toMarker(slot)]
    )
  }
}

/**
 * Saves the time zone a person's browser reported. Anything but a valid IANA name is ignored.
 *
 * Someone's first time zone moves their digest from noon Pacific to their local morning. Digests
 * sent before markers existed left no trace, so the last noon send is recorded here for memberships
 * without a marker. Otherwise the first local-morning digest would repeat posts from that one, or
 * miss those between it and the start of the local day.
 * @returns {Promise<boolean>} whether anything was saved
 */
export async function saveTimezone (userId, timezone, now = new Date()) {
  if (!isValidTimezone(timezone)) return false

  return bookshelf.transaction(async transacting => {
    const { rows: [user] } = await bookshelf.knex.raw(
      "select settings->>'timezone' as timezone from users where id = ? for update", [userId]
    ).transacting(transacting)
    if (!user || user.timezone === timezone) return false

    await bookshelf.knex.raw(
      "update users set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('timezone', ?::text) where id = ?",
      [timezone, userId]
    ).transacting(transacting)

    if (!isValidTimezone(user.timezone)) {
      for (const type of Object.keys(SENT_FOR_SETTING)) {
        let lastSend = latestSlot(type, null, now)
        // The run for that slot may not have started yet, and must still be able to claim it
        if (now - lastSend.toMillis() < HOUR_MS) lastSend = latestSlot(type, null, lastSend.minus({ hours: 1 }))
        await bookshelf.knex.raw(`
          update group_memberships set ${setMarker}
          from users
          where users.id = group_memberships.user_id
            and users.id = ?
            and ${RECEIVES_DIGEST}
            and group_memberships.created_at < ?
            and ${markerColumn(type)} is null`,
        [SENT_FOR_SETTING[type], toMarker(lastSend), userId, type, lastSend.toJSDate()]
        ).transacting(transacting)
      }
    }
    return true
  })
}
