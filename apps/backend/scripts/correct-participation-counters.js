/**
 * Corrects the enrolled / participant counters of tracks and funding rounds from the real
 * memberships (#1896: purchases, invitations, Join Space and automatic adds never raised them).
 *
 * Usage:
 *   DATABASE_URL=... node scripts/correct-participation-counters.js          # dry run, prints the changes
 *   DATABASE_URL=... node scripts/correct-participation-counters.js --apply  # writes them
 *
 * Run it after the code that settles joins is deployed. Safe to run again: it only touches
 * counters that differ from the memberships.
 */
const Knex = require('knex')
const knexfile = require('../knexfile')
const { correctParticipationCounters } = require('../lib/correctParticipationCounters')

async function main () {
  const args = process.argv.slice(2)
  const unknown = args.filter(arg => arg !== '--apply')
  if (unknown.length > 0) throw new Error(`Unknown argument: ${unknown.join(' ')}`)
  const apply = args.includes('--apply')

  const knex = Knex(knexfile[process.env.NODE_ENV || 'development'])
  try {
    const { host, database } = knex.client.connectionSettings
    console.log(`Database ${database} on ${host}${apply ? '' : ' (dry run)'}`)
    const changes = await correctParticipationCounters(knex, { apply })
    changes.forEach(({ table, id, groupId, from, to }) => {
      console.log(`  ${table} ${id} (space ${groupId}): ${from} -> ${to}`)
    })
    console.log(apply
      ? `${changes.length} counters corrected`
      : `${changes.length} counters to correct, nothing written. Re-run with --apply to write them.`)
  } finally {
    await knex.destroy()
  }
}

main().catch(err => {
  console.error('[correct-participation-counters]', err)
  process.exit(1)
})
