/* eslint-disable no-unused-expressions */
/* global bookshelf, Notification */
import factories from '../test/setup/factories'
import {
  USAGE_LIMIT_REACHED,
  allowanceFor,
  canUse,
  grantAllowance,
  groupUsage,
  recordAiUsage,
  recordUsage,
  requireAllowance,
  setUsageNotifier,
  thresholdReached,
  usagePeriod
} from './metering'

describe('metering', () => {
  let group, otherGroup, steward, member, notices, previousNotifier

  const setPlan = (meter, value) => {
    const key = `USAGE_ALLOWANCE_${meter.toUpperCase()}`
    if (value === null) delete process.env[key]
    else process.env[key] = String(value)
  }
  const use = (quantity, extra = {}) => recordUsage({ groupId: group.id, meter: 'ai_tokens', quantity, feature: 'test', ...extra })

  before(async () => {
    steward = await factories.user().save()
    member = await factories.user().save()
    group = await factories.group().save()
    otherGroup = await factories.group().save()
    await steward.joinGroup(group, { assignAdministrator: true })
    await member.joinGroup(group)
  })

  beforeEach(async () => {
    notices = []
    previousNotifier = setUsageNotifier(async notice => { notices.push(notice) })
    for (const table of ['usage_events', 'usage_totals', 'usage_allowance_grants']) {
      await bookshelf.knex(table).whereIn('group_id', [group.id, otherGroup.id]).del()
    }
  })

  afterEach(() => {
    setUsageNotifier(previousNotifier)
    setPlan('ai_tokens', null)
    setPlan('storage_bytes', null)
  })

  it('counts a monthly meter by month and storage for all time', () => {
    expect(usagePeriod('ai_tokens', new Date('2026-11-18T23:00:00Z'))).to.equal('2026-11-01')
    expect(usagePeriod('storage_bytes', new Date('2026-11-18T23:00:00Z'))).to.equal('1970-01-01')
    expect(() => usagePeriod('nonsense')).to.throw(/Unknown usage meter/)
  })

  it('adds usage to the ledger and the total, per group', async () => {
    await use(1000, { userId: steward.id, costUsd: 0.0123, detail: { model: 'm' } })
    const second = await use(500)
    await recordUsage({ groupId: otherGroup.id, meter: 'ai_tokens', quantity: 7, feature: 'test' })

    expect(second).to.include({ recorded: true, used: 1500, allowance: null })
    expect((await canUse(group.id, 'ai_tokens')).used).to.equal(1500)
    expect((await canUse(otherGroup.id, 'ai_tokens')).used).to.equal(7)
    const events = await bookshelf.knex('usage_events').where('group_id', group.id).orderBy('id')
    expect(events.map(event => Number(event.quantity))).to.deep.equal([1000, 500])
    expect(Number(events[0].cost_usd)).to.equal(0.0123)
    expect(events[0].detail).to.deep.equal({ model: 'm' })
  })

  it('counts an event with a reference once, however often it is recorded', async () => {
    const first = await recordUsage({ groupId: group.id, meter: 'room_video_seconds', quantity: 42, feature: 'rooms', reference: 'session-1:user-9' })
    const again = await recordUsage({ groupId: group.id, meter: 'room_video_seconds', quantity: 42, feature: 'rooms', reference: 'session-1:user-9' })
    expect(first.recorded).to.be.true
    expect(again.recorded).to.be.false
    expect((await canUse(group.id, 'room_video_seconds')).used).to.equal(42)
  })

  it('records nothing for an empty or meaningless amount', async () => {
    expect((await use(0)).recorded).to.be.false
    expect((await use('lots')).recorded).to.be.false
    expect((await canUse(group.id, 'ai_tokens')).used).to.equal(0)
  })

  it('has no limit until the plan sets one', async () => {
    await use(10 ** 9)
    expect(await allowanceFor(group.id, 'ai_tokens')).to.be.null
    expect((await requireAllowance(group.id, 'ai_tokens')).allowed).to.be.true
    expect(notices).to.deep.equal([])
  })

  it('blocks at the allowance, and a grant opens it again', async () => {
    setPlan('ai_tokens', 1000)
    await use(999)
    expect((await canUse(group.id, 'ai_tokens')).allowed).to.be.true
    await use(1)
    const error = await requireAllowance(group.id, 'ai_tokens').catch(err => err)
    expect(error.message).to.match(/used all of its AI tokens for this month/)
    expect(error.extensions).to.deep.equal({ code: USAGE_LIMIT_REACHED, meter: 'ai_tokens' })

    await grantAllowance({ groupId: group.id, meter: 'ai_tokens', quantity: 500, period: usagePeriod('ai_tokens'), grantedById: steward.id, note: 'top-up' })
    expect(await allowanceFor(group.id, 'ai_tokens')).to.equal(1500)
    expect((await requireAllowance(group.id, 'ai_tokens')).allowed).to.be.true
    // A top-up is for its own month only; a standing grant is for every month
    expect(await allowanceFor(group.id, 'ai_tokens', '2027-01-01')).to.equal(1000)
    await grantAllowance({ groupId: group.id, meter: 'ai_tokens', quantity: 100 })
    expect(await allowanceFor(group.id, 'ai_tokens', '2027-01-01')).to.equal(1100)
  })

  it('tells stewards once at each of 80, 90 and 99 percent', async () => {
    expect([0, 79, 80, 89, 90, 98, 99, 250].map(thresholdReached)).to.deep.equal([0, 0, 80, 80, 90, 90, 99, 99])
    setPlan('ai_tokens', 1000)

    await use(790)
    expect(notices).to.have.length(0)
    await use(15)
    expect(notices.map(n => n.percent)).to.deep.equal([80])
    expect(notices[0]).to.include({ groupId: group.id, meter: 'ai_tokens', used: 805, allowance: 1000 })
    await use(20)
    expect(notices.map(n => n.percent)).to.deep.equal([80])
    await use(100)
    expect(notices.map(n => n.percent)).to.deep.equal([80, 90])
    // One jump past two thresholds sends only the higher
    await use(500)
    expect(notices.map(n => n.percent)).to.deep.equal([80, 90, 99])
    await use(500)
    expect(notices).to.have.length(3)
  })

  it('tells each steward it is almost out in Hylo, by push and by email as they chose, and nobody else', async () => {
    setUsageNotifier(null)
    setPlan('ai_tokens', 1000)
    await bookshelf.knex('notifications').whereIn('activity_id', bookshelf.knex('activities').where('group_id', group.id).select('id')).del()
    await bookshelf.knex('activities').where('group_id', group.id).del()

    await use(960)
    const activities = await bookshelf.knex('activities').where('group_id', group.id)
    expect(activities).to.have.length(1)
    expect(activities[0].reader_id).to.equal(String(steward.id))
    expect(activities[0].actor_id).to.be.null
    expect(activities[0].meta).to.deep.equal({ reasons: ['usageAlmostOut'], usageMeter: 'ai_tokens', usagePercent: 90 })
    const notifications = await bookshelf.knex('notifications').where('activity_id', activities[0].id)
    expect(notifications.map(n => n.medium)).to.have.members([Notification.MEDIUM.InApp, Notification.MEDIUM.Push, Notification.MEDIUM.Email])
    expect(Notification.priorityReason(activities[0].meta.reasons)).to.equal('usageAlmostOut')
  })

  it('gives storage back when a file is deleted, and notifies again on the way back up', async () => {
    setPlan('storage_bytes', 1000)
    const store = quantity => recordUsage({ groupId: group.id, meter: 'storage_bytes', quantity, feature: 'uploads' })
    await store(950)
    expect(notices.map(n => n.percent)).to.deep.equal([90])
    await store(-400)
    expect((await canUse(group.id, 'storage_bytes')).used).to.equal(550)
    await store(300)
    expect(notices.map(n => n.percent)).to.deep.equal([90, 80])
    await store(-5000)
    expect((await canUse(group.id, 'storage_bytes')).used).to.equal(0)
  })

  it('records every kind of token of an AI answer, with its cost', async () => {
    await recordAiUsage({
      groupId: group.id,
      userId: steward.id,
      feature: 'group_assistant',
      usage: { model: 'claude-x', inputTokens: 100, outputTokens: 20, cacheReadInputTokens: 3, cacheCreationInputTokens: 4, estimatedCostUsd: 0.5 }
    })
    await recordAiUsage({ groupId: group.id, feature: 'group_assistant', usage: null })
    const events = await bookshelf.knex('usage_events').where('group_id', group.id)
    expect(events).to.have.length(1)
    expect(Number(events[0].quantity)).to.equal(127)
    expect(events[0]).to.include({ meter: 'ai_tokens', feature: 'group_assistant' })
    expect(events[0].detail.model).to.equal('claude-x')
  })

  it('shows a group\'s usage to its stewards only', async () => {
    setPlan('ai_tokens', 1000)
    await use(250)
    const usage = await groupUsage({ userId: steward.id, groupId: group.id })
    expect(usage.thresholds).to.deep.equal([80, 90, 99])
    const tokens = usage.meters.find(m => m.meter === 'ai_tokens')
    expect(tokens).to.include({ unit: 'tokens', used: 250, allowance: 1000, percent: 25, cumulative: false })
    expect(usage.meters.find(m => m.meter === 'storage_bytes')).to.include({ used: 0, allowance: null, percent: null, cumulative: true })
    await expect(groupUsage({ userId: member.id, groupId: group.id })).to.be.rejectedWith(/Only stewards/)
  })
})
