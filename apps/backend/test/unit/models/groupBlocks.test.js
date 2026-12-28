/* eslint-disable no-unused-expressions */
/* global StripeController */
import mock from 'mock-require'
import setup from '../../setup'
import factories from '../../setup/factories'
import { mockify, unspyify } from '../../setup/helpers'
import { addMember, joinGroup, removeMember, unblockMember } from '../../../api/graphql/mutations/group'
import { useInvitation as acceptInvitation } from '../../../api/graphql/mutations/invitation'
import { acceptJoinRequest, createJoinRequest } from '../../../api/graphql/mutations/join_request'
import { rejoinGroup } from '../../../api/graphql/mutations/membership'
import { convertProjectToSpace } from '../../../api/graphql/mutations/projectSpace'
import { convertSpaceToChildGroup, createSpace, joinSpace } from '../../../api/graphql/mutations/spaces'
import { grantContentAccess } from '../../../api/graphql/mutations/contentAccess'
import { grantCheckoutSessionAccess } from '../../../lib/grantCheckoutSessionAccess'
import { createRequestHandler } from '../../../api/graphql'

// stripe.test.js leaves this module loaded with a partial StripeService, so load it afresh
const { createStripeCheckoutSession, fulfillStripeCheckoutSession } = mock.reRequire('../../../api/graphql/mutations/stripe')

const JOINER_MESSAGE = "You can't join this group."
const STEWARD_MESSAGE = 'This person is blocked. Remove the block first.'

async function rejection (promise) {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('Expected a rejection')
}

async function expectBlocked (promise, { message = JOINER_MESSAGE, code = 'BLOCKED_FROM_GROUP' } = {}) {
  const error = await rejection(promise)
  expect(error.message).to.equal(message)
  expect(error.extensions?.code).to.equal(code)
}

const expectStewardTold = promise => expectBlocked(promise, { message: STEWARD_MESSAGE, code: 'MEMBER_BLOCKED' })

describe('blocking a removed member', () => {
  let steward, member, group, stripe, originalStripe, originalCheckout, jobs, messages, savedEnv

  const membershipOf = (user, inGroup) =>
    GroupMembership.forPair(user, inGroup, { includeInactive: true }).fetch()

  const block = (user = member, fromGroup = group) => removeMember(steward.id, user.id, fromGroup.id, null, { block: true })

  const makeSpace = attrs => factories.group({
    type: 'space', parent_id: group.id, accessibility: Group.Accessibility.OPEN, status: Group.Status.PUBLISHED, ...attrs
  }).save()

  before(() => setup.clearDb())

  beforeEach(async () => {
    savedEnv = process.env.HYLO_ADMINS
    process.env.HYLO_ADMINS = '901'
    jobs = []
    messages = []
    mockify(Queue, 'classMethod', async (className, methodName, data, delay) => { jobs.push({ className, methodName, data, delay }) })
    mockify(MessagingService, 'sendMessageFromAxolotl', async (userIds, text) => { messages.push({ userIds, text }) })
    stripe = new (require('stripe'))('sk_test')
    originalStripe = stripe.subscriptions
    originalCheckout = stripe.checkout

    steward = await factories.user({ name: 'Sam Steward' }).save()
    member = await factories.user({ name: 'Blake Member' }).save()
    group = await factories.group({ accessibility: Group.Accessibility.OPEN }).save()
    await steward.joinGroup(group, { assignAdministrator: true })
    await member.joinGroup(group)
  })

  afterEach(() => {
    if (savedEnv === undefined) delete process.env.HYLO_ADMINS
    else process.env.HYLO_ADMINS = savedEnv
    unspyify(Queue, 'classMethod')
    unspyify(MessagingService, 'sendMessageFromAxolotl')
    stripe.subscriptions = originalStripe
    stripe.checkout = originalCheckout
  })

  after(() => setup.clearDb())

  describe('removeMember', () => {
    it('writes the block in the same update that deactivates the membership', async () => {
      const updates = []
      const listener = ({ sql, bindings }) => {
        if (/^update "group_memberships"/.test(sql)) updates.push(JSON.stringify(bindings))
      }
      bookshelf.knex.on('query', listener)
      try {
        await block()
      } finally {
        bookshelf.knex.removeListener('query', listener)
      }
      const blocking = updates.filter(bindings => bindings.includes('blocked'))
      expect(blocking).to.have.length(1)
      expect(JSON.parse(blocking[0])).to.include(false)

      const membership = await membershipOf(member, group)
      expect(membership.get('active')).to.equal(false)
      expect(membership.getSetting('blocked').byId).to.equal(String(steward.id))
      expect(new Date(membership.getSetting('blocked').at).getTime()).to.be.closeTo(Date.now(), 10000)
    })

    it('does not block by default, so the person can come back', async () => {
      await removeMember(steward.id, member.id, group.id)
      expect((await membershipOf(member, group)).isBlocked()).to.equal(false)
      expect(jobs.filter(job => job.className === 'ContentAccess')).to.have.length(0)
      await joinGroup(group.id, member.id, [])
      expect((await membershipOf(member, group)).get('active')).to.equal(true)
    })

    it('records the block when the person has just left', async () => {
      await member.leaveGroup(group)
      const count = (await Group.find(group.id)).get('num_members')
      await block()
      expect((await membershipOf(member, group)).isBlocked()).to.equal(true)
      expect((await Group.find(group.id)).get('num_members')).to.equal(count)
    })

    it('needs the Remove Members responsibility', async () => {
      const other = await factories.user().save()
      await other.joinGroup(group)
      await rejection(removeMember(other.id, member.id, group.id, null, { block: true }))
      expect((await membershipOf(member, group)).get('active')).to.equal(true)
    })

    it('refuses to block yourself, a stranger, or from a space', async () => {
      expect((await rejection(block(steward))).message).to.equal("You can't block yourself")
      expect((await rejection(block(await factories.user().save()))).message).to.match(/not a member/)
      const space = await makeSpace()
      await member.joinGroup(space)
      expect((await rejection(block(member, space))).message).to.match(/not from a space/)
      expect((await membershipOf(member, space)).get('active')).to.equal(true)
    })
  })

  describe('joining while blocked', () => {
    beforeEach(() => block())

    afterEach(async () => {
      const membership = await membershipOf(member, group)
      expect(membership.get('active')).to.equal(false)
      expect(membership.isBlocked()).to.equal(true)
    })

    it('refuses an open join', () => expectBlocked(joinGroup(group.id, member.id, [])))

    it('refuses an invite link', async () => {
      await group.save({ accessibility: Group.Accessibility.RESTRICTED }, { patch: true })
      const link = await GroupInviteLink.createForGroup(group.id, { userId: steward.id, grantAccess: true, accessCode: 'BlockLnk01' })
      await expectBlocked(joinGroup(group.id, member.id, [], link.get('access_code')))
      expect(await acceptInvitation(member.id, null, link.get('access_code')))
        .to.deep.equal({ error: JOINER_MESSAGE, errorCode: 'BLOCKED_FROM_GROUP' })
    })

    it('refuses an email invitation and leaves it unused', async () => {
      const invitation = await factories.invitation({ group_id: group.id, invited_by_id: steward.id, email: member.get('email') }).save()
      await expectBlocked(joinGroup(group.id, member.id, [], null, invitation.get('token')))
      expect(await acceptInvitation(member.id, invitation.get('token')))
        .to.deep.equal({ error: JOINER_MESSAGE, errorCode: 'BLOCKED_FROM_GROUP' })
      expect((await Invitation.where({ id: invitation.id }).fetch()).isUsed()).to.not.be.ok
    })

    it('refuses a join request without creating one', async () => {
      await expectBlocked(createJoinRequest(member.id, group.id))
      expect(await JoinRequest.where({ user_id: member.id, group_id: group.id }).fetch()).to.not.exist
    })

    it('tells a steward who accepts an old join request, and leaves it pending', async () => {
      const request = await JoinRequest.forge({ user_id: member.id, group_id: group.id, status: 0, created_at: new Date() }).save()
      await expectStewardTold(acceptJoinRequest(steward.id, request.id))
      expect((await JoinRequest.find(request.id)).get('status')).to.equal(JoinRequest.STATUS.Pending)
    })

    it('tells a steward who adds the person', () => expectStewardTold(addMember(member.id, group.id)))

    it('refuses a rejoin with paid access that is still valid', async () => {
      await group.save({ paywall: true }, { patch: true })
      await ContentAccess.grantAccess({ userId: member.id, grantedByGroupId: group.id, groupId: group.id })
      await expectBlocked(rejoinGroup(member.id, group.id))
    })

    it('refuses ensureMembership', () => expectBlocked(GroupMembership.ensureMembership(member.id, group.id)))

    it('refuses a content access grant before recording it', async () => {
      const space = await makeSpace()
      for (const groupId of [group.id, space.id]) {
        await expectStewardTold(grantContentAccess(steward.id, { userId: member.id, grantedByGroupId: group.id, groupId }))
      }
      expect(await ContentAccess.where({ user_id: member.id }).fetch()).to.not.exist
    })

    it('covers the spaces of the group, whether or not the person was in them', async () => {
      const space = await makeSpace()
      await expectBlocked(member.joinGroup(space))
      await expectBlocked(createJoinRequest(member.id, space.id))
      // joinSpace asks for parent membership first
      expect((await rejection(joinSpace(member.id, space.id))).message).to.match(/member of the parent group/)
      expect(await membershipOf(member, space)).to.not.exist
    })

    it('refuses track enrolment and funding rounds', async () => {
      const trackSpace = await makeSpace()
      const track = await Track.forge({ created_at: new Date(), group_id: trackSpace.id }).save()
      await trackSpace.save({ track_id: track.id }, { patch: true })
      await expectBlocked(Track.enroll(track.id, member.id))
      expect(await membershipOf(member, trackSpace)).to.not.exist

      const roundSpace = await makeSpace()
      const round = await FundingRound.forge({ created_at: new Date(), group_id: roundSpace.id, voting_method: 'token_allocation_constant' }).save()
      await roundSpace.save({ funding_round_id: round.id }, { patch: true })
      await expectBlocked(FundingRound.join(round.id, member.id))
      expect(await membershipOf(member, roundSpace)).to.not.exist
    })

    it('leaves blocked people out of bulk adds', async () => {
      const other = await factories.user().save()
      await other.joinGroup(group)
      const space = await makeSpace({ settings: { auto_add_members: true } })
      await Group.addEligibleMembersToSpace({ spaceId: space.id, userIds: [member.id, other.id] })
      expect(await membershipOf(member, space)).to.not.exist
      expect((await membershipOf(other, space)).get('active')).to.equal(true)

      const another = await makeSpace()
      const added = await another.addMembers([member.id, other.id], { assignAdministrator: true }, { skipBlocked: true })
      expect(added.map(m => m.get('user_id'))).to.deep.equal([other.id])
      expect((await Group.find(another.id)).get('num_members')).to.equal(1)
    })

    it('does not reactivate a blocked row in a bulk add', async () => {
      expect(await group.addMembers([member.id], {}, { skipBlocked: true })).to.deep.equal([])
    })

    it('does not affect other groups', async () => {
      const elsewhere = await factories.group({ accessibility: Group.Accessibility.OPEN }).save()
      await joinGroup(elsewhere.id, member.id, [])
      expect((await membershipOf(member, elsewhere)).get('active')).to.equal(true)
    })
  })

  it('lets nobody blocked in through createSpace, a project conversion or a space conversion', async () => {
    const project = await factories.post({ type: 'project', user_id: steward.id }).save()
    await project.groups().attach(group.id)
    const projectRole = await ProjectRole.forge({ name: 'Member', post_id: project.id }).save()
    const other = await factories.user().save()
    await other.joinGroup(group)
    for (const user of [member, other]) {
      await PostUser.forge({ post_id: project.id, user_id: user.id, project_role_id: projectRole.id, active: true }).save()
    }
    await block()
    const projectSpace = await convertProjectToSpace(steward.id, { postId: project.id, groupId: group.id })
    expect(await membershipOf(member, projectSpace)).to.not.exist
    expect((await membershipOf(other, projectSpace)).get('active')).to.equal(true)

    expect((await rejection(createSpace(member.id, { parentGroupId: group.id, name: 'Nope' }))).message).to.match(/permission/)

    const space = await makeSpace()
    await convertSpaceToChildGroup(steward.id, space.id)
    expect(await membershipOf(member, space)).to.not.exist
  })

  describe('unblocking', () => {
    it('lets the person join again without re-adding them', async () => {
      await block()
      await unblockMember(steward.id, group.id, member.id)
      const membership = await membershipOf(member, group)
      expect(membership.isBlocked()).to.equal(false)
      expect(membership.get('active')).to.equal(false)
      await joinGroup(group.id, member.id, [])
      expect((await membershipOf(member, group)).get('active')).to.equal(true)
    })

    it('needs the Remove Members responsibility', async () => {
      const other = await factories.user().save()
      await other.joinGroup(group)
      await block()
      await rejection(unblockMember(other.id, group.id, member.id))
      expect(await GroupMembership.isBlocked(member.id, group.id)).to.equal(true)
    })
  })

  it('lists blocked people only for those who can remove members', async () => {
    const other = await factories.user().save()
    await other.joinGroup(group)
    await block()
    const query = async user => {
      const req = factories.mock.request()
      req.url = '/noo/graphql'
      req.method = 'POST'
      req.headers = { 'Content-Type': 'application/json' }
      req.session = { userId: user.id }
      const { executionResult } = await createRequestHandler().inject({
        document: `{ group(id: "${group.id}") { blockedMembers { id person { id name } blockedAt blockedBy { id } } } }`,
        serverContext: { req, res: factories.mock.response() }
      })
      expect(executionResult.errors).to.equal(undefined)
      return executionResult.data.group.blockedMembers
    }
    const [entry, ...rest] = await query(steward)
    expect(rest).to.have.length(0)
    expect(entry.person).to.deep.equal({ id: member.id, name: 'Blake Member' })
    expect(entry.blockedBy.id).to.equal(steward.id)
    expect(entry.blockedAt).to.be.ok
    expect(await query(other)).to.deep.equal([])
  })

  describe('payments', () => {
    let offering, account, cancelled, statuses, failing

    const buy = (userId, attrs) => ContentAccess.recordPurchase({
      userId, grantedByGroupId: group.id, groupId: group.id, productId: offering.id, sessionId: 'cs_1', stripeSubscriptionId: 'sub_1', ...attrs
    })
    const makeOffering = (forGroup, attrs) => StripeProduct.forge({
      group_id: forGroup.id,
      stripe_product_id: `prod_${forGroup.id}`,
      stripe_price_id: `price_${forGroup.id}`,
      name: 'Supporter plan',
      description: '',
      price_in_cents: 1000,
      currency: 'usd',
      renewal_policy: 'automatic',
      duration: 'month',
      ...attrs
    }).save()
    const cancellationJobs = () => jobs.filter(job => job.methodName === 'cancelSubscriptionsAfterBlock')
    const runCancellation = async () => {
      const [job] = cancellationJobs()
      jobs = jobs.filter(other => other !== job)
      // As the worker gets it: through JSON, and called without `this`
      const run = ContentAccess.cancelSubscriptionsAfterBlock
      await run(JSON.parse(JSON.stringify(job.data)))
    }

    beforeEach(async () => {
      await bookshelf.knex('content_access').del()
      account = await StripeAccount.forge({ stripe_account_external_id: `acct_${group.id}` }).save()
      await group.save({ stripe_account_id: account.id }, { patch: true })
      offering = await makeOffering(group)
      cancelled = []
      statuses = {}
      failing = false
      stripe.subscriptions = {
        retrieve: async id => ({ id, status: statuses[id] || 'active' }),
        cancel: async (id, params, options) => {
          if (failing) throw new Error('Stripe is down')
          cancelled.push({ id, params, account: options.stripeAccount })
          statuses[id] = 'canceled'
          return { id, status: 'canceled' }
        }
      }
    })

    it('cancels each subscription to this group once, without a refund', async () => {
      await buy(member.id)
      await buy(member.id, { trackId: null, metadata: { second: true } })
      const oneTime = await buy(member.id, { sessionId: 'cs_2', stripeSubscriptionId: null })
      const otherGroup = await factories.group().save()
      const elsewhere = await ContentAccess.recordPurchase({
        userId: member.id, grantedByGroupId: otherGroup.id, groupId: otherGroup.id, sessionId: 'cs_3', stripeSubscriptionId: 'sub_other'
      })
      const someoneElse = await buy(steward.id, { sessionId: 'cs_4', stripeSubscriptionId: 'sub_steward' })

      await block()
      expect(cancelled).to.have.length(0) // Stripe isn't called while the steward waits
      await runCancellation()

      expect(cancelled).to.deep.equal([{ id: 'sub_1', params: {}, account: `acct_${group.id}` }])
      const records = await ContentAccess.findBySubscriptionId('sub_1')
      expect(records.map(r => r.get('status'))).to.deep.equal(['revoked', 'revoked'])
      records.forEach(r => {
        expect(r.get('metadata').subscriptionCancelled).to.equal(true)
        expect(String(r.get('metadata').revokedBy)).to.equal(String(steward.id))
      })
      for (const untouched of [oneTime, elsewhere, someoneElse]) {
        expect((await untouched.refresh()).get('status')).to.equal('active')
      }
      expect(messages).to.have.length(0)
      expect(cancellationJobs()).to.have.length(0)
    })

    it('also cancels a subscription that revoking access failed to cancel', async () => {
      const access = await buy(member.id)
      failing = true
      await ContentAccess.revoke(access.id, steward.id)
      expect((await access.refresh()).get('metadata').subscriptionCancelled).to.equal(true)
      failing = false
      await block()
      await runCancellation()
      expect(cancelled.map(c => c.id)).to.deep.equal(['sub_1'])
    })

    it('blocks when Stripe fails, retries, then tells the Administrators', async () => {
      failing = true
      const access = await buy(member.id)
      await block()
      expect(await GroupMembership.isBlocked(member.id, group.id)).to.equal(true)

      await runCancellation()
      await runCancellation()
      expect(messages).to.have.length(0)
      await runCancellation()

      expect(cancellationJobs()).to.have.length(0)
      expect(messages).to.have.length(1)
      expect(messages[0].userIds).to.deep.equal([steward.id])
      expect(messages[0].text).to.include('Blake Member').and.include('sub_1').and.include('Supporter plan')
      await access.refresh()
      expect(access.get('status')).to.equal('revoked')
      expect(access.get('metadata').subscriptionCancelled).to.equal(undefined)
    })

    it('stops retrying once a retry works', async () => {
      failing = true
      await buy(member.id)
      await block()
      await runCancellation()
      failing = false
      await runCancellation()
      expect(cancelled).to.have.length(1)
      expect(cancellationJobs()).to.have.length(0)
      expect(messages).to.have.length(0)
    })

    it('treats a subscription that Stripe already cancelled as done', async () => {
      statuses.sub_1 = 'canceled'
      await buy(member.id)
      await block()
      await runCancellation()
      expect(cancelled).to.have.length(0)
      expect(messages).to.have.length(0)
    })

    it('blocks and still cancels when the queue is down', async () => {
      await buy(member.id)
      let refused = 0
      mockify(Queue, 'classMethod', async (className) => {
        if (className !== 'ContentAccess') return
        refused++
        throw new Error('Redis is down')
      })
      await block()
      for (let i = 0; i < 100 && cancelled.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 20))
      expect(refused).to.equal(1)
      expect(cancelled).to.have.length(1)
    })

    it('leaves a subscription bought after an unblock alone', async () => {
      await buy(member.id)
      await block()
      await unblockMember(steward.id, group.id, member.id)
      await new Promise(resolve => setTimeout(resolve, 5))
      await buy(member.id, { sessionId: 'cs_new', stripeSubscriptionId: 'sub_new' })
      await runCancellation()
      expect(cancelled.map(c => c.id)).to.deep.equal(['sub_1'])
    })

    it('refuses a checkout before payment, for the selling group and every group it opens', async () => {
      await block()
      await expectBlocked(createStripeCheckoutSession(member.id, { groupId: group.id, offeringId: offering.id }))

      const seller = await factories.group().save()
      const bundle = await makeOffering(seller, { access_grants: { groupIds: [seller.id, group.id] } })
      await expectBlocked(createStripeCheckoutSession(member.id, { groupId: seller.id, offeringId: bundle.id }))
    })

    describe('a checkout paid after the block', () => {
      let session

      beforeEach(async () => {
        const role = await GroupRole.forge({ group_id: group.id, name: 'Supporter', active: true }).save()
        await offering.save({ access_grants: { groupIds: [group.id], groupRoleIds: [role.id] } }, { patch: true })
        session = {
          id: 'cs_late',
          payment_status: 'paid',
          amount_total: 1000,
          currency: 'usd',
          subscription: 'sub_late',
          customer: 'cus_1',
          metadata: { userId: member.id, groupId: group.id, offeringId: offering.id }
        }
        stripe.checkout = { sessions: { ...stripe.checkout.sessions, retrieve: async () => session } }
        await block()
        jobs = []
      })

      it('lets the block win, cancels the subscription and asks for a refund once', async () => {
        const results = await Promise.all([grantCheckoutSessionAccess(session), grantCheckoutSessionAccess(session)])
        results.forEach(result => expect(result).to.deep.equal({ granted: false, reason: 'blocked', refundNeeded: true }))

        expect((await membershipOf(member, group)).get('active')).to.equal(false)
        expect(await MemberGroupRole.where({ user_id: member.id, group_id: group.id }).fetch()).to.not.exist
        const records = await ContentAccess.forStripeSession('cs_late')
        expect(records.map(r => r.get('status'))).to.deep.equal(['revoked'])

        expect(jobs.map(job => job.methodName).sort()).to.deep.equal(['cancelSubscriptionsAfterBlock', 'notifyPaymentAfterBlock'])
        const notify = ContentAccess.notifyPaymentAfterBlock
        await notify(jobs.find(job => job.methodName === 'notifyPaymentAfterBlock').data)
        expect(messages.map(m => m.userIds)).to.deep.equal([[steward.id], [901]])
        expect(messages[0].text).to.include('Blake Member').and.include('cs_late').and.include('refund')

        await runCancellation()
        expect(cancelled.map(c => c.id)).to.deep.equal(['sub_late'])
      })

      it('tells the buyer on the success page', async () => {
        const error = await rejection(fulfillStripeCheckoutSession(member.id, { sessionId: 'cs_late', offeringId: offering.id }))
        expect(error.message).to.equal(JOINER_MESSAGE)
        expect(error.extensions).to.deep.equal({ code: 'BLOCKED_FROM_GROUP', refundNeeded: true })
      })

      it('does not grant access from the subscription.created webhook either', async () => {
        await StripeController.handleSubscriptionCreated({
          data: { object: { id: 'sub_late', metadata: { userId: member.id, offeringId: offering.id }, current_period_start: 1, current_period_end: 2 } }
        })
        expect(await ContentAccess.where({ user_id: member.id }).fetch()).to.not.exist
        expect(await GroupMembership.hasActiveMembership(member, group)).to.equal(false)
      })
    })

    it('does not ask for a refund when a purchase from before the block is replayed', async () => {
      const access = await buy(member.id)
      await block()
      jobs = []
      const result = await grantCheckoutSessionAccess({
        id: 'cs_1', amount_total: 1000, metadata: { userId: member.id, groupId: group.id, offeringId: offering.id }
      })
      expect(result).to.deep.equal({ granted: false, reason: 'blocked', refundNeeded: false })
      expect(jobs).to.have.length(0)
      expect(await ContentAccess.where({ user_id: member.id }).count()).to.equal('1')
      expect(access.id).to.be.ok
    })

    it('does not bring revoked access back when a renewal arrives late', async () => {
      const access = await buy(member.id)
      await block()
      await runCancellation()
      stripe.subscriptions.retrieve = async id => ({ id, items: { data: [{ current_period_end: 4102444800 }] }, current_period_end: 4102444800 })
      await StripeController.handleInvoicePaid({
        data: { object: { id: 'in_1', subscription: 'sub_1', billing_reason: 'subscription_cycle', created: 1, amount_paid: 1000 } }
      })
      expect((await access.refresh()).get('status')).to.equal('revoked')
    })
  })
})
