/* eslint-disable no-unused-expressions */
import setup from '../../setup'
import factories from '../../setup/factories'
import { HYLO_PRO_FEATURE_KEYS, noProFeatures } from '@hylo/shared'

/* global HyloProSubscription */

const NOW = new Date('2026-06-15T12:00:00Z')
const PAST = new Date('2026-06-01T00:00:00Z')
const FUTURE = new Date('2026-07-01T00:00:00Z')
const DAY = 24 * 60 * 60 * 1000
// A period that ended within the grace period, and one that ended exactly at its edge
// (functions: model globals aren't loaded yet when this file is required)
const grace = () => HyloProSubscription.STRIPE_GRACE_DAYS * DAY
const RECENT = () => new Date(NOW.getTime() - grace() + DAY)
const GRACE_EDGE = () => new Date(NOW.getTime() - grace())
// For tests that use the real clock
const FAR_FUTURE = new Date('2100-01-01T00:00:00Z')

const stripeRow = attrs => ({ source: 'stripe', status: 'active', cancel_at_period_end: false, ...attrs })
const manualRow = attrs => ({ source: 'manual', status: 'active', ...attrs })

describe('HyloProSubscription', () => {
  describe('isActive', () => {
    const isActive = row => HyloProSubscription.isActive(row, NOW)

    it('is active for an active or trialing Stripe subscription', () => {
      expect(isActive(stripeRow({ current_period_end: FUTURE }))).to.be.true
      expect(isActive(stripeRow({ status: 'trialing', current_period_end: FUTURE }))).to.be.true
    })

    it('is not active for other Stripe statuses', () => {
      for (const status of ['unpaid', 'canceled', 'incomplete', 'incomplete_expired', 'paused']) {
        expect(isActive(stripeRow({ status, current_period_end: FUTURE })), status).to.be.false
      }
    })

    it('keeps Pro for a grace period after a renewal payment fails (past_due)', () => {
      // The renewal was billed at current_period_start
      expect(isActive(stripeRow({ status: 'past_due', current_period_start: RECENT(), current_period_end: FUTURE }))).to.be.true
      expect(isActive(stripeRow({ status: 'past_due', current_period_start: GRACE_EDGE(), current_period_end: FUTURE }))).to.be.false
      expect(isActive(stripeRow({ status: 'past_due', current_period_start: PAST, current_period_end: FUTURE }))).to.be.false
      expect(isActive(stripeRow({ status: 'past_due', current_period_end: FUTURE }))).to.be.false
      // Only past_due gets the grace period
      for (const status of ['unpaid', 'incomplete', 'paused']) {
        expect(isActive(stripeRow({ status, current_period_start: RECENT(), current_period_end: FUTURE })), status).to.be.false
      }
    })

    it('stays active after cancelling until the period ends', () => {
      expect(isActive(stripeRow({ cancel_at_period_end: true, cancel_at: FUTURE, current_period_end: FUTURE }))).to.be.true
    })

    it('is not active once a scheduled cancellation has passed, even if the deleted webhook was missed', () => {
      expect(isActive(stripeRow({ cancel_at_period_end: true, current_period_end: PAST }))).to.be.false
      expect(isActive(stripeRow({ cancel_at: PAST, current_period_end: FUTURE }))).to.be.false
    })

    it('treats a period end of exactly now as ended', () => {
      expect(isActive(stripeRow({ cancel_at_period_end: true, current_period_end: NOW }))).to.be.false
    })

    it('stays active for a grace period past the period end, while the renewal webhook arrives', () => {
      expect(isActive(stripeRow({ current_period_end: RECENT() }))).to.be.true
    })

    it('is not active once the grace period has passed, so a missed deletion does not mean Pro forever', () => {
      expect(isActive(stripeRow({ current_period_end: GRACE_EDGE() }))).to.be.false
      expect(isActive(stripeRow({ current_period_end: PAST }))).to.be.false
    })

    it('gets no grace period after a cancellation at period end', () => {
      expect(isActive(stripeRow({ cancel_at_period_end: true, current_period_end: RECENT() }))).to.be.false
    })

    it('is not active without a period end', () => {
      expect(isActive(stripeRow({}))).to.be.false
    })

    it('is not active once the subscription has ended', () => {
      expect(isActive(stripeRow({ ended_at: PAST, current_period_end: FUTURE }))).to.be.false
    })

    it('handles manual grants with and without an end date', () => {
      expect(isActive(manualRow({}))).to.be.true
      expect(isActive(manualRow({ expires_at: FUTURE }))).to.be.true
      expect(isActive(manualRow({ expires_at: PAST }))).to.be.false
      expect(isActive(manualRow({ status: 'canceled' }))).to.be.false
    })

    it('ignores Stripe fields on manual grants', () => {
      expect(isActive(manualRow({ cancel_at: PAST, ended_at: PAST }))).to.be.true
    })

    it('accepts date strings, as returned by some queries', () => {
      expect(isActive(manualRow({ expires_at: FUTURE.toISOString() }))).to.be.true
      expect(isActive(manualRow({ expires_at: PAST.toISOString() }))).to.be.false
    })

    it('is never active once the payment was refunded in full (refunded_at)', () => {
      expect(isActive(stripeRow({ current_period_end: FUTURE, refunded_at: PAST }))).to.be.false
      expect(isActive(stripeRow({ status: 'trialing', current_period_end: FUTURE, refunded_at: PAST }))).to.be.false
      expect(isActive(manualRow({ refunded_at: PAST }))).to.be.false
    })

    it('is false for a missing row', () => {
      expect(isActive(null)).to.be.false
    })
  })

  describe('proState', () => {
    const proState = rows => HyloProSubscription.proState(rows, NOW)
    const inGrace = () => stripeRow({ status: 'past_due', current_period_start: RECENT(), current_period_end: FUTURE })

    it('has a grace period of 7 days', () => {
      expect(HyloProSubscription.STRIPE_GRACE_DAYS).to.equal(7)
    })

    it('is none for a group that never had Pro', () => {
      expect(proState([])).to.equal('none')
      expect(proState(null)).to.equal('none')
      // A first payment that never went through never gave Pro
      expect(proState([stripeRow({ status: 'incomplete', current_period_end: FUTURE }), stripeRow({ status: 'incomplete_expired' })])).to.equal('none')
    })

    it('is active while paid up, in a trial or granted', () => {
      expect(proState([stripeRow({ current_period_end: FUTURE })])).to.equal('active')
      expect(proState([stripeRow({ status: 'trialing', current_period_end: FUTURE })])).to.equal('active')
      expect(proState([manualRow({})])).to.equal('active')
      // A missed renewal webhook: Stripe still says it is paid up, so it isn't a failed payment
      expect(proState([stripeRow({ current_period_end: RECENT() })])).to.equal('active')
    })

    it('is grace while a failed renewal is within its grace period', () => {
      expect(proState([inGrace()])).to.equal('grace')
      expect(HyloProSubscription.isInGrace(inGrace(), NOW)).to.be.true
      expect(HyloProSubscription.graceEndsAt(inGrace(), NOW).getTime()).to.equal(RECENT().getTime() + grace())
    })

    it('is active, not grace, when a grant or another subscription also gives Pro', () => {
      expect(proState([inGrace(), manualRow({ expires_at: FUTURE })])).to.equal('active')
      expect(proState([inGrace(), stripeRow({ current_period_end: FUTURE })])).to.equal('active')
    })

    it('is cancelled while a subscription set to cancel still gives Pro', () => {
      const cancelling = stripeRow({ cancel_at_period_end: true, cancel_at: FUTURE, current_period_end: FUTURE })
      expect(proState([cancelling])).to.equal('cancelled')
      expect(HyloProSubscription.isCancelling(cancelling, NOW)).to.be.true
      // cancel_at alone (a cancellation scheduled for a set date)
      expect(proState([stripeRow({ cancel_at: FUTURE, current_period_end: FUTURE })])).to.equal('cancelled')
      // cancel_at_period_end alone
      expect(proState([stripeRow({ cancel_at_period_end: true, current_period_end: FUTURE })])).to.equal('cancelled')
      // A renewing subscription, a cancel_at that has passed, and grants are never cancelling
      expect(HyloProSubscription.isCancelling(stripeRow({ current_period_end: FUTURE }), NOW)).to.be.false
      expect(HyloProSubscription.isCancelling(stripeRow({ cancel_at: PAST, current_period_end: FUTURE }), NOW)).to.be.false
      expect(HyloProSubscription.isCancelling(manualRow({ expires_at: FUTURE, cancel_at_period_end: true }), NOW)).to.be.false
      expect(HyloProSubscription.isCancelling(null, NOW)).to.be.false
    })

    it('is cancelled, not grace, when a past_due subscription is also set to cancel', () => {
      const pastDueCancelling = stripeRow({ status: 'past_due', cancel_at_period_end: true, current_period_start: RECENT(), current_period_end: FUTURE })
      expect(proState([pastDueCancelling])).to.equal('cancelled')
      // And over a separate subscription in grace
      expect(proState([inGrace(), stripeRow({ cancel_at_period_end: true, current_period_end: FUTURE })])).to.equal('cancelled')
    })

    it('is active, not cancelled, when a grant or another subscription also gives Pro', () => {
      const cancelling = stripeRow({ cancel_at_period_end: true, current_period_end: FUTURE })
      expect(proState([cancelling, manualRow({ expires_at: FUTURE })])).to.equal('active')
      expect(proState([cancelling, stripeRow({ current_period_end: FUTURE })])).to.equal('active')
    })

    it('ends a cancellation at the period end (or cancel_at) with no grace, then is lapsed', () => {
      expect(proState([stripeRow({ cancel_at_period_end: true, current_period_end: RECENT() })])).to.equal('lapsed')
      expect(proState([stripeRow({ cancel_at_period_end: true, current_period_end: NOW })])).to.equal('lapsed')
      expect(proState([stripeRow({ cancel_at: RECENT(), current_period_end: FUTURE })])).to.equal('lapsed')
      expect(proState([stripeRow({ cancel_at: NOW, current_period_end: FUTURE })])).to.equal('lapsed')
    })

    it('is lapsed once Pro has ended', () => {
      expect(proState([stripeRow({ status: 'past_due', current_period_start: GRACE_EDGE(), current_period_end: FUTURE })])).to.equal('lapsed')
      expect(proState([stripeRow({ status: 'unpaid', current_period_start: RECENT(), current_period_end: FUTURE })])).to.equal('lapsed')
      expect(proState([stripeRow({ status: 'canceled', ended_at: PAST })])).to.equal('lapsed')
      expect(proState([manualRow({ expires_at: PAST })])).to.equal('lapsed')
      expect(proState([manualRow({ status: 'canceled' })])).to.equal('lapsed')
      expect(proState([stripeRow({ status: 'incomplete_expired' }), stripeRow({ status: 'canceled', ended_at: PAST })])).to.equal('lapsed')
    })

    it('is refunded when the most recent subscription that gave Pro was refunded, until the group has Pro again', () => {
      const at = date => ({ created_at: date })
      const refunded = stripeRow({ status: 'canceled', ended_at: PAST, refunded_at: PAST, ...at(PAST) })
      expect(proState([refunded])).to.equal('refunded')
      // It stays refunded: it never turns into lapsed
      expect(HyloProSubscription.proState([refunded], new Date('2030-01-01T00:00:00Z'))).to.equal('refunded')
      // Older lapsed rows and never-paid attempts after it don't change that
      expect(proState([manualRow({ expires_at: PAST, ...at(new Date('2026-05-01T00:00:00Z')) }), refunded, stripeRow({ status: 'incomplete_expired', ...at(NOW) })])).to.equal('refunded')
      // A newer subscription or grant that gives Pro wins, and once that one lapses the group is lapsed
      expect(proState([refunded, stripeRow({ current_period_end: FUTURE, ...at(NOW) })])).to.equal('active')
      expect(proState([refunded, manualRow({ ...at(NOW) })])).to.equal('active')
      expect(proState([refunded, stripeRow({ status: 'canceled', ended_at: NOW, ...at(NOW) })])).to.equal('lapsed')
      // An older refund doesn't make a newer lapse 'refunded'
      expect(proState([stripeRow({ status: 'canceled', ended_at: PAST, ...at(NOW) }), refunded])).to.equal('lapsed')
    })

    it('says which states have Pro features and which refresh monthly limits', () => {
      expect(HyloProSubscription.PRO_STATES).to.deep.equal(['active', 'cancelled', 'grace', 'refunded', 'lapsed', 'none'])
      expect(HyloProSubscription.PRO_STATES.filter(HyloProSubscription.stateHasPro)).to.deep.equal(['active', 'cancelled', 'grace'])
      // A cancelled plan (even a yearly one) keeps refreshing monthly limits until it ends
      expect(HyloProSubscription.PRO_STATES.filter(HyloProSubscription.stateRefreshesLimits)).to.deep.equal(['active', 'cancelled'])
    })
  })

  describe('isOpenStripeSubscription', () => {
    const isOpen = row => HyloProSubscription.isOpenStripeSubscription(row, NOW)

    it('is open while active or unpaid/paused, so a second subscription is refused', () => {
      for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused']) {
        expect(isOpen(stripeRow({ status, current_period_end: FUTURE })), status).to.be.true
      }
    })

    it('is not open once the subscription is over', () => {
      expect(isOpen(stripeRow({ status: 'canceled', ended_at: PAST }))).to.be.false
      expect(isOpen(stripeRow({ status: 'incomplete_expired' }))).to.be.false
      expect(isOpen(stripeRow({ cancel_at_period_end: true, current_period_end: PAST }))).to.be.false
      expect(isOpen(stripeRow({ status: 'past_due', ended_at: PAST }))).to.be.false
      // An active row we stopped trusting (period long over) no longer blocks Checkout, which re-checks Stripe
      expect(isOpen(stripeRow({ current_period_end: PAST }))).to.be.false
    })

    it('ignores manual grants and missing rows', () => {
      expect(isOpen(manualRow({}))).to.be.false
      expect(isOpen(null)).to.be.false
    })
  })

  describe('for a group', () => {
    let group

    beforeEach(async () => {
      await setup.clearDb()
      group = await factories.group().save()
    })

    after(() => setup.clearDb())

    it('has no Pro without any rows', async () => {
      expect(await group.hasPro()).to.be.false
      expect(await group.proState()).to.equal('none')
      expect(await HyloProSubscription.billingForGroup(group.id)).to.deep.equal({ subscription: null, grant: null, hasPro: false, state: 'none', graceEndsAt: null, tier: null, features: noProFeatures() })
    })

    it('has Pro when any row is active, and shows the active Stripe subscription first', async () => {
      await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'canceled', stripe_subscription_id: 'sub_old', stripe_customer_id: 'cus_1', ended_at: PAST }).save()
      const grant = await HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active' }).save()
      const paid = await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'active', stripe_subscription_id: 'sub_new', stripe_customer_id: 'cus_1', current_period_end: FAR_FUTURE }).save()

      expect(await group.hasPro()).to.be.true
      const billing = await HyloProSubscription.billingForGroup(group.id)
      expect(billing.subscription.id).to.equal(paid.id)
      expect(billing.grant.id).to.equal(grant.id)
      expect(billing.hasPro).to.be.true
      expect(billing.state).to.equal('active')
    })

    it('shows the latest lapsed row when nothing is active', async () => {
      await HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active', expires_at: PAST }).save()
      const lapsed = await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'canceled', stripe_subscription_id: 'sub_lapsed', ended_at: PAST }).save()

      expect(await group.hasPro()).to.be.false
      const billing = await HyloProSubscription.billingForGroup(group.id)
      expect(billing.subscription.id).to.equal(lapsed.id)
      expect(billing.grant).to.equal(null)
      expect(billing.hasPro).to.be.false
      expect(billing.state).to.equal('lapsed')
      expect(await group.proState()).to.equal('lapsed')
    })

    it('is in grace while a failed renewal is within its grace period, and says when it ends', async () => {
      const periodStart = new Date(NOW.getTime() - 2 * DAY)
      const pastDue = await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'past_due', stripe_subscription_id: 'sub_grace', stripe_customer_id: 'cus_1', current_period_start: periodStart, current_period_end: FUTURE }).save()

      const billing = await HyloProSubscription.billingForGroup(group.id, NOW)
      expect(billing).to.include({ hasPro: true, state: 'grace' })
      expect(billing.subscription.id).to.equal(pastDue.id)
      expect(billing.graceEndsAt.getTime()).to.equal(periodStart.getTime() + 7 * DAY)
      expect(await HyloProSubscription.groupProState(group.id, NOW)).to.equal('grace')
      expect(await HyloProSubscription.groupHasPro(group.id, NOW)).to.be.true

      // A week after the failed payment it has lapsed
      const later = new Date(periodStart.getTime() + 7 * DAY)
      expect(await HyloProSubscription.groupProState(group.id, later)).to.equal('lapsed')
      expect(await HyloProSubscription.groupHasPro(group.id, later)).to.be.false
      expect((await HyloProSubscription.billingForGroup(group.id, later)).graceEndsAt).to.equal(null)
    })

    it('is cancelled until a cancelling subscription ends, and lapsed after with no grace', async () => {
      const periodEnd = new Date(NOW.getTime() + 2 * DAY)
      await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'active', stripe_subscription_id: 'sub_cancelling', stripe_customer_id: 'cus_1', cancel_at_period_end: true, cancel_at: periodEnd, current_period_start: PAST, current_period_end: periodEnd }).save()

      const billing = await HyloProSubscription.billingForGroup(group.id, NOW)
      expect(billing).to.include({ hasPro: true, state: 'cancelled', graceEndsAt: null })
      expect(await HyloProSubscription.groupProState(group.id, NOW)).to.equal('cancelled')
      expect(await HyloProSubscription.groupHasPro(group.id, NOW)).to.be.true

      expect(await HyloProSubscription.groupProState(group.id, periodEnd)).to.equal('lapsed')
      expect(await HyloProSubscription.groupHasPro(group.id, periodEnd)).to.be.false
    })

    it('still shows a past_due subscription while a manual grant gives Pro, so it can be managed', async () => {
      const grant = await HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active', expires_at: FUTURE }).save()
      const pastDue = await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'past_due', stripe_subscription_id: 'sub_past_due', stripe_customer_id: 'cus_1' }).save()
      // A newer, ended subscription doesn't hide the one still open
      await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'canceled', stripe_subscription_id: 'sub_newer_ended', stripe_customer_id: 'cus_1', ended_at: PAST }).save()

      const billing = await HyloProSubscription.billingForGroup(group.id, NOW)
      expect(billing.hasPro).to.be.true
      // The grant pays for Pro, so the group isn't in grace
      expect(billing.state).to.equal('active')
      expect(billing.grant.id).to.equal(grant.id)
      expect(billing.subscription.id).to.equal(pastDue.id)
    })

    it('decides hasPro in SQL exactly as isActive does', async () => {
      const cases = [
        stripeRow({ current_period_end: FUTURE }),
        stripeRow({ status: 'trialing' }),
        stripeRow({ status: 'trialing', current_period_end: FUTURE }),
        stripeRow({}),
        stripeRow({ current_period_end: RECENT() }),
        stripeRow({ current_period_end: GRACE_EDGE() }),
        stripeRow({ cancel_at_period_end: true, current_period_end: RECENT() }),
        stripeRow({ status: 'past_due' }),
        stripeRow({ status: 'past_due', current_period_end: FUTURE }),
        stripeRow({ status: 'past_due', current_period_start: RECENT(), current_period_end: FUTURE }),
        stripeRow({ status: 'past_due', current_period_start: GRACE_EDGE(), current_period_end: FUTURE }),
        stripeRow({ status: 'past_due', current_period_start: PAST, current_period_end: FUTURE }),
        stripeRow({ status: 'past_due', current_period_start: RECENT(), current_period_end: FUTURE, ended_at: PAST }),
        stripeRow({ status: 'unpaid', current_period_start: RECENT(), current_period_end: FUTURE }),
        stripeRow({ status: 'paused' }),
        stripeRow({ status: 'canceled', ended_at: PAST }),
        stripeRow({ cancel_at_period_end: true, current_period_end: FUTURE }),
        stripeRow({ cancel_at_period_end: true, current_period_end: PAST }),
        stripeRow({ cancel_at_period_end: true, current_period_end: NOW }),
        stripeRow({ cancel_at_period_end: true }),
        stripeRow({ cancel_at: PAST }),
        stripeRow({ cancel_at: FUTURE }),
        stripeRow({ cancel_at: FUTURE, current_period_end: FUTURE }),
        stripeRow({ cancel_at: FUTURE, current_period_end: RECENT() }),
        stripeRow({ cancel_at: RECENT(), current_period_end: FUTURE }),
        stripeRow({ cancel_at_period_end: true, cancel_at: FUTURE, current_period_end: FUTURE }),
        stripeRow({ status: 'past_due', cancel_at_period_end: true, current_period_start: RECENT(), current_period_end: FUTURE }),
        stripeRow({ status: 'past_due', cancel_at_period_end: true, current_period_start: GRACE_EDGE(), current_period_end: FUTURE }),
        stripeRow({ status: 'past_due', cancel_at: FUTURE, current_period_start: RECENT(), current_period_end: FUTURE }),
        stripeRow({ current_period_end: PAST }),
        stripeRow({ ended_at: PAST }),
        stripeRow({ ended_at: FUTURE }),
        stripeRow({ ended_at: FUTURE, current_period_end: FUTURE }),
        manualRow({}),
        manualRow({ expires_at: FUTURE }),
        manualRow({ expires_at: PAST }),
        manualRow({ status: 'canceled' }),
        stripeRow({ current_period_end: FUTURE, refunded_at: PAST }),
        stripeRow({ status: 'canceled', ended_at: PAST, refunded_at: PAST }),
        manualRow({ refunded_at: PAST })
      ]
      for (const [i, attrs] of cases.entries()) {
        const caseGroup = await factories.group().save()
        await HyloProSubscription.forge({ group_id: caseGroup.id, stripe_subscription_id: attrs.source === 'stripe' ? `sub_case_${i}` : null, ...attrs }).save()
        expect(await HyloProSubscription.groupHasPro(caseGroup.id, NOW), JSON.stringify(attrs))
          .to.equal(HyloProSubscription.isActive(attrs, NOW))
        // hasPro and the Pro state always agree
        expect(HyloProSubscription.stateHasPro(await HyloProSubscription.groupProState(caseGroup.id, NOW)), JSON.stringify(attrs))
          .to.equal(HyloProSubscription.isActive(attrs, NOW))
      }
    })

    it('is refunded after a full refund, in SQL and on the Billing tab, until the group subscribes again', async () => {
      const refunded = await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'canceled', stripe_subscription_id: 'sub_refunded', stripe_customer_id: 'cus_1', current_period_end: FAR_FUTURE, ended_at: PAST, refunded_at: PAST, created_at: PAST }).save()

      expect(await group.hasPro()).to.be.false
      expect(await HyloProSubscription.groupHasPro(group.id, NOW)).to.be.false
      expect(await HyloProSubscription.groupProState(group.id, NOW)).to.equal('refunded')
      const billing = await HyloProSubscription.billingForGroup(group.id, NOW)
      expect(billing).to.include({ hasPro: false, state: 'refunded', graceEndsAt: null })
      expect(billing.subscription.id).to.equal(refunded.id)

      await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'active', stripe_subscription_id: 'sub_again', stripe_customer_id: 'cus_1', current_period_end: FAR_FUTURE, created_at: NOW }).save()
      expect(await HyloProSubscription.groupProState(group.id, NOW)).to.equal('active')
      expect(await HyloProSubscription.groupHasPro(group.id, NOW)).to.be.true
    })

    it('reports when access ends', async () => {
      const renewing = await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'active', current_period_end: FUTURE }).save()
      const cancelling = await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'active', cancel_at_period_end: true, cancel_at: FUTURE, current_period_end: FUTURE }).save()
      const grant = await HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active', expires_at: FUTURE }).save()

      expect(renewing.endsAt()).to.equal(null)
      expect(new Date(cancelling.endsAt()).getTime()).to.equal(FUTURE.getTime())
      expect(new Date(grant.endsAt()).getTime()).to.equal(FUTURE.getTime())
    })

    it('rejects an unknown source', async () => {
      await expect(
        HyloProSubscription.forge({ group_id: group.id, source: 'other', status: 'active' }).save()
      ).to.be.rejectedWith(/hylo_pro_subscriptions_source_check/)
    })

    it('rejects an unknown tier, and defaults to Pro', async () => {
      await expect(
        HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active', tier: 'gold' }).save()
      ).to.be.rejectedWith(/hylo_pro_subscriptions_tier_check/)
      const row = await HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active' }).save()
      expect((await row.refresh()).tier()).to.equal('pro')
      expect(row.featureOverrides()).to.deep.equal({})
    })
  })

  describe('features', () => {
    let group

    beforeEach(async () => {
      await setup.clearDb()
      group = await factories.group().save()
    })

    after(() => setup.clearDb())

    const on = features => Object.keys(features).filter(key => features[key])

    it('gives every registered feature as false without Pro', async () => {
      const features = await HyloProSubscription.featuresForGroup(group.id)
      expect(Object.keys(features)).to.deep.equal(HYLO_PRO_FEATURE_KEYS)
      expect(on(features)).to.deep.equal([])
      expect(await group.proFeatures()).to.deep.equal(features)
      expect(await group.hasProFeature('groupThemes')).to.be.false
      const billing = await HyloProSubscription.billingForGroup(group.id)
      expect(billing.tier).to.equal(null)
      expect(billing.features).to.deep.equal(features)
    })

    it("gives an active row's tier bundle, with its overrides adding and removing single features", async () => {
      await HyloProSubscription.forge({
        group_id: group.id, source: 'manual', status: 'active', tier: 'pro', features: { recording: true, groupThemes: false }
      }).save()
      const features = await HyloProSubscription.featuresForGroup(group.id)
      expect(features.designedViews).to.be.true
      expect(features.recording).to.be.true
      expect(features.groupThemes).to.be.false
      expect(features.singleSignOn).to.be.false
      expect(await group.hasProFeature('recording')).to.be.true
      expect(await group.hasProFeature('groupThemes')).to.be.false
      expect(await group.hasPro()).to.be.true
      expect((await HyloProSubscription.billingForGroup(group.id)).tier).to.equal('pro')
    })

    it('gives nothing from rows that are not active, whatever their tier', async () => {
      await HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active', tier: 'custom', expires_at: PAST }).save()
      await HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'canceled', tier: 'custom', features: { recording: true } }).save()
      await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'canceled', tier: 'pro_plus', stripe_subscription_id: 'sub_over', ended_at: PAST }).save()
      expect(on(await HyloProSubscription.featuresForGroup(group.id))).to.deep.equal([])
      expect((await HyloProSubscription.billingForGroup(group.id)).tier).to.equal(null)
    })

    it('unions the bundles of several active rows and reports the highest tier', async () => {
      await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'active', tier: 'pro', stripe_subscription_id: 'sub_pro', current_period_end: FAR_FUTURE, features: { groupThemes: false } }).save()
      await HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active', tier: 'pro_plus' }).save()
      const features = await HyloProSubscription.featuresForGroup(group.id)
      expect(features.groupThemes, 'one row cannot take away what another gives').to.be.true
      expect(features.recording).to.be.true
      expect(features.customDomain).to.be.false
      expect((await HyloProSubscription.billingForGroup(group.id)).tier).to.equal('pro_plus')
    })

    it('computes features at the time asked for, from models or plain rows', () => {
      const rows = [
        manualRow({ tier: 'pro', expires_at: FUTURE, features: { recording: true } }),
        stripeRow({ tier: 'custom', current_period_end: PAST })
      ]
      const now = HyloProSubscription.effectiveFeatures(rows, NOW)
      expect(now.recording).to.be.true
      expect(now.federation).to.be.false
      expect(HyloProSubscription.effectiveTier(rows, NOW)).to.equal('pro')
      const later = HyloProSubscription.effectiveFeatures(rows, new Date('2027-01-01T00:00:00Z'))
      expect(on(later)).to.deep.equal([])
      // Overrides stored as JSON text (a raw insert) read the same as objects
      expect(HyloProSubscription.featureOverrides({ features: '{"recording":true,"retired":true,"groupThemes":"yes"}' })).to.deep.equal({ recording: true })
    })

    it('follows the Pro state: features work in grace and are all off once Pro has lapsed', async () => {
      const periodStart = new Date(NOW.getTime() - 2 * DAY)
      await HyloProSubscription.forge({ group_id: group.id, source: 'stripe', status: 'past_due', tier: 'pro', stripe_subscription_id: 'sub_grace', current_period_start: periodStart, current_period_end: FUTURE }).save()

      expect(await HyloProSubscription.groupProState(group.id, NOW)).to.equal('grace')
      expect((await HyloProSubscription.featuresForGroup(group.id, NOW)).designedViews).to.be.true
      expect((await HyloProSubscription.billingForGroup(group.id, NOW)).features.designedViews).to.be.true

      const lapsedAt = new Date(periodStart.getTime() + 7 * DAY)
      expect(await HyloProSubscription.groupProState(group.id, lapsedAt)).to.equal('lapsed')
      expect(on(await HyloProSubscription.featuresForGroup(group.id, lapsedAt))).to.deep.equal([])
      const lapsedBilling = await HyloProSubscription.billingForGroup(group.id, lapsedAt)
      expect(lapsedBilling).to.include({ state: 'lapsed', tier: null })
      expect(on(lapsedBilling.features)).to.deep.equal([])
    })

    it('fails loudly on an unregistered feature key, so a typo in a gate is not a silent lockout', async () => {
      await expect(group.hasProFeature('groupTheme')).to.be.rejectedWith(/Unknown Hylo Pro feature: groupTheme/)
    })
  })
})
