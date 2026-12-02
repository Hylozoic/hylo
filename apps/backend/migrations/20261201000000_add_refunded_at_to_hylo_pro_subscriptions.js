exports.up = async function (knex) {
  await knex.schema.alterTable('hylo_pro_subscriptions', function (table) {
    table.timestamp('refunded_at', { useTz: true }).nullable()
      .comment('When the payment for this subscription was refunded in full. A refunded row stops giving Pro at once (Pro state refunded).')
  })
}

exports.down = async function (knex) {
  await knex.schema.alterTable('hylo_pro_subscriptions', function (table) {
    table.dropColumn('refunded_at')
  })
}
