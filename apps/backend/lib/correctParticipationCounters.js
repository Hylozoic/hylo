/**
 * Corrects tracks.num_people_enrolled and funding_rounds.num_participants from the real
 * memberships: active members of the space each track or round lives in, which is what
 * Group.settleJoins and Group.settleParticipation keep the counters at.
 * Used by scripts/correct-participation-counters.js.
 */
const COUNTERS = [
  { table: 'tracks', column: 'num_people_enrolled' },
  { table: 'funding_rounds', column: 'num_participants' }
]

/**
 * @param {import('knex').Knex} knex
 * @param {{ apply?: boolean }} [options] - without apply nothing is written
 * @returns {Promise<Array<{ table: string, id: string, groupId: string, from: number|null, to: number }>>}
 *   the counters that are wrong (and, with apply, were corrected)
 */
async function correctParticipationCounters (knex, { apply = false } = {}) {
  return knex.transaction(async trx => {
    const changes = []
    for (const { table, column } of COUNTERS) {
      const { rows } = await trx.raw(`
        select t.id, t.group_id, t.${column} as counter, count(gm.id)::int as actual
        from ${table} t
        join groups g on g.id = t.group_id and g.type = 'space'
        left join group_memberships gm on gm.group_id = t.group_id and gm.active
        group by t.id
        having t.${column} is distinct from count(gm.id)
        order by t.id
      `)
      for (const { id, group_id: groupId, counter, actual } of rows) {
        // Adjusts by the difference, so a join or leave since the read above is kept
        if (apply) {
          await trx(table).where({ id }).update({ [column]: trx.raw('coalesce(??, 0) + ?', [column, actual - (counter || 0)]) })
        }
        changes.push({ table, id: String(id), groupId: String(groupId), from: counter, to: actual })
      }
    }
    return changes
  })
}

module.exports = { correctParticipationCounters }
