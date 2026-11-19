/**
 * Looks into live rooms: the short, muted view of a live video room that its
 * card gives. One row for each person and room, the latest look.
 *
 * The media provider counts someone looking in as a person in the room. Hylo
 * does not: a room is live when someone is really in it. So the looks that are
 * going on now (expires_at still ahead) are taken off the provider's count.
 * started_at is also what stops the same person looking into the same room
 * again and again.
 */
exports.up = async function (knex) {
  await knex.schema.createTable('live_room_previews', function (table) {
    table.bigIncrements('id').primary()
    table.bigInteger('room_id').unsigned().notNullable().references('id').inTable('live_rooms').onDelete('CASCADE')
    table.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE')
    table.timestamp('started_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    table.timestamp('expires_at', { useTz: true }).notNullable()

    table.unique(['room_id', 'user_id'])
    table.index(['room_id', 'expires_at'])
  })
}

exports.down = async function (knex) {
  await knex.schema.dropTable('live_room_previews')
}
