/**
 * Recordings of live rooms (Hylo Pro).
 *
 * A row is made when a steward starts recording. The media provider makes the
 * file and keeps it for a few days; Hylo copies it into its own storage, as a
 * private file, and `storage_key` is where it then lives. Members are given a
 * short-lived link to it by the API, which checks they are in the group.
 *
 * status: 'recording' (in progress), 'processing' (stopped, the provider is
 * finishing the file), 'copying' (Hylo is fetching it), 'ready', or 'failed'.
 */
exports.up = async function (knex) {
  await knex.schema.createTable('live_room_recordings', function (table) {
    table.bigIncrements('id').primary()
    table.bigInteger('room_id').unsigned().notNullable().references('id').inTable('live_rooms').onDelete('CASCADE')
    table.bigInteger('group_id').unsigned().notNullable().references('id').inTable('groups').onDelete('CASCADE')
    table.string('provider_recording_id', 128).notNullable().unique()
    table.string('status', 16).notNullable().defaultTo('recording')
    table.text('storage_key').nullable()
    table.string('mimetype', 64).nullable()
    table.bigInteger('file_size').nullable()
    table.integer('duration_seconds').nullable()
    table.bigInteger('started_by_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL')
    table.timestamp('started_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    table.timestamp('stopped_at', { useTz: true }).nullable()
    table.text('error').nullable()
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())

    table.index(['group_id', 'status'])
    table.index(['room_id', 'status'])
  })
}

exports.down = async function (knex) {
  await knex.schema.dropTable('live_room_recordings')
}
