/**
 * Fills platform-wide activity_days rows (who used Hylo each day) from
 * Mixpanel's raw export, for days before Hylo recorded visits itself.
 * Safe to run again. Run rebuild.js for the same range afterwards.
 * Without --to it stops at the first day already in activity_days, so pass the
 * printed --to again when re-running.
 *
 *   node -r @babel/register scripts/analytics/backfill-mixpanel-visits.js --from=2014-01-01
 *   node -r @babel/register scripts/analytics/backfill-mixpanel-visits.js --from=2020-01-01 --to=2026-10-27 --projectTimezone=America/Los_Angeles
 *
 * Needs MIXPANEL_SERVICE_ACCOUNT_USERNAME, MIXPANEL_SERVICE_ACCOUNT_SECRET and
 * MIXPANEL_PROJECT_ID, or MIXPANEL_API_SECRET. MIXPANEL_EXPORT_HOST defaults to
 * data.mixpanel.com (data-eu.mixpanel.com for EU projects).
 */
require('@babel/register')
const argv = require('minimist')(process.argv.slice(2))
const knexConfig = require('../../knexfile')
const { backfillMixpanelVisits } = require('../../lib/analytics/mixpanelVisits')

/** The first day Hylo recorded visits itself, or today when it has none. */
async function firstRecordedDay (knex) {
  const row = await knex('activity_days').where({ group_id: 0 }).min('day as day').first()
  if (!row || !row.day) return new Date().toISOString().slice(0, 10)
  return row.day instanceof Date ? row.day.toISOString().slice(0, 10) : String(row.day).slice(0, 10)
}

async function main () {
  const knex = require('knex')(knexConfig[process.env.NODE_ENV || 'development'])
  try {
    const from = argv.from || '2014-01-01'
    const to = argv.to || await firstRecordedDay(knex)
    console.log(`filling visits from Mixpanel, ${from} up to ${to}`)
    const written = await backfillMixpanelVisits(knex, {
      from,
      to,
      days: argv.days ? Number(argv.days) : 90,
      projectTimezone: argv.projectTimezone || null,
      log: message => console.log(message)
    })
    console.log(`done, ${written} person-days read`)
  } finally {
    await knex.destroy()
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
