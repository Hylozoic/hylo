/**
 * Index on notifications.activity_id, for deleting activities (#1855). Postgres checks
 * the foreign key from notifications once for every activity it deletes, and without an
 * index each check reads the whole table, so deleting an active person's account took
 * too long. The index is built concurrently, so this runs outside a transaction.
 */

exports.config = { transaction: false }

exports.up = async function (knex) {
  await knex.raw('CREATE INDEX CONCURRENTLY IF NOT EXISTS notifications_activity_id_index ON notifications (activity_id)')
}

exports.down = async function (knex) {
  await knex.raw('DROP INDEX CONCURRENTLY IF EXISTS notifications_activity_id_index')
}
