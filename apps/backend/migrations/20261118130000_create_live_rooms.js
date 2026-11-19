/**
 * Live rooms (Hylo Pro): audio and video rooms that members of a group can
 * drop into. A room is a lasting place in the group's menu, not one call: it
 * maps to one meeting at the media provider, which people join and leave.
 *
 * Who may start and join a room is decided in Hylo (see
 * api/graphql/mutations/live_rooms.js); the provider only ever sees a join
 * token that Hylo asked for on that person's behalf.
 */
exports.up = async function (knex) {
  await knex.schema.createTable('live_rooms', function (table) {
    table.bigIncrements('id').primary()
    table.bigInteger('group_id').unsigned().notNullable().references('id').inTable('groups').onDelete('CASCADE')
    table.string('name', 80).notNullable()
    table.string('mode', 16).notNullable().defaultTo('video').comment("'video' or 'audio'")
    table.text('topic').notNullable().defaultTo('')
    table.string('provider', 32).notNullable().defaultTo('cloudflare')
    table.string('provider_meeting_id', 128).nullable()
    table.bigInteger('created_by_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL')
    table.boolean('active').notNullable().defaultTo(true)
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())

    table.index(['group_id', 'active'])
  })
}

exports.down = async function (knex) {
  await knex.schema.dropTable('live_rooms')
}
