/**
 * A live room is now a post (type 'live_room'): it is scheduled, shared,
 * commented on and listed like any post, and this table keeps only what a
 * post has no place for — the room's mode, who may speak, and the meeting at
 * the media provider.
 *
 * post_id: the post the room belongs to. Rooms made before this have none
 *   and can no longer be joined.
 * ended_at: when a host ended the room. A room whose post has an end time is
 *   also over once that time passes; one with neither is a standing room.
 */
exports.up = async function (knex) {
  await knex.schema.alterTable('live_rooms', function (table) {
    table.bigInteger('post_id').unsigned().nullable().references('id').inTable('posts').onDelete('CASCADE')
    table.timestamp('ended_at', { useTz: true }).nullable()
    table.unique(['post_id'])
  })
}

exports.down = async function (knex) {
  await knex.schema.alterTable('live_rooms', function (table) {
    table.dropUnique(['post_id'])
    table.dropColumn('ended_at')
    table.dropColumn('post_id')
  })
}
