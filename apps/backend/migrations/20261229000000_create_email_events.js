// Delivery events posted by SendGrid's Event Webhook (see api/services/EmailEvents.js), and a flag on users
// for addresses we must stop emailing because they hard bounced or reported us as spam.
exports.up = async function (knex) {
  await knex.schema.createTable('email_events', t => {
    t.bigIncrements().primary()
    t.bigInteger('user_id').references('id').inTable('users').onDelete('SET NULL')
    t.string('email').notNullable()
    t.string('event', 32).notNullable()
    // SendGrid retries and can deliver the same event more than once
    t.string('sg_event_id').notNullable().unique()
    t.string('sg_message_id')
    t.string('template')
    t.text('reason')
    t.string('bounce_type', 32)
    t.text('url')
    t.timestamp('occurred_at', { useTz: true }).notNullable()
    t.timestamp('created_at', { useTz: true }).defaultTo(knex.fn.now())
    t.index('email')
    t.index('occurred_at')
    t.index('user_id')
  })

  await knex.schema.alterTable('users', t => {
    t.timestamp('email_suppressed_at', { useTz: true })
    t.string('email_suppressed_reason', 32)
  })

  // Every send checks the recipient against the suppression flag, and every webhook batch matches
  // addresses to users, both case-insensitively
  await knex.raw('CREATE INDEX users_lower_email_index ON users (lower(email))')
}

exports.down = async function (knex) {
  await knex.raw('DROP INDEX IF EXISTS users_lower_email_index')
  await knex.schema.alterTable('users', t => {
    t.dropColumn('email_suppressed_at')
    t.dropColumn('email_suppressed_reason')
  })
  await knex.schema.dropTable('email_events')
}
