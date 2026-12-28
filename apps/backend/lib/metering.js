/* global Activity, bookshelf, sails, GroupMembership, Group, Responsibility */
import { GraphQLError } from 'graphql'

/**
 * Usage metering for Hylo Pro: one place that records what a group has used
 * of the things that cost money, and answers whether it may use more.
 *
 * Every metered feature does the same three things:
 *   1. requireAllowance(groupId, meter) before starting, which refuses once
 *      the group has used its allowance;
 *   2. the work;
 *   3. recordUsage(...) with what it used.
 *
 * Usage beyond the allowance is blocked, never billed. Stewards are told as
 * the group gets close, at each of USAGE_THRESHOLDS percent, once each.
 *
 * Tables: see migrations/20261207120000_create_usage_metering_and_live_rooms.js.
 */

// `cumulative` meters are a level, not a monthly flow: they do not start again each month.
export const METERS = {
  ai_tokens: { unit: 'tokens', label: 'AI tokens' },
  // Time is kept in seconds, so many short visits are not rounded away. People are shown minutes.
  room_video_seconds: { unit: 'seconds', label: 'video room minutes' },
  room_audio_seconds: { unit: 'seconds', label: 'audio room minutes' },
  recording_seconds: { unit: 'seconds', label: 'recording minutes' },
  caption_seconds: { unit: 'seconds', label: 'caption minutes' },
  storage_bytes: { unit: 'bytes', label: 'storage', cumulative: true }
}

export const USAGE_THRESHOLDS = [80, 90, 99]
export const USAGE_LIMIT_REACHED = 'USAGE_LIMIT_REACHED'
const ALL_TIME = '1970-01-01'

const assertMeter = meter => {
  if (!METERS[meter]) throw new Error(`Unknown usage meter "${meter}"`)
}

/** The period a meter's usage is counted in at a moment: the month (UTC), or all time for a cumulative meter. */
export function usagePeriod (meter, at = new Date()) {
  assertMeter(meter)
  if (METERS[meter].cumulative) return ALL_TIME
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}-01`
}

/**
 * What a Pro plan allows of a meter per period, or null for no limit.
 * The numbers are not decided yet, so each is read from the environment
 * (USAGE_ALLOWANCE_AI_TOKENS and so on) and there is no limit until one is set.
 */
export function planAllowance (meter) {
  assertMeter(meter)
  const raw = process.env[`USAGE_ALLOWANCE_${meter.toUpperCase()}`]
  const value = raw === undefined || raw === '' ? NaN : Number(raw)
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null
}

/**
 * A group's allowance of a meter in a period: what the plan gives plus any
 * grants (top-ups for that period, and standing extras). Null means no limit.
 */
export async function allowanceFor (groupId, meter, period = usagePeriod(meter), { trx } = {}) {
  const plan = planAllowance(meter)
  if (plan === null) return null
  const [row] = await (trx || bookshelf.knex)('usage_allowance_grants')
    .where({ group_id: groupId, meter })
    .where(q => q.whereNull('period').orWhere('period', period))
    .sum({ extra: 'quantity' })
  return plan + Number(row?.extra || 0)
}

const usedIn = async (groupId, meter, period, trx) => {
  const row = await (trx || bookshelf.knex)('usage_totals').where({ group_id: groupId, meter, period }).first('quantity')
  return Number(row?.quantity || 0)
}

const percentOf = (used, allowance) => allowance > 0 ? Math.floor((used * 100) / allowance) : (used > 0 ? 100 : 0)

/** The highest threshold at or below a percentage, or 0. */
export const thresholdReached = percent => USAGE_THRESHOLDS.filter(threshold => percent >= threshold).pop() || 0

/**
 * Whether a group may use `quantity` more of a meter now.
 * Returns { allowed, used, allowance, percent }; allowance null means no limit.
 * With the default quantity of 1 this is "has it anything left", which is the
 * check for work whose size is not known until it is done (an AI answer).
 */
export async function canUse (groupId, meter, quantity = 1) {
  const period = usagePeriod(meter)
  const [used, allowance] = await Promise.all([usedIn(groupId, meter, period), allowanceFor(groupId, meter, period)])
  if (allowance === null) return { allowed: true, used, allowance, percent: null }
  return { allowed: used + quantity <= allowance, used, allowance, percent: percentOf(used, allowance) }
}

/** Throws a USAGE_LIMIT_REACHED GraphQL error when the group has none of a meter left. */
export async function requireAllowance (groupId, meter, quantity = 1) {
  const state = await canUse(groupId, meter, quantity)
  if (state.allowed) return state
  const what = METERS[meter].label
  throw new GraphQLError(
    METERS[meter].cumulative
      ? `This group has used all of its ${what}. A steward can add more in Group Settings.`
      : `This group has used all of its ${what} for this month. A steward can add more in Group Settings.`,
    { extensions: { code: USAGE_LIMIT_REACHED, meter } }
  )
}

/**
 * Records usage. Returns { recorded, used, allowance, percent, crossed } where
 * `crossed` is the threshold this usage took the group past, if a notice for it
 * has not gone out yet (the caller of notifyUsageThreshold sends it).
 *
 * `reference`, when given, makes this safe to repeat: a second call with the
 * same meter and reference records nothing and returns recorded: false.
 * A negative quantity gives usage back (a deleted file); a total never goes below zero.
 */
export async function recordUsage ({ groupId, meter, quantity, feature, userId = null, reference = null, costUsd = null, detail = {}, at = new Date() }) {
  assertMeter(meter)
  const amount = Math.round(Number(quantity))
  if (!groupId || !feature || !Number.isFinite(amount) || amount === 0) return { recorded: false }
  const period = usagePeriod(meter, at)

  const result = await bookshelf.knex.transaction(async trx => {
    const inserted = await trx.raw(
      `insert into usage_events (group_id, meter, quantity, feature, user_id, reference, cost_usd, detail, occurred_at)
       values (?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?)
       on conflict (meter, reference) do nothing
       returning id`,
      [groupId, meter, amount, feature, userId, reference, costUsd, JSON.stringify(detail || {}), at]
    )
    if (inserted.rows.length === 0) return { recorded: false }

    const total = await trx.raw(
      `insert into usage_totals (group_id, meter, period, quantity) values (?, ?, ?, greatest(?::bigint, 0))
       on conflict (group_id, meter, period)
       do update set quantity = greatest(usage_totals.quantity + ?::bigint, 0), updated_at = now()
       returning quantity, notified_percent`,
      [groupId, meter, period, amount, amount]
    )
    const used = Number(total.rows[0].quantity)
    const notified = total.rows[0].notified_percent
    const allowance = await allowanceFor(groupId, meter, period, { trx })
    if (allowance === null) return { recorded: true, used, allowance, percent: null, crossed: null }

    const percent = percentOf(used, allowance)
    const reached = thresholdReached(percent)
    // Going up past a threshold sends its notice; dropping back (files deleted,
    // more allowance granted) lets it be sent again the next time
    if (reached !== notified) {
      await trx('usage_totals').where({ group_id: groupId, meter, period }).update({ notified_percent: reached })
    }
    return { recorded: true, used, allowance, percent, crossed: reached > notified ? reached : null }
  })

  if (result.crossed) await notifyUsageThreshold({ groupId, meter, percent: result.crossed, used: result.used, allowance: result.allowance })
  return result
}

/**
 * recordUsage for a feature that has already done its work: a failure to
 * record is logged and never takes the feature's result away from the person.
 */
export async function recordUsageSafely (usage) {
  try {
    return await recordUsage(usage)
  } catch (err) {
    sails.log.error(`recordUsage failed for group ${usage?.groupId}, meter ${usage?.meter}: ${err.message}`)
    return { recorded: false }
  }
}

/**
 * Records the tokens of one AI model response, from the summary that
 * summarizeUsage (lib/aiUsage.js) returns. Every kind of token counts.
 * `reference`, when given, records it at most once (an AI job passes its id).
 */
export function recordAiUsage ({ groupId, userId, feature, usage, reference = null }) {
  if (!usage) return Promise.resolve({ recorded: false })
  const { model = null, inputTokens = 0, outputTokens = 0, cacheReadInputTokens = 0, cacheCreationInputTokens = 0, estimatedCostUsd = null } = usage
  return recordUsageSafely({
    groupId,
    userId,
    feature,
    reference,
    meter: 'ai_tokens',
    quantity: inputTokens + outputTokens + cacheReadInputTokens + cacheCreationInputTokens,
    costUsd: estimatedCostUsd,
    detail: { model, inputTokens, outputTokens, cacheReadInputTokens, cacheCreationInputTokens }
  })
}

// Replaced in tests; see setUsageNotifier
let notifier = null

/** Sets what delivers an "almost out" notice. Returns the previous one. */
export function setUsageNotifier (fn) {
  const previous = notifier
  notifier = fn
  return previous
}

/**
 * Tells a group's stewards that the group is almost out of something:
 * "Almost out of AI tokens", with a link to the group's usage page, where
 * they can add more. In their Hylo notifications, and by push and email if
 * they have those on for the group. One notification for each
 * steward each time a threshold is crossed (see recordUsage).
 */
async function notifyStewards ({ groupId, meter, percent }) {
  const group = await Group.find(groupId)
  if (!group) return
  const stewards = await group.membersWithResponsibilities([Responsibility.constants.RESP_ADMINISTRATION]).fetch()
  if (stewards.length === 0) return
  await Activity.saveForReasons(stewards.map(steward => ({
    reason: Activity.Reason.UsageAlmostOut,
    reader_id: steward.id,
    group_id: group.id,
    meta: { usageMeter: meter, usagePercent: percent }
  })))
}

export async function notifyUsageThreshold (notice) {
  try {
    sails.log.info(`Usage notice: group ${notice.groupId} is at ${notice.percent}% of its ${METERS[notice.meter].label}`)
    return await (notifier || notifyStewards)(notice)
  } catch (err) {
    sails.log.error(`notifyUsageThreshold failed for group ${notice.groupId}: ${err.message}`)
  }
}

/** Adds to a group's allowance: for one period (a top-up) or, with period null, for every period. */
export async function grantAllowance ({ groupId, meter, quantity, period = null, grantedById = null, note = null }) {
  assertMeter(meter)
  const amount = Math.round(Number(quantity))
  if (!groupId || !Number.isFinite(amount) || amount === 0) throw new Error('A grant needs a group and a quantity')
  await bookshelf.knex('usage_allowance_grants').insert({ group_id: groupId, meter, quantity: amount, period, granted_by_id: grantedById, note })
}

/** Every meter for a group now: [{ meter, unit, label, cumulative, period, used, allowance, percent }]. */
export async function usageSummary (groupId) {
  return Promise.all(Object.keys(METERS).map(async meter => {
    const { used, allowance, percent } = await canUse(groupId, meter, 0)
    const { unit, label, cumulative = false } = METERS[meter]
    return { meter, unit, label, cumulative, period: usagePeriod(meter), used, allowance, percent }
  }))
}

/** A group's usage, for its stewards: the query behind the plan page's usage bars. */
export async function groupUsage ({ userId, groupId }) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  const group = groupId ? await Group.find(groupId) : null
  if (!group) throw new GraphQLError('Group not found')
  if (!(await GroupMembership.hasResponsibility(userId, group, Responsibility.constants.RESP_ADMINISTRATION))) {
    throw new GraphQLError('Only stewards of this group can see its usage')
  }
  return { thresholds: USAGE_THRESHOLDS, meters: await usageSummary(group.id) }
}
