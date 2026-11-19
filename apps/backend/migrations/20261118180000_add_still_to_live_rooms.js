/**
 * A picture of a live room, taken by a host's browser while the room is live
 * and shown on the room's post once it is over. It is a photo of the people in
 * the room, so it is kept as a private file (still_key is its place in storage)
 * and only shown to people who can see the post.
 */
exports.up = async function (knex) {
  await knex.schema.alterTable('live_rooms', function (table) {
    table.string('still_key', 255).nullable()
    table.timestamp('still_at', { useTz: true }).nullable()
  })
}

exports.down = async function (knex) {
  await knex.schema.alterTable('live_rooms', function (table) {
    table.dropColumn('still_at')
    table.dropColumn('still_key')
  })
}
