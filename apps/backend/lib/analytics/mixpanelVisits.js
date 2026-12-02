import { Readable } from 'stream'
import { createInterface } from 'readline'
import { AXOLOTL_ID } from './constants'
import { parseDay, utcDay } from './periods'

const BATCH = 5000
const HOUR_MS = 60 * 60 * 1000
// Events the backend sends for someone (an invite, being added to a group) are not visits.
const SERVER_LIBRARIES = new Set(['node', 'python', 'ruby', 'php', 'java', 'go'])

const offsetCache = new Map()

/** How far a time zone's clock is ahead of UTC at an instant, in milliseconds. */
function zoneOffsetMs (instantMs, timeZone) {
  const key = `${timeZone}:${Math.floor(instantMs / HOUR_MS)}`
  if (offsetCache.has(key)) return offsetCache.get(key)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).formatToParts(new Date(instantMs))
  const part = type => Number(parts.find(item => item.type === type).value)
  const clock = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'))
  const offset = clock - Math.floor(instantMs / 1000) * 1000
  if (offsetCache.size > 100000) offsetCache.clear()
  offsetCache.set(key, offset)
  return offset
}

/**
 * The UTC day of a Mixpanel event time (seconds). Older Mixpanel projects
 * export the project's wall-clock time instead of UTC; pass that time zone.
 */
export function eventDay (seconds, projectTimezone = null) {
  const ms = Number(seconds) * 1000
  if (!Number.isFinite(ms)) return null
  if (!projectTimezone) return utcDay(new Date(ms))
  return utcDay(new Date(ms - zoneOffsetMs(ms, projectTimezone)))
}

/** Our platform name for a Mixpanel event. */
function platformOf (properties) {
  const os = String(properties.$os || '').toLowerCase()
  if (properties.mp_lib === 'web') return 'web'
  if (os.includes('ios') || os.includes('iphone')) return 'ios'
  if (os.includes('android')) return 'android'
  return 'unknown'
}

/**
 * One visit (UTC day, Hylo user id, platform) for a Mixpanel export line, or
 * null when it isn't a signed-in person using Hylo in a browser or the app.
 */
export function visitFromEvent (event, { projectTimezone = null } = {}) {
  const properties = event && event.properties
  if (!properties) return null
  if (SERVER_LIBRARIES.has(String(properties.mp_lib || '').toLowerCase())) return null
  const id = String(properties.$user_id || properties.distinct_id || '')
  if (!/^\d+$/.test(id) || Number(id) === AXOLOTL_ID) return null
  const day = eventDay(properties.time, projectTimezone)
  if (!day) return null
  return { day, userId: id, platform: platformOf(properties) }
}

/** Writes platform-wide visit rows. Rows that already exist are kept. */
async function writeVisits (knex, visits) {
  for (let i = 0; i < visits.length; i += BATCH) {
    const batch = visits.slice(i, i + BATCH)
    await knex.raw(`
      insert into activity_days (day, group_id, user_id, platform)
      select v.day, 0, v.user_id, v.platform
      from unnest(?::date[], ?::bigint[], ?::text[]) as v(day, user_id, platform)
      join users u on u.id = v.user_id and u.active is not false
      on conflict do nothing
    `, [batch.map(visit => visit.day), batch.map(visit => visit.userId), batch.map(visit => visit.platform)])
  }
}

/** Basic auth for a Mixpanel service account, or the legacy project API secret. */
function exportAuth (env) {
  if (env.MIXPANEL_SERVICE_ACCOUNT_USERNAME && env.MIXPANEL_SERVICE_ACCOUNT_SECRET) {
    if (!env.MIXPANEL_PROJECT_ID) throw new Error('MIXPANEL_PROJECT_ID is required with a service account')
    const token = Buffer.from(`${env.MIXPANEL_SERVICE_ACCOUNT_USERNAME}:${env.MIXPANEL_SERVICE_ACCOUNT_SECRET}`).toString('base64')
    return { header: `Basic ${token}`, projectId: env.MIXPANEL_PROJECT_ID }
  }
  if (env.MIXPANEL_API_SECRET) {
    return { header: `Basic ${Buffer.from(`${env.MIXPANEL_API_SECRET}:`).toString('base64')}`, projectId: null }
  }
  throw new Error('Set MIXPANEL_SERVICE_ACCOUNT_USERNAME, MIXPANEL_SERVICE_ACCOUNT_SECRET and MIXPANEL_PROJECT_ID, or MIXPANEL_API_SECRET')
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

/** Streams one Mixpanel raw export request, retrying while rate limited. */
async function exportLines ({ fetchImpl, host, auth, fromDay, toDay, log }) {
  const params = new URLSearchParams({ from_date: fromDay, to_date: toDay })
  if (auth.projectId) params.set('project_id', auth.projectId)
  const url = `https://${host}/api/2.0/export?${params}`
  for (let attempt = 1; ; attempt++) {
    const response = await fetchImpl(url, { headers: { Authorization: auth.header, Accept: 'text/plain' } })
    if (response.status === 429 && attempt < 10) {
      log(`rate limited, waiting a minute (attempt ${attempt})`)
      await wait(60 * 1000)
      continue
    }
    if (!response.ok) throw new Error(`Mixpanel export ${fromDay} to ${toDay} failed: ${response.status} ${await response.text()}`)
    return createInterface({ input: Readable.fromWeb(response.body), crlfDelay: Infinity })
  }
}

/**
 * Fills platform-wide activity_days rows from Mixpanel's raw export for
 * [from, to). Days already recorded by Hylo are left alone. Safe to run again.
 */
export async function backfillMixpanelVisits (knex, { from, to, days = 90, projectTimezone = null, env = process.env, fetchImpl = fetch, log = () => {} }) {
  const auth = exportAuth(env)
  const host = env.MIXPANEL_EXPORT_HOST || 'data.mixpanel.com'
  const end = parseDay(to)
  const firstDay = utcDay(parseDay(from))
  const endDay = utcDay(end)
  let total = 0
  for (let cursor = parseDay(from); cursor < end;) {
    let next = new Date(cursor.getTime())
    next.setUTCDate(next.getUTCDate() + days)
    if (next > end) next = end
    const fromDay = utcDay(cursor)
    const lastDay = utcDay(new Date(next.getTime() - 24 * 60 * 60 * 1000))
    log(`mixpanel ${fromDay} to ${lastDay}`)

    const seen = new Map()
    let lines = 0
    for await (const line of await exportLines({ fetchImpl, host, auth, fromDay, toDay: lastDay, log })) {
      if (!line) continue
      lines++
      let event
      try {
        event = JSON.parse(line)
      } catch (err) {
        continue
      }
      const visit = visitFromEvent(event, { projectTimezone })
      if (!visit || visit.day < firstDay || visit.day >= endDay) continue
      const key = `${visit.day}:${visit.userId}`
      if (!seen.has(key)) seen.set(key, visit)
    }

    await writeVisits(knex, [...seen.values()])
    total += seen.size
    log(`mixpanel ${fromDay} to ${lastDay}: ${lines} events, ${seen.size} person-days`)
    cursor = next
  }
  return total
}
