exports.up = function (knex) {
  return knex.schema.createTable('api_keys', t => {
    t.increments().primary()
    t.bigInteger('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
    t.string('name', 80).notNullable()
    t.string('token_hash', 64).notNullable().unique()
    t.string('last_four', 4).notNullable()
    t.string('scope', 16).notNullable()
    t.timestamp('expires_at', { useTz: true }).notNullable()
    t.timestamp('last_used_at', { useTz: true })
    t.string('last_used_ip', 45)
    t.timestamp('revoked_at', { useTz: true })
    t.timestamp('expiry_reminder_sent_at', { useTz: true })
    t.timestamp('created_at', { useTz: true }).defaultTo(knex.fn.now())
    t.timestamp('updated_at', { useTz: true }).defaultTo(knex.fn.now())
    t.index('user_id')
  })
}

exports.down = function (knex) {
  return knex.schema.dropTable('api_keys')
}
