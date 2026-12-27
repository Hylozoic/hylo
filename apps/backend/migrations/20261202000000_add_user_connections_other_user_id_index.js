/**
 * Index on user_connections (other_user_id, user_id), for looking up the people who
 * have messaged someone: the new-message picker's connections(includeIncoming: true)
 * and User.messageableIdsFor (#1815). Without it, `other_user_id = ?` reads the whole
 * table. The second column also covers its "already connected both ways" check.
 * The index is built concurrently, so this runs outside a transaction.
 */

exports.config = { transaction: false }

exports.up = async function (knex) {
  await knex.raw('CREATE INDEX CONCURRENTLY IF NOT EXISTS user_connections_other_user_id_user_id_index ON user_connections (other_user_id, user_id)')
}

exports.down = async function (knex) {
  await knex.raw('DROP INDEX CONCURRENTLY IF EXISTS user_connections_other_user_id_user_id_index')
}
