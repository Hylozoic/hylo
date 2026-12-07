/**
 * Hylo Pro: usage metering, and the tables live rooms use.
 *
 * Usage metering (see lib/metering.js): what each group has used of the
 * things that cost money (AI tokens, room minutes, recording, captions,
 * storage), and how much it is allowed.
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
 *
 * Live rooms: audio and video rooms on a post of type 'live_room'. Who may
 * start and join a room is decided in Hylo; the media provider only ever sees
 * a join token that Hylo asked for on that person's behalf.
 *
 * live_rooms keeps what a post has no place for: the room's mode, who may
 * speak, the meeting at the media provider, when a host ended it, and its
 * picture.
 *   post_id: the post the room belongs to.
 *   speakers: 'open' (anyone in it may speak) or 'stage' (an audio room where
 *     hosts speak and everyone else listens until a host lets them up).
 *   ended_at: when a host ended the room. A room whose post has an end time is
 *     also over once that time passes; one with neither is a standing room.
 *   still_key, still_at: a picture of the room, taken by a host's browser while
 *     it is live and shown on its post once it is over. It is a photo of the
 *     people in the room, so it is kept as a private file and only shown to
 *     people who can see the post.
 *
 * live_room_recordings: a row is made when a steward starts recording. The
 * provider makes the file and keeps it for a few days; Hylo copies it into
 * its own storage, as a private file, at `storage_key`. status: 'recording',
 * 'processing' (stopped, the provider is finishing the file), 'copying' (Hylo
 * is fetching it), 'ready', or 'failed'.
 *
 * live_room_transcripts: what was said in one stretch of a room being in use,
 * as the provider's captions recorded it. Kept only for groups whose stewards
 * chose to keep them, and only for sessions that began after they chose.
 * `lines` is [{ at, userId, name, text }], oldest first; `text` is all the
 * words in lower case, for searching.
 *
 * live_room_previews: the short, muted look into a live video room that its
 * card gives, one row for each person and room (the latest look). The provider
 * counts someone looking in as a person in the room; Hylo does not, so looks
 * still going on (expires_at ahead) are taken off the provider's count.
 * started_at also stops the same person looking into the same room again and
 * again.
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

  await knex.schema.createTable('live_rooms', function (table) {
    table.bigIncrements('id').primary()
    table.bigInteger('group_id').unsigned().notNullable().references('id').inTable('groups').onDelete('CASCADE')
    table.bigInteger('post_id').unsigned().nullable().references('id').inTable('posts').onDelete('CASCADE')
    table.string('name', 80).notNullable()
    table.string('mode', 16).notNullable().defaultTo('video').comment("'video' or 'audio'")
    table.string('speakers', 16).notNullable().defaultTo('open').comment("'open' or 'stage'")
    table.text('topic').notNullable().defaultTo('')
    table.string('provider', 32).notNullable().defaultTo('cloudflare')
    table.string('provider_meeting_id', 128).nullable()
    table.bigInteger('created_by_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL')
    table.boolean('active').notNullable().defaultTo(true)
    table.timestamp('ended_at', { useTz: true }).nullable()
    table.string('still_key', 255).nullable()
    table.timestamp('still_at', { useTz: true }).nullable()
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())

    table.index(['group_id', 'active'])
    table.unique(['post_id'])
  })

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

  await knex.schema.createTable('live_room_transcripts', function (table) {
    table.bigIncrements('id').primary()
    table.bigInteger('room_id').unsigned().notNullable().references('id').inTable('live_rooms').onDelete('CASCADE')
    table.bigInteger('group_id').unsigned().notNullable().references('id').inTable('groups').onDelete('CASCADE')
    table.string('provider_session_id', 128).notNullable().unique()
    table.timestamp('started_at', { useTz: true }).notNullable()
    table.timestamp('ended_at', { useTz: true }).nullable()
    table.jsonb('lines').notNullable().defaultTo('[]')
    table.integer('line_count').notNullable().defaultTo(0)
    table.text('text').notNullable().defaultTo('')
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())

    table.index(['group_id', 'started_at'])
  })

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
  await knex.schema.dropTable('live_room_transcripts')
  await knex.schema.dropTable('live_room_recordings')
  await knex.schema.dropTable('live_rooms')
  await knex.schema.dropTable('usage_allowance_grants')
  await knex.schema.dropTable('usage_totals')
  await knex.schema.dropTable('usage_events')
}
