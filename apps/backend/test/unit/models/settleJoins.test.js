/* eslint-disable no-unused-expressions */
import setup from '../../setup'
import factories from '../../setup/factories'
import { mockify, unspyify } from '../../setup/helpers'
import { assignAdministrator } from '../../setup/roleHelpers'
import { grantContentAccess } from '../../../api/graphql/mutations/contentAccess'
import { createFundingRound } from '../../../api/graphql/mutations/fundingRound'
import { rejoinGroup } from '../../../api/graphql/mutations/membership'
import { joinSpace } from '../../../api/graphql/mutations/spaces'
import { createTrack, enrollInTrack } from '../../../api/graphql/mutations/track'
import InvitationService from '../../../api/services/InvitationService'
import { correctParticipationCounters } from '../../../lib/correctParticipationCounters'
const { grantCheckoutSessionAccess } = require('../../../lib/grantCheckoutSessionAccess')

describe('joining a track or funding round space', () => {
  let admin, parent, jobs
  let n = 0

  beforeEach(async () => {
    jobs = []
    mockify(Queue, 'classMethod', (className, methodName, data) => {
      jobs.push({ className, methodName, data })
      return Promise.resolve()
    })
    admin = await factories.user().save()
    parent = await factories.group().save()
    await parent.addMembers([admin.id])
    await assignAdministrator(admin, parent)
  })

  afterEach(() => unspyify(Queue, 'classMethod'))
  after(() => setup.clearDb())

  async function createSpace (attrs = {}) {
    return factories.group({
      type: 'space',
      parent_id: parent.id,
      slug: `settle-joins-${Date.now()}-${++n}`,
      accessibility: Group.Accessibility.OPEN,
      status: Group.Status.PUBLISHED,
      ...attrs
    }).save()
  }

  async function createTrackSpace (attrs) {
    const space = await createSpace(attrs)
    const track = await createTrack(admin.id, { groupId: space.id })
    await space.refresh()
    return { space, track }
  }

  async function createRoundSpace () {
    const space = await createSpace()
    const round = await createFundingRound(admin.id, {
      groupId: space.id, votingMethod: 'token_allocation_constant', totalTokens: 10
    })
    await space.refresh()
    return { space, round }
  }

  async function createMember () {
    const user = await factories.user().save()
    await parent.addMembers([user.id])
    return user
  }

  const enrolledCount = async track => (await track.refresh()).get('num_people_enrolled')
  const participantCount = async round => (await round.refresh()).get('num_participants')
  const noticeJobs = () => jobs.filter(j => j.methodName === 'notifyStewardsOfEnrollment')

  /** Runs the queued steward notices and returns the activities they created for the admin. */
  async function deliverNotices (track) {
    for (const { data } of noticeJobs()) await Track.notifyStewardsOfEnrollment(data)
    return (await Activity.where({ track_id: track.id, reader_id: admin.id }).fetchAll()).models
  }

  async function sellSpace (space) {
    return StripeProduct.forge({
      group_id: parent.id,
      stripe_product_id: `prod_${space.id}`,
      stripe_price_id: `price_${space.id}`,
      name: 'Paid space',
      price_in_cents: 1000,
      currency: 'usd',
      publish_status: 'published',
      access_grants: { groupIds: [Number(space.id)] }
    }).save()
  }

  const checkoutSession = (user, offering) => ({
    id: `cs_${user.id}_${offering.id}`,
    amount_total: 1000,
    currency: 'usd',
    metadata: { userId: String(user.id), groupId: String(parent.id), offeringId: String(offering.id) }
  })

  const paths = {
    enroll: async (user, { track }) => enrollInTrack(user.id, track.id),
    purchase: async (user, { space }) => {
      const result = await grantCheckoutSessionAccess(checkoutSession(user, await sellSpace(space)))
      expect(result.granted).to.equal(true)
    },
    'steward-granted access': (user, { space }) => grantContentAccess(admin.id, {
      userId: user.id, grantedByGroupId: parent.id, groupId: space.id, reason: 'Comp'
    }),
    'Join Space': (user, { space }) => joinSpace(user.id, space.id),
    'join link': async (user, { space }) => InvitationService.use(user.id, null, space.get('access_code')),
    'email invitation': async (user, { space }) => {
      const invitation = await Invitation.create({
        userId: admin.id, groupId: space.id, email: user.get('email')
      })
      await InvitationService.use(user.id, invitation.get('token'))
    },
    'join request': async (user, { space }) => {
      const request = await JoinRequest.create({ userId: user.id, groupId: space.id })
      await request.accept(admin.id)
    }
  }

  for (const [name, join] of Object.entries(paths)) {
    it(`counts and notifies once: ${name}`, async () => {
      const { space, track } = await createTrackSpace({ access_code: `code${Date.now()}${n}` })
      const user = await createMember()

      await join(user, { space, track })

      expect(!!(await GroupMembership.forPair(user, space).fetch())).to.equal(true)
      expect(await enrolledCount(track)).to.equal(1)
      const notices = await deliverNotices(track)
      expect(notices.length).to.equal(1)
      expect(String(notices[0].get('actor_id'))).to.equal(String(user.id))
      expect(String(notices[0].get('group_id'))).to.equal(String(parent.id))
      expect(notices[0].get('meta').reasons).to.deep.equal(['trackEnrollment'])
    })
  }

  it('counts everyone the automatic add brings in, without notifying stewards', async () => {
    const { space, track } = await createTrackSpace({ settings: { auto_add_members: true } })
    await createMember()
    await createMember()

    await Group.addEligibleMembersToSpace({ spaceId: space.id })

    expect(await enrolledCount(track)).to.equal(3) // the admin is a member of the parent too
    expect(noticeJobs()).to.deep.equal([])
  })

  it('counts everyone when access is granted to all members, without notifying stewards', async () => {
    const { space, track } = await createTrackSpace()
    await createMember()

    await grantContentAccess(admin.id, {
      grantedByGroupId: parent.id, groupId: space.id, grantToAllMembers: true, reason: 'Comp'
    })

    expect(await enrolledCount(track)).to.equal(2)
    expect(noticeJobs()).to.deep.equal([])
  })

  it('counts a funding round participant once on join and on purchase', async () => {
    const { space, round } = await createRoundSpace()
    expect(await participantCount(round)).to.equal(1) // the creator

    await FundingRound.join(round.id, (await createMember()).id)
    expect(await participantCount(round)).to.equal(2)

    await grantCheckoutSessionAccess(checkoutSession(await createMember(), await sellSpace(space)))
    expect(await participantCount(round)).to.equal(3)
  })

  it('counts members who were in the space before it became a track or round space', async () => {
    const trackSpace = await createSpace()
    await trackSpace.addMembers([admin.id])
    const track = await createTrack(admin.id, { groupId: trackSpace.id })
    expect(track.get('num_people_enrolled')).to.equal(1)

    const roundSpace = await createSpace()
    await roundSpace.addMembers([admin.id, (await createMember()).id])
    const round = await createFundingRound(admin.id, {
      groupId: roundSpace.id, votingMethod: 'token_allocation_constant', totalTokens: 10
    })
    expect(round.get('num_participants')).to.equal(2)
  })

  it('does not count or notify again for someone already in the space', async () => {
    const { space, track } = await createTrackSpace()
    const user = await createMember()
    await enrollInTrack(user.id, track.id)
    const joinedAt = (await GroupMembership.forPair(user, space).fetch()).get('created_at')

    await enrollInTrack(user.id, track.id)
    await space.addMembers([user.id])
    await grantCheckoutSessionAccess(checkoutSession(user, await sellSpace(space)))

    expect(await enrolledCount(track)).to.equal(1)
    expect(noticeJobs().length).to.equal(1)
    expect((await GroupMembership.forPair(user, space).fetch()).get('created_at').getTime()).to.equal(joinedAt.getTime())
  })

  for (const name of ['enroll', 'purchase', 'Join Space', 'rejoin with retained access']) {
    it(`starts afresh when someone returns: ${name}`, async () => {
      const { space, track } = await createTrackSpace()
      const user = await createMember()
      await enrollInTrack(user.id, track.id)
      await space.removeMembers([user.id])
      expect(await enrolledCount(track)).to.equal(0)
      const longAgo = new Date('2020-01-01T00:00:00Z')
      await bookshelf.knex('group_memberships').where({ group_id: space.id, user_id: user.id })
        .update({ created_at: longAgo, settings: { completedAt: longAgo.toISOString(), leftSpace: true } })

      if (name === 'rejoin with retained access') {
        await space.save({ paywall: true }, { patch: true })
        await bookshelf.knex('user_scopes').insert({
          user_id: user.id, scope: `group:${space.id}`, source_kind: 'grant', source_id: 1, created_at: new Date(), updated_at: new Date()
        })
        await rejoinGroup(user.id, space.id)
      } else {
        await paths[name](user, { space, track })
      }

      expect(await enrolledCount(track)).to.equal(1)
      expect(noticeJobs().length).to.equal(2)
      const membership = await GroupMembership.forPair(user, space).fetch()
      expect(membership.get('created_at').getTime()).to.be.above(Date.now() - 60000)
      expect(membership.getSetting('completedAt')).to.be.undefined
    })
  }

  it('counts a return once when two calls bring the same person back at the same time', async () => {
    const { space, track } = await createTrackSpace()
    const user = await createMember()
    await space.addMembers([user.id])
    await space.removeMembers([user.id])
    jobs = []

    // The first call has reactivated them but not committed when the second starts
    const second = await Group.find(space.id)
    let secondCall
    await bookshelf.transaction(async transacting => {
      await space.addMembers([user.id], {}, { transacting })
      secondCall = second.addMembers([user.id])
      await waitForBlockedQuery()
    })
    await secondCall

    expect(await enrolledCount(track)).to.equal(1)
    expect(noticeJobs().length).to.equal(1)
  })

  async function waitForBlockedQuery () {
    for (let i = 0; i < 400; i++) {
      const { rows } = await bookshelf.knex.raw(
        'select 1 from pg_locks where not granted and pid in (select pid from pg_stat_activity where datname = current_database())')
      if (rows.length > 0) return
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    throw new Error('The second call never waited for the first')
  }

  describe('when settling fails', () => {
    let failures

    beforeEach(() => {
      failures = 0
      // Real database error, so that it would abort a surrounding transaction
      const original = Group.prototype.participationCounters
      mockify(Group.prototype, 'participationCounters', function () {
        const counters = original.call(this)
        return counters.map(c => {
          failures++
          return { ...c, column: 'no_such_column' }
        })
      })
      mockify(console, 'error', () => {})
    })

    afterEach(() => {
      unspyify(Group.prototype, 'participationCounters')
      unspyify(console, 'error')
    })

    it('still completes a purchase', async () => {
      const space = await createSpace()
      const track = await Track.forge({ group_id: space.id }).save()
      await space.save({ track_id: track.id }, { patch: true })
      const user = await createMember()

      const result = await grantCheckoutSessionAccess(checkoutSession(user, await sellSpace(space)))

      expect(failures).to.be.above(0)
      expect(await enrolledCount(track)).to.equal(0) // the count really was lost
      expect(result.accessRecords.length).to.be.above(0)
      expect(await GroupMembership.forPair(user, space).fetch()).to.exist
      expect(noticeJobs().length).to.equal(1)
    })

    it('keeps the join when the caller has its own transaction', async () => {
      const space = await createSpace()
      const track = await Track.forge({ group_id: space.id }).save()
      await space.save({ track_id: track.id }, { patch: true })
      const user = await createMember()

      await Track.enroll(track.id, user.id)

      expect(failures).to.be.above(0)
      expect(await GroupMembership.forPair(user, space).fetch()).to.exist
      expect(await enrolledCount(track)).to.equal(0)
    })

    it('does not wait for or fail on the queue', async () => {
      const { space } = await createTrackSpaceWithRealCounters()
      const user = await createMember()
      unspyify(Queue, 'classMethod')
      mockify(Queue, 'classMethod', (className, methodName) => {
        if (methodName === 'notifyStewardsOfEnrollment') return Promise.reject(new Error('queue down'))
        return Promise.resolve()
      })
      await space.addMembers([user.id])
      expect(await GroupMembership.forPair(user, space).fetch()).to.exist
    })

    async function createTrackSpaceWithRealCounters () {
      unspyify(Group.prototype, 'participationCounters')
      return createTrackSpace()
    }
  })

  it('does not notify about someone who is no longer in the space', async () => {
    const { space, track } = await createTrackSpace()
    const user = await createMember()
    await enrollInTrack(user.id, track.id)
    await space.removeMembers([user.id])
    expect((await deliverNotices(track)).length).to.equal(0)
  })

  describe('correctParticipationCounters', () => {
    it('reports in a dry run, corrects with apply, and has nothing to do the second time', async () => {
      const { space, track } = await createTrackSpace()
      const { round } = await createRoundSpace()
      const left = await createMember()
      await space.addMembers([(await createMember()).id, (await createMember()).id, left.id])
      await space.removeMembers([left.id])
      await track.save({ num_people_enrolled: 0 }, { patch: true })
      await round.save({ num_participants: null }, { patch: true })
      const own = changes => changes.filter(c =>
        (c.table === 'tracks' && c.id === String(track.id)) || (c.table === 'funding_rounds' && c.id === String(round.id))
      ).map(({ table, from, to }) => ({ table, from, to }))
      const expected = [{ table: 'tracks', from: 0, to: 2 }, { table: 'funding_rounds', from: null, to: 1 }]

      expect(own(await correctParticipationCounters(bookshelf.knex))).to.deep.equal(expected)
      expect(await enrolledCount(track)).to.equal(0)

      expect(own(await correctParticipationCounters(bookshelf.knex, { apply: true }))).to.deep.equal(expected)
      expect(await enrolledCount(track)).to.equal(2)
      expect(await participantCount(round)).to.equal(1)

      expect(await correctParticipationCounters(bookshelf.knex, { apply: true })).to.deep.equal([])
    })
  })
})
