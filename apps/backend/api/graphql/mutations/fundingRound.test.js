/* eslint-disable no-unused-expressions */
import '../../../test/setup'
import factories from '../../../test/setup/factories'
import { joinEventProperties, latestJoinEvent, mockify, unspyify } from '../../../test/setup/helpers'
import { assignAdministrator } from '../../../test/setup/roleHelpers'
import {
  createFundingRound,
  updateFundingRound,
  deleteFundingRound,
  joinFundingRound,
  leaveFundingRound,
  doPhaseTransition,
  allocateTokensToSubmission
} from './fundingRound'
import { joinSpace } from './spaces'

const MEMBER_ROLE_ERROR = 'The All Members role cannot be edited, assigned or used as a requirement'

/** Save a funding round and put lifecycle on the space group.status. */
async function saveRound (attrs) {
  const status = attrs.phase
  const rest = { ...attrs }
  delete rest.phase
  delete rest.published_at
  delete rest.title
  delete rest.description
  delete rest.banner_url
  const round = await new FundingRound(rest).save()
  if (status && rest.group_id) {
    const space = await Group.find(rest.group_id)
    if (space) await space.save({ status }, { patch: true })
  }
  return round
}

/** Patch round attrs; phase is written to the space group. */
async function patchRound (round, attrs) {
  const status = attrs.phase
  const rest = { ...attrs }
  delete rest.phase
  delete rest.published_at
  delete rest.title
  delete rest.description
  delete rest.banner_url
  if (Object.keys(rest).length) await round.save(rest, { patch: true })
  if (status) {
    const space = await Group.find(round.get('group_id'))
    if (space) await space.save({ status }, { patch: true })
  }
  return round
}

describe('createFundingRound', () => {
  let user, moderatorUser, group

  beforeEach(async function () {
    user = factories.user()
    moderatorUser = factories.user()
    group = factories.group()
    await Promise.all([user.save(), moderatorUser.save(), group.save()])
    await assignAdministrator(moderatorUser, group)
  })

  it('creates a funding round with required fields', async () => {
    const data = {
      title: 'Community Grants 2024',
      groupId: group.id,
      votingMethod: 'token_allocation_constant',
      totalTokens: 100,
      description: 'A round for community projects',
      criteria: 'Must benefit the community'
    }

    const round = await createFundingRound(moderatorUser.id, data)
    expect(round).to.exist
    expect(round.get('group_id')).to.equal(group.id)
    expect(round.get('allow_late_joiners')).to.not.be.true
    expect(round.get('min_token_allocation')).to.equal(0)
    expect(round.get('max_token_allocation')).to.equal(1)
  })

  it('saves allowLateJoiners when voting method is token_allocation_constant', async () => {
    const data = {
      title: 'Late Joiner Round',
      groupId: group.id,
      votingMethod: 'token_allocation_constant',
      totalTokens: 100,
      allowLateJoiners: true
    }

    const round = await createFundingRound(moderatorUser.id, data)
    expect(round.get('allow_late_joiners')).to.be.true
  })

  it('forces allowLateJoiners off when voting method is token_allocation_divide', async () => {
    const data = {
      title: 'Divide Round',
      groupId: group.id,
      votingMethod: 'token_allocation_divide',
      totalTokens: 100,
      allowLateJoiners: true
    }

    const round = await createFundingRound(moderatorUser.id, data)
    expect(round.get('allow_late_joiners')).to.be.false
  })

  it('throws error when groupId is missing', async () => {
    const data = { title: 'Test Round', votingMethod: 'token_allocation_constant', totalTokens: 100 }

    try {
      await createFundingRound(moderatorUser.id, data)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/groupId is required/)
    }
  })

  it('throws error when group does not exist', async () => {
    const data = { title: 'Test Round', groupId: 999999, votingMethod: 'token_allocation_constant', totalTokens: 100 }

    try {
      await createFundingRound(moderatorUser.id, data)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/Invalid group/)
    }
  })

  it('throws error when user does not have permission', async () => {
    const data = { title: 'Test Round', groupId: group.id, votingMethod: 'token_allocation_constant', totalTokens: 100 }

    try {
      await createFundingRound(user.id, data)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/You do not have permission to create funding rounds/)
    }
  })

  it('creates a funding round with date fields', async () => {
    const submissionsOpenAt = new Date('2024-01-15').getTime()
    const data = {
      title: 'Test Round',
      groupId: group.id,
      votingMethod: 'token_allocation_constant',
      totalTokens: 100,
      submissionsOpenAt: submissionsOpenAt.toString()
    }

    const round = await createFundingRound(moderatorUser.id, data)
    expect(round.get('submissions_open_at')).to.be.an.instanceof(Date)
  })

  it('creates a funding round with role restrictions', async () => {
    const administrator = await GroupRole.findSystemRole(group.id, 'Administrator')
    const moderator = await GroupRole.findSystemRole(group.id, 'Moderator')
    const submitterRoles = [{ id: administrator.id }]
    const voterRoles = [{ id: moderator.id }]
    const data = {
      title: 'Test Round',
      groupId: group.id,
      votingMethod: 'token_allocation_constant',
      totalTokens: 100,
      submitterRoles,
      voterRoles
    }

    const round = await createFundingRound(moderatorUser.id, data)
    const storedSubmitterRoles = round.get('submitter_roles')
    const storedVoterRoles = round.get('voter_roles')
    // The roles are stored as JSON strings, so parse them if they're strings
    const parsedSubmitterRoles = typeof storedSubmitterRoles === 'string' ? JSON.parse(storedSubmitterRoles) : storedSubmitterRoles
    const parsedVoterRoles = typeof storedVoterRoles === 'string' ? JSON.parse(storedVoterRoles) : storedVoterRoles
    expect(parsedSubmitterRoles).to.deep.equal(submitterRoles)
    expect(parsedVoterRoles).to.deep.equal(voterRoles)
  })

  it('rejects the Member role as a submitter or voter role', async () => {
    const memberRole = await GroupRole.findAllMembersRole(group.id)
    const data = {
      title: 'Member Round',
      groupId: group.id,
      votingMethod: 'token_allocation_constant',
      totalTokens: 100
    }
    const countRounds = async () => Number((await bookshelf.knex('funding_rounds').count('id as count').first()).count)
    const before = await countRounds()

    await expect(createFundingRound(moderatorUser.id, { ...data, submitterRoles: [{ id: memberRole.id }] }))
      .to.be.rejectedWith(MEMBER_ROLE_ERROR)
    await expect(createFundingRound(moderatorUser.id, { ...data, voterRoles: [{ id: String(memberRole.id) }] }))
      .to.be.rejectedWith(MEMBER_ROLE_ERROR)
    expect(await countRounds()).to.equal(before)
  })
})

describe('updateFundingRound', () => {
  let user, moderatorUser, group, round

  beforeEach(async function () {
    user = factories.user()
    moderatorUser = factories.user()
    group = factories.group()
    await Promise.all([user.save(), moderatorUser.save(), group.save()])
    await assignAdministrator(moderatorUser, group)

    // Create a funding round
    round = await saveRound({
      title: 'Original Title',
      group_id: group.id,
      phase: FundingRound.PHASES.DRAFT,
      voting_method: 'token_allocation_constant'
    })
  })

  it('updates a funding round criteria', async () => {
    const data = { criteria: 'Updated criteria' }

    const updatedRound = await updateFundingRound(moderatorUser.id, round.id, data)
    expect(updatedRound.get('criteria')).to.equal('Updated criteria')
  })

  it('updates funding round dates', async () => {
    const submissionsOpenAt = new Date('2024-01-15').getTime()
    const data = { submissionsOpenAt: submissionsOpenAt.toString() }

    const updatedRound = await updateFundingRound(moderatorUser.id, round.id, data)
    expect(updatedRound.get('submissions_open_at')).to.be.an.instanceof(Date)
  })

  it('updates role restrictions', async () => {
    const administrator = await GroupRole.findSystemRole(group.id, 'Administrator')
    const moderator = await GroupRole.findSystemRole(group.id, 'Moderator')
    const submitterRoles = [{ id: administrator.id }]
    const voterRoles = [{ id: moderator.id }]
    const data = { submitterRoles, voterRoles }

    const updatedRound = await updateFundingRound(moderatorUser.id, round.id, data)
    const storedSubmitterRoles = updatedRound.get('submitter_roles')
    const storedVoterRoles = updatedRound.get('voter_roles')
    const parsedSubmitterRoles = typeof storedSubmitterRoles === 'string' ? JSON.parse(storedSubmitterRoles) : storedSubmitterRoles
    const parsedVoterRoles = typeof storedVoterRoles === 'string' ? JSON.parse(storedVoterRoles) : storedVoterRoles
    expect(parsedSubmitterRoles).to.deep.equal(submitterRoles)
    expect(parsedVoterRoles).to.deep.equal(voterRoles)
  })

  it('rejects the Member role in role restrictions', async () => {
    const memberRole = await GroupRole.findAllMembersRole(group.id)
    const moderator = await GroupRole.findSystemRole(group.id, 'Moderator')

    await expect(updateFundingRound(moderatorUser.id, round.id, { voterRoles: [{ id: moderator.id }, { id: memberRole.id }] }))
      .to.be.rejectedWith(MEMBER_ROLE_ERROR)

    await round.refresh()
    const stored = round.get('voter_roles')
    const parsed = typeof stored === 'string' ? JSON.parse(stored) : (stored || [])
    expect(parsed).to.deep.equal([])
  })

  describe('with queued notifications', () => {
    let queued

    beforeEach(() => {
      queued = []
      mockify(Queue, 'classMethod', (model, method, data) => {
        if (method === 'sendPhaseTransitionNotifications') queued.push(data)
        return Promise.resolve()
      })
    })

    afterEach(() => unspyify(Queue, 'classMethod'))

    it('queues the phase email after the update is saved', async () => {
      await patchRound(round, { phase: FundingRound.PHASES.SUBMISSIONS, submissions_open_at: new Date(Date.now() - 10000) })

      await updateFundingRound(moderatorUser.id, round.id, { submissionsCloseAt: new Date(Date.now() - 1000) })

      expect(await (await FundingRound.find(round.id)).spaceStatus()).to.equal(FundingRound.PHASES.DISCUSSION)
      expect(queued).to.deep.equal([{ roundId: round.id, phase: FundingRound.PHASES.DISCUSSION }])
    })

    it('saves nothing and sends no email when the update would open voting with nobody able to vote', async () => {
      const moderator = await GroupRole.findSystemRole(group.id, 'Moderator')
      await patchRound(round, {
        phase: FundingRound.PHASES.DISCUSSION,
        submissions_open_at: new Date(Date.now() - 20000),
        submissions_close_at: new Date(Date.now() - 10000),
        total_tokens: 100,
        voter_roles: [{ id: moderator.id }]
      })

      await expect(updateFundingRound(moderatorUser.id, round.id, { votingOpensAt: new Date(Date.now() - 1000) }))
        .to.be.rejectedWith(/No users with required voter roles/)

      const reloaded = await FundingRound.find(round.id)
      expect(reloaded.get('voting_opens_at')).to.be.null
      expect(await reloaded.spaceStatus()).to.equal(FundingRound.PHASES.DISCUSSION)
      expect(queued).to.have.length(0)
    })
  })

  it('throws error when round does not exist', async () => {
    const data = { title: 'Updated Title' }

    try {
      await updateFundingRound(moderatorUser.id, 999999, data)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/FundingRound not found/)
    }
  })

  it('throws error when user does not have permission', async () => {
    const data = { title: 'Updated Title' }

    try {
      await updateFundingRound(user.id, round.id, data)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/You do not have permission to update funding rounds/)
    }
  })

  it('allows parent Administration to update a funding round space without space membership', async () => {
    const space = await factories.group({
      type: 'space',
      parent_id: group.id,
      slug: `fr-space-update-${Date.now()}`
    }).save()
    const spaceRound = await saveRound({
      title: 'Space Round',
      group_id: space.id,
      phase: FundingRound.PHASES.DRAFT,
      voting_method: 'token_allocation_constant'
    })

    // moderatorUser is administrator on parent only — not a member of the space
    const updatedRound = await updateFundingRound(moderatorUser.id, spaceRound.id, { criteria: 'Updated Space Round' })
    expect(updatedRound.get('criteria')).to.equal('Updated Space Round')
  })

  it('clears allowLateJoiners when voting method changes to token_allocation_divide', async () => {
    await round.save({ allow_late_joiners: true }, { patch: true })

    const updatedRound = await updateFundingRound(moderatorUser.id, round.id, {
      votingMethod: 'token_allocation_divide'
    })
    expect(updatedRound.get('allow_late_joiners')).to.be.false
  })

  it('does not auto-publish a draft when dates are updated', async () => {
    const pastDate = new Date(Date.now() - 1000).getTime()
    await updateFundingRound(moderatorUser.id, round.id, { submissionsOpenAt: pastDate.toString() })
    const freshRound = await FundingRound.find(round.id)
    expect(await freshRound.spaceStatus()).to.equal(FundingRound.PHASES.DRAFT)
  })

  describe('turning off self voting during voting', () => {
    let space, spaceRound, voter, ownSubmission

    beforeEach(async function () {
      voter = await factories.user().save()
      await voter.joinGroup(group)

      space = await factories.group({
        type: 'space',
        parent_id: group.id,
        slug: `fr-space-self-vote-${Date.now()}`
      }).save()
      spaceRound = await saveRound({
        title: 'Self Voting Round',
        group_id: space.id,
        phase: FundingRound.PHASES.VOTING,
        allow_self_voting: true,
        submissions_open_at: new Date(Date.now() - 30000),
        submissions_close_at: new Date(Date.now() - 20000),
        voting_opens_at: new Date(Date.now() - 10000),
        voting_method: 'token_allocation_constant',
        max_token_allocation: 1000
      })
      await space.save({ funding_round_id: spaceRound.id }, { patch: true })

      ownSubmission = await factories.post({ type: Post.Type.SUBMISSION, user_id: voter.id }).save()
      await space.posts().attach(ownSubmission)

      await FundingRound.join(spaceRound.id, voter.id)
      const membership = await GroupMembership.forPair(voter.id, space).fetch()
      membership.addSetting({ digestFrequency: 'weekly', tokensRemaining: 100 })
      await membership.save({ settings: membership.get('settings') }, { patch: true })
    })

    it('returns self allocated tokens without dropping other membership settings', async () => {
      await allocateTokensToSubmission(voter.id, ownSubmission.id, 40)

      await updateFundingRound(moderatorUser.id, spaceRound.id, { allowSelfVoting: false })

      const postUser = await PostUser.find(ownSubmission.id, voter.id)
      expect(postUser.get('tokens_allocated_to')).to.equal(0)
      const membership = await GroupMembership.forPair(voter.id, space).fetch()
      expect(membership.get('settings').tokensRemaining).to.equal(100)
      expect(membership.get('settings').digestFrequency).to.equal('weekly')
    })

    it('never leaves a self vote in place when an allocation races with turning it off', async () => {
      await Promise.all([
        allocateTokensToSubmission(voter.id, ownSubmission.id, 40).catch(() => null),
        updateFundingRound(moderatorUser.id, spaceRound.id, { allowSelfVoting: false })
      ])

      const postUser = await PostUser.find(ownSubmission.id, voter.id)
      expect(postUser ? postUser.get('tokens_allocated_to') : 0).to.equal(0)
      const membership = await GroupMembership.forPair(voter.id, space).fetch()
      expect(membership.get('settings').tokensRemaining).to.equal(100)
    })
  })
})

describe('deleteFundingRound', () => {
  let user, moderatorUser, group, round

  beforeEach(async function () {
    user = factories.user()
    moderatorUser = factories.user()
    group = factories.group()
    await Promise.all([user.save(), moderatorUser.save(), group.save()])
    await assignAdministrator(moderatorUser, group)

    // Create a funding round
    round = await saveRound({
      title: 'Test Round',
      group_id: group.id,
      phase: FundingRound.PHASES.DRAFT,
      voting_method: 'token_allocation_constant'
    })
  })

  it('soft deletes a funding round', async () => {
    const result = await deleteFundingRound(moderatorUser.id, round.id)
    expect(result.success).to.equal(true)

    // FundingRound.find excludes deactivated rounds, so we need to query directly
    const deletedRound = await FundingRound.where({ id: round.id }).fetch()
    expect(deletedRound.get('deactivated_at')).to.be.an.instanceof(Date)
  })

  it('throws error when round does not exist', async () => {
    try {
      await deleteFundingRound(moderatorUser.id, 999999)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/FundingRound not found/)
    }
  })

  it('throws error when user does not have permission', async () => {
    try {
      await deleteFundingRound(user.id, round.id)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/You do not have permission to delete funding rounds/)
    }
  })
})

describe('joinFundingRound', () => {
  let user, parentGroup, space, round

  beforeEach(async function () {
    user = factories.user()
    parentGroup = factories.group()
    await Promise.all([user.save(), parentGroup.save()])
    await user.joinGroup(parentGroup)

    space = await factories.group({
      type: 'space',
      parent_id: parentGroup.id,
      slug: `fr-space-join-${Date.now()}`
    }).save()

    round = await saveRound({
      title: 'Test Round',
      group_id: space.id,
      phase: FundingRound.PHASES.PUBLISHED,
      voting_method: 'token_allocation_constant'
    })
    await space.save({ funding_round_id: round.id }, { patch: true })
  })

  it('allows a user to join a funding round', async () => {
    const updatedRound = await joinFundingRound(user.id, round.id)

    const isParticipating = await updatedRound.isParticipating(user.id)
    expect(isParticipating).to.equal(true)
  })

  it('creates an active space membership', async () => {
    await joinFundingRound(user.id, round.id)

    const membership = await GroupMembership.forPair(user.id, space).fetch()
    expect(membership).to.exist
    expect(membership.get('active')).to.equal(true)
    expect(joinEventProperties(await latestJoinEvent(user.id, space.id)).source).to.equal('funding_round')
  })

  it('does not allocate tokens when joining before voting', async () => {
    await round.save({ allow_late_joiners: true, total_tokens: 100 }, { patch: true })
    await joinFundingRound(user.id, round.id)

    const membership = await GroupMembership.forPair(user.id, space).fetch()
    expect(membership.get('settings')?.tokensRemaining || 0).to.equal(0)
  })

  it('allocates tokens when joining the space during voting if allowLateJoiners is on', async () => {
    await space.save({ accessibility: Group.Accessibility.OPEN }, { patch: true })
    await patchRound(round, {
      allow_late_joiners: true,
      phase: FundingRound.PHASES.VOTING,
      total_tokens: 100,
      voting_method: 'token_allocation_constant'
    })

    await joinSpace(user.id, space.id)

    const membership = await GroupMembership.forPair(user.id, space).fetch()
    expect(membership.get('settings').tokensRemaining).to.equal(100)
  })

  it('allocates tokens when joining during voting if allowLateJoiners is on', async () => {
    await patchRound(round, {
      allow_late_joiners: true,
      phase: FundingRound.PHASES.VOTING,
      total_tokens: 100,
      voting_method: 'token_allocation_constant'
    })

    await joinFundingRound(user.id, round.id)

    const membership = await GroupMembership.forPair(user.id, space).fetch()
    expect(membership.get('settings').tokensRemaining).to.equal(100)
  })

  it('does not allocate tokens when joining during voting if allowLateJoiners is off', async () => {
    await patchRound(round, {
      allow_late_joiners: false,
      phase: FundingRound.PHASES.VOTING,
      total_tokens: 100,
      voting_method: 'token_allocation_constant'
    })

    await joinFundingRound(user.id, round.id)

    const membership = await GroupMembership.forPair(user.id, space).fetch()
    expect(membership.get('settings')?.tokensRemaining || 0).to.equal(0)
  })

  it('does not allocate tokens to late joiners when voting method is token_allocation_divide', async () => {
    await patchRound(round, {
      allow_late_joiners: true,
      phase: FundingRound.PHASES.VOTING,
      total_tokens: 100,
      voting_method: 'token_allocation_divide'
    })

    await joinFundingRound(user.id, round.id)

    const membership = await GroupMembership.forPair(user.id, space).fetch()
    expect(membership.get('settings')?.tokensRemaining || 0).to.equal(0)
  })
})

describe('leaveFundingRound', () => {
  let user, parentGroup, space, round

  beforeEach(async function () {
    user = factories.user()
    parentGroup = factories.group()
    await Promise.all([user.save(), parentGroup.save()])
    await user.joinGroup(parentGroup)

    space = await factories.group({
      type: 'space',
      parent_id: parentGroup.id,
      slug: `fr-space-leave-${Date.now()}`
    }).save()

    round = await saveRound({
      title: 'Test Round',
      group_id: space.id,
      phase: FundingRound.PHASES.PUBLISHED,
      voting_method: 'token_allocation_constant'
    })
    await space.save({ funding_round_id: round.id }, { patch: true })

    await FundingRound.join(round.id, user.id)
  })

  it('allows a user to leave a funding round', async () => {
    const updatedRound = await leaveFundingRound(user.id, round.id)

    const isParticipating = await updatedRound.isParticipating(user.id)
    expect(isParticipating).to.equal(false)
  })

  it('deactivates the space membership', async () => {
    await leaveFundingRound(user.id, round.id)

    const membership = await GroupMembership.forPair(user.id, space).fetch()
    expect(membership).to.not.exist
    const inactive = await GroupMembership.forPair(user.id, space, { includeInactive: true }).fetch()
    expect(inactive.get('active')).to.equal(false)
  })

  it('clears the user\'s votes so a later rejoin cannot keep them', async () => {
    const otherVoter = factories.user()
    const submission = factories.post({ type: Post.Type.SUBMISSION })
    await Promise.all([otherVoter.save(), submission.save()])
    await otherVoter.joinGroup(parentGroup)
    await space.posts().attach(submission)

    await patchRound(round, {
      allow_late_joiners: true,
      phase: FundingRound.PHASES.VOTING,
      total_tokens: 100,
      voting_method: 'token_allocation_constant',
      voting_opens_at: new Date(Date.now() - 10000),
      max_token_allocation: 1000
    })

    const userMembership = await GroupMembership.forPair(user.id, space).fetch()
    userMembership.addSetting({ tokensRemaining: 100 })
    await userMembership.save({ settings: userMembership.get('settings') }, { patch: true })

    await FundingRound.join(round.id, otherVoter.id)
    const otherMembership = await GroupMembership.forPair(otherVoter.id, space).fetch()
    otherMembership.addSetting({ tokensRemaining: 100 })
    await otherMembership.save({ settings: otherMembership.get('settings') }, { patch: true })

    await allocateTokensToSubmission(user.id, submission.id, 40)
    await allocateTokensToSubmission(otherVoter.id, submission.id, 25)

    await leaveFundingRound(user.id, round.id)

    const leftUserAllocation = await PostUser.find(submission.id, user.id)
    expect(leftUserAllocation.get('tokens_allocated_to') || 0).to.equal(0)

    const otherAllocation = await PostUser.find(submission.id, otherVoter.id)
    expect(otherAllocation.get('tokens_allocated_to')).to.equal(25)

    await joinFundingRound(user.id, round.id)

    const rejoinedMembership = await GroupMembership.forPair(user.id, space).fetch()
    expect(rejoinedMembership.get('settings').tokensRemaining).to.equal(100)

    const rejoinedAllocation = await PostUser.find(submission.id, user.id)
    expect(rejoinedAllocation.get('tokens_allocated_to') || 0).to.equal(0)
  })

  it('does not keep a vote that was being allocated while the user left', async () => {
    const submission = factories.post({ type: Post.Type.SUBMISSION })
    await submission.save()
    await space.posts().attach(submission)
    await patchRound(round, {
      phase: FundingRound.PHASES.VOTING,
      total_tokens: 100,
      voting_opens_at: new Date(Date.now() - 10000),
      max_token_allocation: 1000
    })
    const membership = await GroupMembership.forPair(user.id, space).fetch()
    membership.addSetting({ tokensRemaining: 100 })
    await membership.save({ settings: membership.get('settings') }, { patch: true })

    await Promise.all([
      allocateTokensToSubmission(user.id, submission.id, 40).catch(() => null),
      leaveFundingRound(user.id, round.id)
    ])

    const postUser = await PostUser.find(submission.id, user.id)
    expect(postUser ? postUser.get('tokens_allocated_to') : 0).to.equal(0)
    const inactive = await GroupMembership.forPair(user.id, space, { includeInactive: true }).fetch()
    expect(inactive.get('settings')).to.not.have.property('tokensRemaining')
  })
})

describe('doPhaseTransition', () => {
  let user, group, round

  beforeEach(async function () {
    user = factories.user()
    group = factories.group()
    await Promise.all([user.save(), group.save()])
  })

  it('does not auto-transition from DRAFT to PUBLISHED', async () => {
    round = await saveRound({
      title: 'Test Round',
      group_id: group.id,
      phase: FundingRound.PHASES.DRAFT,
      voting_method: 'token_allocation_constant'
    })

    await doPhaseTransition(user.id, round.id)

    const updatedRound = await FundingRound.find(round.id)
    expect(await updatedRound.spaceStatus()).to.equal(FundingRound.PHASES.DRAFT)
  })

  it('transitions from PUBLISHED to SUBMISSIONS when submissionsOpenAt passes', async () => {
    const pastDate = new Date(Date.now() - 1000) // 1 second ago
    round = await saveRound({
      title: 'Test Round',
      group_id: group.id,
      phase: FundingRound.PHASES.PUBLISHED,
      submissions_open_at: pastDate,
      voting_method: 'token_allocation_constant'
    })

    await doPhaseTransition(user.id, round.id)

    const updatedRound = await FundingRound.find(round.id)
    expect(await updatedRound.spaceStatus()).to.equal(FundingRound.PHASES.SUBMISSIONS)
  })

  it('transitions from SUBMISSIONS to DISCUSSION when submissionsCloseAt passes', async () => {
    const pastDate = new Date(Date.now() - 1000) // 1 second ago
    round = await saveRound({
      title: 'Test Round',
      group_id: group.id,
      phase: FundingRound.PHASES.SUBMISSIONS,
      submissions_open_at: new Date(Date.now() - 10000),
      submissions_close_at: pastDate,
      voting_method: 'token_allocation_constant'
    })

    await doPhaseTransition(user.id, round.id)

    const updatedRound = await FundingRound.find(round.id)
    expect(await updatedRound.spaceStatus()).to.equal(FundingRound.PHASES.DISCUSSION)
  })

  it('transitions from DISCUSSION to VOTING when votingOpensAt passes', async () => {
    const pastDate = new Date(Date.now() - 1000) // 1 second ago
    const space = await factories.group({
      type: 'space',
      parent_id: group.id,
      slug: `fr-space-phase-${Date.now()}`
    }).save()
    round = await saveRound({
      title: 'Test Round',
      group_id: space.id,
      phase: FundingRound.PHASES.DISCUSSION,
      submissions_open_at: new Date(Date.now() - 20000),
      submissions_close_at: new Date(Date.now() - 10000),
      voting_opens_at: pastDate,
      voting_method: 'token_allocation_constant',
      total_tokens: 100 // Required for token distribution
    })

    // Join a user to the round so token distribution has users
    await user.joinGroup(group)
    await FundingRound.join(round.id, user.id)

    await doPhaseTransition(user.id, round.id)

    const updatedRound = await FundingRound.find(round.id)
    expect(await updatedRound.spaceStatus()).to.equal(FundingRound.PHASES.VOTING)
  })

  it('gives voters their tokens when voting opens without dropping other membership settings', async () => {
    const space = await factories.group({
      type: 'space',
      parent_id: group.id,
      slug: `fr-space-distribute-${Date.now()}`
    }).save()
    round = await saveRound({
      title: 'Test Round',
      group_id: space.id,
      phase: FundingRound.PHASES.DISCUSSION,
      submissions_open_at: new Date(Date.now() - 20000),
      submissions_close_at: new Date(Date.now() - 10000),
      voting_opens_at: new Date(Date.now() - 1000),
      voting_method: 'token_allocation_constant',
      total_tokens: 100
    })
    await user.joinGroup(group)
    await FundingRound.join(round.id, user.id)
    const membership = await GroupMembership.forPair(user.id, space).fetch()
    membership.addSetting({ digestFrequency: 'weekly' })
    await membership.save({ settings: membership.get('settings') }, { patch: true })

    await doPhaseTransition(user.id, round.id)

    const updatedMembership = await GroupMembership.forPair(user.id, space).fetch()
    expect(updatedMembership.get('settings').tokensRemaining).to.equal(100)
    expect(updatedMembership.get('settings').digestFrequency).to.equal('weekly')
  })

  it('clears balances and allocations without dropping other membership settings when voting is unscheduled', async () => {
    const space = await factories.group({
      type: 'space',
      parent_id: group.id,
      slug: `fr-space-clear-${Date.now()}`
    }).save()
    round = await saveRound({
      title: 'Test Round',
      group_id: space.id,
      phase: FundingRound.PHASES.VOTING,
      submissions_open_at: new Date(Date.now() - 20000),
      submissions_close_at: new Date(Date.now() - 10000),
      voting_opens_at: null,
      voting_method: 'token_allocation_constant',
      total_tokens: 100
    })
    await space.save({ funding_round_id: round.id }, { patch: true })
    const submission = await factories.post({ type: Post.Type.SUBMISSION }).save()
    await space.posts().attach(submission)
    await user.joinGroup(group)
    await FundingRound.join(round.id, user.id)
    const membership = await GroupMembership.forPair(user.id, space).fetch()
    membership.addSetting({ digestFrequency: 'weekly', tokensRemaining: 60 })
    await membership.save({ settings: membership.get('settings') }, { patch: true })
    await PostUser.forge({ post_id: submission.id, user_id: user.id, tokens_allocated_to: 40, following: false, active: true }).save()

    await doPhaseTransition(user.id, round.id)

    const updatedMembership = await GroupMembership.forPair(user.id, space).fetch()
    expect(updatedMembership.get('settings').tokensRemaining).to.equal(0)
    expect(updatedMembership.get('settings').digestFrequency).to.equal('weekly')
    const postUser = await PostUser.find(submission.id, user.id)
    expect(postUser.get('tokens_allocated_to')).to.equal(0)
  })

  it('transitions from VOTING to COMPLETED when votingClosesAt passes', async () => {
    const pastDate = new Date(Date.now() - 1000) // 1 second ago
    round = await saveRound({
      title: 'Test Round',
      group_id: group.id,
      phase: FundingRound.PHASES.VOTING,
      submissions_open_at: new Date(Date.now() - 30000),
      submissions_close_at: new Date(Date.now() - 20000),
      voting_opens_at: new Date(Date.now() - 10000),
      voting_closes_at: pastDate,
      voting_method: 'token_allocation_constant'
    })

    await doPhaseTransition(user.id, round.id)

    const updatedRound = await FundingRound.find(round.id)
    expect(await updatedRound.spaceStatus()).to.equal(FundingRound.PHASES.COMPLETED)
  })

  it('leaves a draft unchanged when schedule dates are in the past', async () => {
    round = await saveRound({
      title: 'Test Round',
      group_id: group.id,
      phase: FundingRound.PHASES.DRAFT,
      submissions_open_at: new Date(Date.now() - 1000),
      voting_method: 'token_allocation_constant'
    })

    await doPhaseTransition(user.id, round.id)

    const updatedRound = await FundingRound.find(round.id)
    expect(await updatedRound.spaceStatus()).to.equal(FundingRound.PHASES.DRAFT)
  })

  it('transitions back from COMPLETED to VOTING when votingClosesAt is cleared', async () => {
    round = await saveRound({
      title: 'Test Round',
      group_id: group.id,
      phase: FundingRound.PHASES.COMPLETED,
      submissions_open_at: new Date(Date.now() - 30000),
      submissions_close_at: new Date(Date.now() - 20000),
      voting_opens_at: new Date(Date.now() - 10000),
      voting_closes_at: null,
      voting_method: 'token_allocation_constant'
    })

    await doPhaseTransition(user.id, round.id)

    const updatedRound = await FundingRound.find(round.id)
    expect(await updatedRound.spaceStatus()).to.equal(FundingRound.PHASES.VOTING)
  })

  it('transitions back from VOTING when votingOpensAt is cleared', async () => {
    round = await saveRound({
      title: 'Test Round',
      group_id: group.id,
      phase: FundingRound.PHASES.VOTING,
      submissions_open_at: new Date(Date.now() - 20000),
      submissions_close_at: new Date(Date.now() - 10000),
      voting_opens_at: null,
      voting_method: 'token_allocation_constant'
    })

    await doPhaseTransition(user.id, round.id)

    const updatedRound = await FundingRound.find(round.id)
    expect(await updatedRound.spaceStatus()).to.equal(FundingRound.PHASES.DISCUSSION)
  })

  it('throws error when round does not exist', async () => {
    try {
      await doPhaseTransition(user.id, 999999)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/FundingRound not found/)
    }
  })

  describe('with queued notifications', () => {
    let queued

    beforeEach(() => {
      queued = []
      mockify(Queue, 'classMethod', (model, method, data) => {
        if (method === 'sendPhaseTransitionNotifications') queued.push({ model, method, data })
        return Promise.resolve()
      })
    })

    afterEach(() => unspyify(Queue, 'classMethod'))

    it('queues the phase email once the transition is saved', async () => {
      round = await saveRound({
        group_id: group.id,
        phase: FundingRound.PHASES.SUBMISSIONS,
        submissions_open_at: new Date(Date.now() - 10000),
        submissions_close_at: new Date(Date.now() - 1000),
        voting_method: 'token_allocation_constant'
      })

      await doPhaseTransition(user.id, round.id)

      expect(queued).to.deep.equal([{
        model: 'FundingRound',
        method: 'sendPhaseTransitionNotifications',
        data: { roundId: round.id, phase: FundingRound.PHASES.DISCUSSION }
      }])
    })

    it('does not open voting or send emails when no member holds a voter role', async () => {
      await GroupRole.setupSystemRoles(group.id)
      const moderator = await GroupRole.findSystemRole(group.id, 'Moderator')
      const space = await factories.group({
        type: 'space',
        parent_id: group.id,
        slug: `fr-space-no-voters-${Date.now()}`
      }).save()
      round = await saveRound({
        group_id: space.id,
        phase: FundingRound.PHASES.DISCUSSION,
        submissions_open_at: new Date(Date.now() - 20000),
        submissions_close_at: new Date(Date.now() - 10000),
        voting_opens_at: new Date(Date.now() - 1000),
        voting_method: 'token_allocation_constant',
        voter_roles: [{ id: moderator.id }],
        total_tokens: 100
      })
      await user.joinGroup(group)
      await FundingRound.join(round.id, user.id)

      await expect(doPhaseTransition(user.id, round.id)).to.be.rejectedWith(/No users with required voter roles/)

      const updatedRound = await FundingRound.find(round.id)
      expect(await updatedRound.spaceStatus()).to.equal(FundingRound.PHASES.DISCUSSION)
      expect(queued).to.have.length(0)
    })
  })
})

describe('FundingRound.checkPhaseTransitions', () => {
  let user, group, queued

  /** Create a round in discussion whose voting time has passed, optionally restricted to a voter role. */
  async function dueForVoting (slug, voterRoles) {
    const space = await factories.group({ type: 'space', parent_id: group.id, slug: `${slug}-${Date.now()}` }).save()
    const round = await saveRound({
      group_id: space.id,
      phase: FundingRound.PHASES.DISCUSSION,
      submissions_open_at: new Date(Date.now() - 20000),
      submissions_close_at: new Date(Date.now() - 10000),
      voting_opens_at: new Date(Date.now() - 1000),
      voting_method: 'token_allocation_constant',
      voter_roles: voterRoles || null,
      total_tokens: 100
    })
    await FundingRound.join(round.id, user.id)
    return round
  }

  beforeEach(async () => {
    user = factories.user()
    group = factories.group()
    await Promise.all([user.save(), group.save()])
    await user.joinGroup(group)
    queued = []
    mockify(Queue, 'classMethod', (model, method, data) => {
      if (method === 'sendPhaseTransitionNotifications') queued.push(data)
      return Promise.resolve()
    })
  })

  afterEach(() => unspyify(Queue, 'classMethod'))

  it('opens voting for other rounds when one round fails, and only emails about the ones that opened', async () => {
    await GroupRole.setupSystemRoles(group.id)
    const moderator = await GroupRole.findSystemRole(group.id, 'Moderator')
    const goodRound = await dueForVoting('fr-cron-good')
    const noVotersRound = await dueForVoting('fr-cron-no-voters', [{ id: moderator.id }])

    await FundingRound.checkPhaseTransitions()

    expect(await (await FundingRound.find(goodRound.id)).spaceStatus()).to.equal(FundingRound.PHASES.VOTING)
    expect(await (await FundingRound.find(noVotersRound.id)).spaceStatus()).to.equal(FundingRound.PHASES.DISCUSSION)
    const goodMembership = await GroupMembership.forPair(user.id, goodRound.get('group_id')).fetch()
    expect(goodMembership.get('settings').tokensRemaining).to.equal(100)

    const ours = queued.filter(({ roundId }) => [goodRound.id, noVotersRound.id].includes(roundId))
    expect(ours).to.deep.equal([{ roundId: goodRound.id, phase: FundingRound.PHASES.VOTING }])
  })

  it('moves a round through every phase whose time has passed in one run', async () => {
    const round = await saveRound({
      group_id: group.id,
      phase: FundingRound.PHASES.PUBLISHED,
      submissions_open_at: new Date(Date.now() - 30000),
      submissions_close_at: new Date(Date.now() - 20000),
      voting_method: 'token_allocation_constant'
    })

    await FundingRound.checkPhaseTransitions()

    expect(await (await FundingRound.find(round.id)).spaceStatus()).to.equal(FundingRound.PHASES.DISCUSSION)
    expect(queued.filter(({ roundId }) => roundId === round.id).map(({ phase }) => phase))
      .to.deep.equal([FundingRound.PHASES.SUBMISSIONS, FundingRound.PHASES.DISCUSSION])
  })
})

describe('allocateTokensToSubmission', () => {
  let user, parentGroup, space, round, submission, voter

  beforeEach(async function () {
    user = factories.user()
    voter = factories.user()
    parentGroup = factories.group()
    await Promise.all([user.save(), voter.save(), parentGroup.save()])

    // Voter must be a member of the parent group
    await voter.joinGroup(parentGroup)

    space = await factories.group({
      type: 'space',
      parent_id: parentGroup.id,
      slug: `fr-space-alloc-${Date.now()}`
    }).save()

    // Create a funding round in voting phase
    round = await saveRound({
      title: 'Test Round',
      group_id: space.id,
      phase: FundingRound.PHASES.VOTING,
      submissions_open_at: new Date(Date.now() - 30000),
      submissions_close_at: new Date(Date.now() - 20000),
      voting_opens_at: new Date(Date.now() - 10000),
      voting_method: 'token_allocation_constant',
      max_token_allocation: 1000
    })
    await space.save({ funding_round_id: round.id }, { patch: true })

    // Create a submission on the funding-round space
    submission = factories.post({ type: Post.Type.SUBMISSION })
    await submission.save()
    await space.posts().attach(submission)

    // Have voter join the round and set tokens on membership settings
    await FundingRound.join(round.id, voter.id)
    const membership = await GroupMembership.forPair(voter.id, space).fetch()
    membership.addSetting({ tokensRemaining: 100 })
    await membership.save({ settings: membership.get('settings') }, { patch: true })
  })

  it('tells viewers the new total when real-time votes are on', async () => {
    await round.save({ show_realtime_votes: true }, { patch: true })
    const sent = []
    const original = FundingRound.broadcastVoteTotals
    FundingRound.broadcastVoteTotals = async function (...args) {
      const result = await original.apply(this, args)
      if (result) sent.push(result)
      return result
    }
    try {
      await allocateTokensToSubmission(voter.id, submission.id, 50)
      expect(sent).to.have.length(1)
      expect(sent[0].rooms.sort()).to.deep.equal([`groups/${parentGroup.id}`, `groups/${space.id}`].sort())
      expect(sent[0].payload.posts).to.deep.equal([{ id: String(submission.id), totalTokensAllocated: 50, tokensAllocated: 50 }])
      expect(sent[0].payload.voterUserId).to.equal(String(voter.id))
      expect(sent[0].payload.totalTokensAllocated).to.equal(50)
      expect(sent[0].payload.fundingRoundId).to.equal(String(round.id))
    } finally {
      FundingRound.broadcastVoteTotals = original
    }
  })

  it('does not broadcast totals when real-time votes are off', async () => {
    const sent = []
    const original = FundingRound.broadcastVoteTotals
    FundingRound.broadcastVoteTotals = async function (...args) {
      const result = await original.apply(this, args)
      if (result) sent.push(result)
      return result
    }
    try {
      await allocateTokensToSubmission(voter.id, submission.id, 50)
      expect(sent).to.have.length(0)
    } finally {
      FundingRound.broadcastVoteTotals = original
    }
  })

  it('treats an unset maximum as 1 and an unset minimum as 0', async () => {
    await round.save({ min_token_allocation: null, max_token_allocation: null }, { patch: true })

    await allocateTokensToSubmission(voter.id, submission.id, 1)
    const postUser = await PostUser.find(submission.id, voter.id)
    expect(postUser.get('tokens_allocated_to')).to.equal(1)

    await expect(allocateTokensToSubmission(voter.id, submission.id, 2)).to.be.rejectedWith(/Cannot allocate more than 1/)
  })

  it('rejects an allocation below the minimum unless it is 0', async () => {
    await round.save({ min_token_allocation: 5, max_token_allocation: 1000 }, { patch: true })

    await expect(allocateTokensToSubmission(voter.id, submission.id, 2)).to.be.rejectedWith(/Must allocate at least 5/)
    await allocateTokensToSubmission(voter.id, submission.id, 0)
    const postUser = await PostUser.find(submission.id, voter.id)
    expect(postUser ? postUser.get('tokens_allocated_to') || 0 : 0).to.equal(0)
  })

  it('allows a user to allocate tokens to a submission', async () => {
    const result = await allocateTokensToSubmission(voter.id, submission.id, 50)

    expect(result).to.exist

    // Check that tokens were allocated
    const postUser = await PostUser.find(submission.id, voter.id)
    expect(postUser.get('tokens_allocated_to')).to.equal(50)

    // Check that remaining tokens were updated on membership settings
    const membership = await GroupMembership.forPair(voter.id, space).fetch()
    expect(membership.get('settings').tokensRemaining).to.equal(50)
  })

  it('updates existing token allocation', async () => {
    // First allocation
    await allocateTokensToSubmission(voter.id, submission.id, 30)

    // Update allocation
    await allocateTokensToSubmission(voter.id, submission.id, 50)

    const postUser = await PostUser.find(submission.id, voter.id)
    expect(postUser.get('tokens_allocated_to')).to.equal(50)

    const membership = await GroupMembership.forPair(voter.id, space).fetch()
    expect(membership.get('settings').tokensRemaining).to.equal(50)
  })

  it('allows reducing token allocation', async () => {
    // First allocation
    await allocateTokensToSubmission(voter.id, submission.id, 80)

    // Reduce allocation
    await allocateTokensToSubmission(voter.id, submission.id, 30)

    const postUser = await PostUser.find(submission.id, voter.id)
    expect(postUser.get('tokens_allocated_to')).to.equal(30)

    const membership = await GroupMembership.forPair(voter.id, space).fetch()
    expect(membership.get('settings').tokensRemaining).to.equal(70)
  })

  it('throws error when postId is missing', async () => {
    try {
      await allocateTokensToSubmission(voter.id, null, 50)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/postId is required/)
    }
  })

  it('throws error when tokens is missing', async () => {
    try {
      await allocateTokensToSubmission(voter.id, submission.id, null)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/tokens is required/)
    }
  })

  it('throws error when tokens is negative', async () => {
    try {
      await allocateTokensToSubmission(voter.id, submission.id, -10)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/tokens must be non-negative/)
    }
  })

  it('throws error when post does not exist', async () => {
    try {
      await allocateTokensToSubmission(voter.id, 999999, 50)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/Post not found/)
    }
  })

  it('throws error when post is not a submission', async () => {
    const regularPost = factories.post({ type: Post.Type.DISCUSSION })
    await regularPost.save()

    try {
      await allocateTokensToSubmission(voter.id, regularPost.id, 50)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/Post must be a submission/)
    }
  })

  it('throws error when post is not part of a funding round', async () => {
    const orphanSubmission = factories.post({ type: Post.Type.SUBMISSION })
    await orphanSubmission.save()

    try {
      await allocateTokensToSubmission(voter.id, orphanSubmission.id, 50)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/Post is not part of a funding round/)
    }
  })

  it('throws error when user is not participating in round', async () => {
    try {
      await allocateTokensToSubmission(user.id, submission.id, 50)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/You must be participating in this round to allocate tokens/)
    }
  })

  it('throws error when user does not have enough tokens', async () => {
    try {
      await allocateTokensToSubmission(voter.id, submission.id, 150)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/Not enough tokens remaining/)
    }
  })

  it('does not let concurrent allocations spend more tokens than the voter has', async () => {
    const otherSubmission = factories.post({ type: Post.Type.SUBMISSION })
    await otherSubmission.save()
    await space.posts().attach(otherSubmission)

    const errors = await Promise.all([
      allocateTokensToSubmission(voter.id, submission.id, 80).then(() => null, e => e),
      allocateTokensToSubmission(voter.id, otherSubmission.id, 80).then(() => null, e => e)
    ])

    const failures = errors.filter(Boolean)
    expect(failures).to.have.length(1)
    expect(failures[0].message).to.match(/Not enough tokens remaining/)

    const allocations = await PostUser.query(q => {
      q.whereIn('post_id', [submission.id, otherSubmission.id])
      q.where('user_id', voter.id)
    }).fetchAll()
    const totalAllocated = allocations.reduce((total, postUser) => total + postUser.get('tokens_allocated_to'), 0)
    const membership = await GroupMembership.forPair(voter.id, space).fetch()
    expect(totalAllocated).to.equal(80)
    expect(membership.get('settings').tokensRemaining).to.equal(20)
  })

  it('keeps the balance in step with the allocation when the same submission is updated concurrently', async () => {
    await Promise.all([
      allocateTokensToSubmission(voter.id, submission.id, 30),
      allocateTokensToSubmission(voter.id, submission.id, 50)
    ])

    const postUser = await PostUser.find(submission.id, voter.id)
    const membership = await GroupMembership.forPair(voter.id, space).fetch()
    expect(postUser.get('tokens_allocated_to') + membership.get('settings').tokensRemaining).to.equal(100)
  })

  it('throws error when voting has not started', async () => {
    // Create a round in submissions phase
    const draftSpace = await factories.group({
      type: 'space',
      parent_id: parentGroup.id,
      slug: `fr-space-draft-${Date.now()}`
    }).save()
    const draftRound = await saveRound({
      title: 'Draft Round',
      group_id: draftSpace.id,
      phase: FundingRound.PHASES.SUBMISSIONS,
      voting_method: 'token_allocation_constant'
    })

    const draftSubmission = factories.post({ type: Post.Type.SUBMISSION })
    await draftSubmission.save()
    await draftSpace.posts().attach(draftSubmission)

    await FundingRound.join(draftRound.id, voter.id)

    try {
      await allocateTokensToSubmission(voter.id, draftSubmission.id, 50)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/Voting has not started yet/)
    }
  })

  it('throws error when voting has closed', async () => {
    await patchRound(round, { phase: FundingRound.PHASES.COMPLETED })

    await expect(allocateTokensToSubmission(voter.id, submission.id, 50)).to.be.rejectedWith(/Voting has closed/)
  })

  it('throws error when the voting close time has passed but the phase has not moved on yet', async () => {
    await patchRound(round, { voting_closes_at: new Date(Date.now() - 1000) })

    await expect(allocateTokensToSubmission(voter.id, submission.id, 50)).to.be.rejectedWith(/Voting has closed/)
  })

  it('allows allocation to zero tokens', async () => {
    // First allocate some tokens
    await allocateTokensToSubmission(voter.id, submission.id, 50)

    // Then set to zero
    const result = await allocateTokensToSubmission(voter.id, submission.id, 0)

    expect(result).to.exist

    const postUser = await PostUser.find(submission.id, voter.id)
    expect(postUser.get('tokens_allocated_to')).to.equal(0)

    const membership = await GroupMembership.forPair(voter.id, space).fetch()
    expect(membership.get('settings').tokensRemaining).to.equal(100)
  })

  describe('with voter roles', () => {
    let moderator

    beforeEach(async () => {
      await GroupRole.setupSystemRoles(parentGroup.id)
      moderator = await GroupRole.findSystemRole(parentGroup.id, 'Moderator')
      await round.save({ voter_roles: [{ id: moderator.id }] }, { patch: true })
    })

    it('throws error when the voter does not have a required role', async () => {
      await expect(allocateTokensToSubmission(voter.id, submission.id, 50)).to.be.rejectedWith(/required role to vote/)
      expect(await PostUser.find(submission.id, voter.id)).to.not.exist
    })

    it('makes removing a voter role wait until a vote that relied on it is saved', async () => {
      const memberRole = await MemberGroupRole.forge({ group_role_id: moderator.id, user_id: voter.id, group_id: parentGroup.id, active: true }).save()
      let removed = false
      let removal

      await bookshelf.transaction(async transacting => {
        const lockedRound = await FundingRound.where({ id: round.id }).fetch({ transacting })
        expect(await lockedRound.canUserVote(voter.id, { transacting })).to.be.true
        removal = memberRole.destroy().then(() => { removed = true })
        await new Promise(resolve => setTimeout(resolve, 200))
        expect(removed).to.be.false
      })

      await removal
      expect(removed).to.be.true
      await expect(allocateTokensToSubmission(voter.id, submission.id, 50)).to.be.rejectedWith(/required role to vote/)
    })
  })
})
