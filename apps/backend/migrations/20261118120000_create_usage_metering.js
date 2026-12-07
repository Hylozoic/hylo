/**
 * Usage metering for Hylo Pro: what each group has used of the things that
 * cost money (AI tokens, room minutes, recording, captions, storage), and how
 * much it is allowed. See lib/metering.js.
 *
 * usage_events is the ledger: one row per thing that happened, only ever
 * added to, so a total can always be traced back to what made it up.
 * `reference` makes recording safe to repeat: a webhook delivered twice for
 * the same room session adds one row, not two.
 *
 * usage_totals is the running total per group, meter and period, kept up to
 * date as events arrive so a check against the allowance is one lookup.
 * Monthly meters use the first day of the month (UTC) as the period; meters
 * that are a level and not a flow (storage) use 1970-01-01.
 * `notified_percent` is the highest "almost out" notice already sent for
 * that total, so each notice goes out once.
 *
 * usage_allowance_grants adds to a group's allowance on top of what its plan
 * gives: for one period (a top-up) or, with a null period, for every period.
 */
exports.up = async function (knex) {
  await knex.schema.createTable('usage_events', function (table) {
    table.bigIncrements('id').primary()
    table.bigInteger('group_id').unsigned().notNullable().references('id').inTable('groups').onDelete('CASCADE')
    table.string('meter', 32).notNullable()
    table.bigInteger('quantity').notNullable().comment('In the unit of the meter; negative when something is given back, such as a deleted file')
    table.string('feature', 48).notNullable().comment('What used it, such as group_assistant or designed_views')
    table.bigInteger('user_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL')
    table.string('reference', 128).nullable().comment('Unique per meter when set, so the same event is never counted twice')
    table.decimal('cost_usd', 14, 6).nullable().comment('Estimated cost to Hylo, when known')
    table.jsonb('detail').notNullable().defaultTo('{}')
    table.timestamp('occurred_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())

    table.index(['group_id', 'meter', 'occurred_at'])
    table.unique(['meter', 'reference'])
  })

  await knex.schema.createTable('usage_totals', function (table) {
    table.bigIncrements('id').primary()
    table.bigInteger('group_id').unsigned().notNullable().references('id').inTable('groups').onDelete('CASCADE')
    table.string('meter', 32).notNullable()
    table.date('period').notNullable()
    table.bigInteger('quantity').notNullable().defaultTo(0)
    table.integer('notified_percent').notNullable().defaultTo(0)
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())

    table.unique(['group_id', 'meter', 'period'])
  })

  await knex.schema.createTable('usage_allowance_grants', function (table) {
    table.bigIncrements('id').primary()
    table.bigInteger('group_id').unsigned().notNullable().references('id').inTable('groups').onDelete('CASCADE')
    table.string('meter', 32).notNullable()
    table.bigInteger('quantity').notNullable()
    table.date('period').nullable().comment('The one period this adds to, or null for every period')
    table.bigInteger('granted_by_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL')
    table.text('note').nullable()
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())

    table.index(['group_id', 'meter'])
  })
}

exports.down = async function (knex) {
  await knex.schema.dropTable('usage_allowance_grants')
  await knex.schema.dropTable('usage_totals')
  await knex.schema.dropTable('usage_events')
}
