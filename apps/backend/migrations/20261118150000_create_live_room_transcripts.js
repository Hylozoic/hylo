/**
 * Saved transcripts of live rooms (Hylo Pro): what was said in one stretch of
 * a room being in use, as the media provider's captions recorded it.
 *
 * Kept only for groups whose stewards chose to keep them, and only for
 * sessions that began after they chose (see live_room_transcripts.js), so
 * nobody's words are kept from a room where they were not told.
 *
 * `lines` is [{ at, userId, name, text }], oldest first. `text` is all the
 * words in lower case, for searching.
 */
exports.up = async function (knex) {
  await knex.schema.createTable('live_room_transcripts', function (table) {
    table.bigIncrements('id').primary()
    table.bigInteger('room_id').unsigned().notNullable().references('id').inTable('live_rooms').onDelete('CASCADE')
    table.bigInteger('group_id').unsigned().notNullable().references('id').inTable('groups').onDelete('CASCADE')
    table.string('provider_session_id', 128).notNullable().unique()
    table.timestamp('started_at', { useTz: true }).notNullable()
    table.timestamp('ended_at', { useTz: true }).nullable()
    table.jsonb('lines').notNullable().defaultTo('[]')
    table.integer('line_count').notNullable().defaultTo(0)
    table.text('text').notNullable().defaultTo('')
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())

    table.index(['group_id', 'started_at'])
  })
}

exports.down = async function (knex) {
  await knex.schema.dropTable('live_room_transcripts')
}
