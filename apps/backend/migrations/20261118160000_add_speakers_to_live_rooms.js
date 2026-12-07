/**
 * Who may speak in a live room: 'open' (anyone in it, the way rooms have
 * worked so far) or 'stage' (an audio room where hosts speak and everyone
 * else listens until a host lets them up).
 */
exports.up = async function (knex) {
  await knex.schema.alterTable('live_rooms', function (table) {
    table.string('speakers', 16).notNullable().defaultTo('open')
  })
}

exports.down = async function (knex) {
  await knex.schema.alterTable('live_rooms', function (table) {
    table.dropColumn('speakers')
  })
}
