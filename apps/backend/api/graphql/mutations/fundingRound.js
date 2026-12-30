/* global FundingRound, Group, GroupMembership, GroupRole, Responsibility, bookshelf, Post, PostUser */
import { omit } from 'lodash'
import { GraphQLError } from 'graphql'
import convertGraphqlData from './convertGraphqlData'

/** Parses a funding-round date input into a valid Date, or null. */
function parseFundingRoundDate (value) {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  // Millisecond timestamps (number or numeric string) — GraphQL Date scalar cannot parse these as strings
  if (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) {
    const date = new Date(Number(value))
    return Number.isNaN(date.getTime()) ? null : date
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

// XXX: convertGraphqlData turns Date objects into {} — re-parse from original input
/** Point the submissions menu item at the round's unit term. */
async function syncSubmissionViewName (groupId, plural, { transacting } = {}) {
  if (!groupId || !plural) return
  const query = bookshelf.knex('group_views')
    .where({ group_id: groupId, type: 'funding-round-submissions' })
    .update({ name: plural, updated_at: new Date() })
  if (transacting) query.transacting(transacting)
  await query
}

const fixDateFields = (attrs, data) => {
  const dateFields = [
    { from: 'votingOpensAt', to: 'voting_opens_at' },
    { from: 'votingClosesAt', to: 'voting_closes_at' },
    { from: 'submissionsOpenAt', to: 'submissions_open_at' },
    { from: 'submissionsCloseAt', to: 'submissions_close_at' }
  ]
  dateFields.forEach(({ from, to }) => {
    if (!(from in data)) return
    attrs[to] = parseFundingRoundDate(data[from])
  })
  return attrs
}

/**
 * True if user can manage funding rounds for this group/space.
 * Spaces inherit Administration from the parent (stewards editing from the parent menu
 * may not have a membership on the space itself).
 */
async function canManageFundingRounds (userId, group, { transacting } = {}) {
  if (!group) return false
  if (await GroupMembership.hasResponsibility(userId, group, Responsibility.constants.RESP_ADMINISTRATION, { transacting })) {
    return true
  }
  const parentId = group.get('parent_id')
  if (!parentId) return false
  const responsibilities = await Responsibility.fetchForUserAndGroupAsStrings(userId, parentId)
  return responsibilities.includes(Responsibility.constants.RESP_ADMINISTRATION)
}

export async function createFundingRound (userId, data) {
  const attrs = convertGraphqlData(omit(data, 'title', 'bannerUrl', 'description', 'publishedAt', 'phase'))
  // Required fields
  if (!attrs.group_id) throw new GraphQLError('groupId is required')
  if (!attrs.voting_method) throw new GraphQLError('votingMethod is required')
  if (!attrs.total_tokens) throw new GraphQLError('totalTokens is required')

  const group = await Group.find(attrs.group_id)
  if (!group) throw new GraphQLError('Invalid group')

  if (!(await canManageFundingRounds(userId, group))) {
    throw new GraphQLError('You do not have permission to create funding rounds')
  }
  await GroupRole.assertAssignableRoleIds([...(data.submitterRoles || []), ...(data.voterRoles || [])])
  // Convert role arrays to JSON format for storage
  if (data.submitterRoles) {
    attrs.submitter_roles = JSON.stringify(data.submitterRoles)
  }
  if (data.voterRoles) {
    attrs.voter_roles = JSON.stringify(data.voterRoles)
  }

  // Late-joiner token allocation is only valid for a fixed per-voter token count
  if (attrs.voting_method !== 'token_allocation_constant') {
    attrs.allow_late_joiners = false
  }

  const round = await FundingRound.create(fixDateFields(attrs, data), userId)

  // If this round is for a Space that isn't already backed by a round, link it (spec section
  // "Track/Funding Round space creation") so the space recognizes it as a Funding Round space.
  if (group.get('type') === 'space' && !group.get('funding_round_id')) {
    await group.save({ funding_round_id: round.id }, { patch: true })
    await group.countParticipants()
    await round.refresh()
  }

  await syncSubmissionViewName(group.id, round.get('submission_descriptor_plural'))

  return round
}

export async function updateFundingRound (userId, id, data) {
  const notifications = []
  const updatedRound = await bookshelf.transaction(async transacting => {
    const round = await FundingRound.where({ id }).fetch({ transacting })
    if (!round) throw new GraphQLError('FundingRound not found')

    const group = await round.group().fetch({ transacting })
    if (!(await canManageFundingRounds(userId, group, { transacting }))) {
      throw new GraphQLError('You do not have permission to update funding rounds')
    }
    await GroupRole.assertAssignableRoleIds([...(data.submitterRoles || []), ...(data.voterRoles || [])], { transacting })

    const attrs = convertGraphqlData(omit(data, 'title', 'bannerUrl', 'description', 'publishedAt', 'phase'))
    const updatedAttrs = fixDateFields(attrs, data)

    // Convert role arrays to JSON format for storage
    if (data.submitterRoles) {
      updatedAttrs.submitter_roles = JSON.stringify(data.submitterRoles || [])
    }
    if (data.voterRoles) {
      updatedAttrs.voter_roles = JSON.stringify(data.voterRoles || [])
    }

    const votingMethod = updatedAttrs.voting_method !== undefined
      ? updatedAttrs.voting_method
      : round.get('voting_method')
    if (votingMethod !== 'token_allocation_constant') {
      updatedAttrs.allow_late_joiners = false
    }

    // Check if allow_self_voting is being changed from true to false during voting phase
    const currentAllowSelfVoting = round.get('allow_self_voting')
    const newAllowSelfVoting = updatedAttrs.allow_self_voting !== undefined ? updatedAttrs.allow_self_voting : currentAllowSelfVoting
    const phase = await round.spaceStatus({ transacting })
    const isVotingPhase = phase === FundingRound.PHASES.VOTING || phase === FundingRound.PHASES.COMPLETED

    if (currentAllowSelfVoting === true && newAllowSelfVoting === false && isVotingPhase) {
      const spaceId = round.get('group_id')

      // Lock every participant, not just current self voters, so allocations already in flight finish
      // before self votes are found, and new ones wait and then see that self voting is off
      await bookshelf.knex('group_memberships')
        .where({ group_id: spaceId, active: true })
        .orderBy('id')
        .forUpdate()
        .select('id')
        .transacting(transacting)

      const selfVotes = await bookshelf.knex('groups_posts')
        .join('posts', 'posts.id', 'groups_posts.post_id')
        .join('posts_users', 'posts_users.post_id', 'groups_posts.post_id')
        .where('groups_posts.group_id', spaceId)
        .where('posts.type', Post.Type.SUBMISSION)
        .where('posts_users.tokens_allocated_to', '>', 0)
        .where('posts_users.active', true)
        .whereRaw('posts_users.user_id = posts.user_id')
        .select(
          'posts_users.user_id',
          'posts_users.post_id',
          'posts_users.tokens_allocated_to'
        )

      // Return tokens to users via space membership settings
      for (const selfVote of selfVotes) {
        const voterId = selfVote.user_id
        const tokensToReturn = selfVote.tokens_allocated_to || 0

        if (tokensToReturn > 0) {
          await bookshelf.knex('group_memberships')
            .where({ group_id: spaceId, user_id: voterId, active: true })
            .update({
              settings: bookshelf.knex.raw(
                'coalesce(settings, \'{}\'::jsonb) || jsonb_build_object(\'tokensRemaining\', coalesce((settings->>\'tokensRemaining\')::int, 0) + ?::int)',
                [tokensToReturn]
              )
            })
            .transacting(transacting)

          // Clear the allocation
          await bookshelf.knex('posts_users')
            .where({
              post_id: selfVote.post_id,
              user_id: voterId
            })
            .update({ tokens_allocated_to: 0 })
            .transacting(transacting)
        }
      }
    }

    await round.save({ updated_at: new Date(), ...updatedAttrs }, { transacting, patch: true })

    if (updatedAttrs.submission_descriptor_plural) {
      await syncSubmissionViewName(round.get('group_id'), updatedAttrs.submission_descriptor_plural, { transacting })
    }

    await doPhaseTransition(userId, round, { transacting, notifications })

    return round
  })
  await FundingRound.queuePhaseNotifications(notifications)
  return updatedRound
}

export async function deleteFundingRound (userId, id) {
  const round = await FundingRound.where({ id }).fetch()
  if (!round) throw new GraphQLError('FundingRound not found')
  const group = await round.group().fetch()
  if (!(await canManageFundingRounds(userId, group))) {
    throw new GraphQLError('You do not have permission to delete funding rounds')
  }
  await round.save({ deactivated_at: new Date() }, { patch: true })
  return { success: true }
}

export async function joinFundingRound (userId, roundId) {
  const round = await FundingRound.find(roundId)
  if (!round) throw new GraphQLError('FundingRound not found')
  const space = await round.group().fetch()
  if (!space) throw new GraphQLError('Funding round space not found')

  // Must be a member of the parent community (or the group itself if not a space)
  const parentId = space.get('parent_id') || space.id
  const isMember = await GroupMembership.forPair(userId, parentId).fetch()
  if (!isMember) throw new GraphQLError('You are not a member of this group')

  await FundingRound.join(roundId, userId)
  return FundingRound.find(roundId)
}

export async function leaveFundingRound (userId, roundId) {
  await FundingRound.leave(roundId, userId)
  return FundingRound.find(roundId)
}

// Perform a phase transition for a funding round.
// When the caller passes its own transaction it must also pass a `notifications` array,
// and queue them with FundingRound.queuePhaseNotifications after that transaction commits.
export async function doPhaseTransition (userId, roundOrId, { transacting, notifications } = {}) {
  if (!transacting) {
    const pending = []
    const round = await bookshelf.transaction(trx => doPhaseTransition(userId, roundOrId, { transacting: trx, notifications: pending }))
    await FundingRound.queuePhaseNotifications(pending)
    return round
  }

  const round = typeof roundOrId === 'object' ? roundOrId : await FundingRound.find(roundOrId)
  if (!round) throw new GraphQLError('FundingRound not found')

  const now = new Date()
  const currentPhase = await FundingRound.lockSpaceStatus(round, { transacting })
  const submissionsOpenAt = round.get('submissions_open_at')
  const submissionsCloseAt = round.get('submissions_close_at')
  const votingOpensAt = round.get('voting_opens_at')
  const votingClosesAt = round.get('voting_closes_at')

  let newPhase = currentPhase

  // Draft → published is explicit via the space status, not date-driven.
  if (currentPhase === FundingRound.PHASES.DRAFT || currentPhase === Group.Status.ARCHIVED) {
    return round
  } else if (currentPhase === FundingRound.PHASES.PUBLISHED && submissionsOpenAt && new Date(submissionsOpenAt) <= now) {
    newPhase = FundingRound.PHASES.SUBMISSIONS
  } else if (currentPhase === FundingRound.PHASES.SUBMISSIONS && submissionsCloseAt && new Date(submissionsCloseAt) <= now) {
    newPhase = FundingRound.PHASES.DISCUSSION
  } else if ((currentPhase === FundingRound.PHASES.SUBMISSIONS || currentPhase === FundingRound.PHASES.DISCUSSION) && votingOpensAt && new Date(votingOpensAt) <= now) {
    newPhase = FundingRound.PHASES.VOTING
    await FundingRound.distributeTokens(round, { transacting })
  } else if (currentPhase === FundingRound.PHASES.VOTING && votingClosesAt && new Date(votingClosesAt) <= now) {
    newPhase = FundingRound.PHASES.COMPLETED
  } else if (votingClosesAt === null && currentPhase === FundingRound.PHASES.COMPLETED) {
    newPhase = FundingRound.PHASES.VOTING
  } else if (votingOpensAt === null && (currentPhase === FundingRound.PHASES.VOTING || currentPhase === FundingRound.PHASES.COMPLETED)) {
    await FundingRound.clearTokenDistribution(round, { transacting })
    newPhase = submissionsCloseAt && new Date(submissionsCloseAt) <= new Date()
      ? FundingRound.PHASES.DISCUSSION
      : FundingRound.PHASES.SUBMISSIONS
  } else if (submissionsCloseAt === null && [FundingRound.PHASES.DISCUSSION, FundingRound.PHASES.VOTING, FundingRound.PHASES.COMPLETED].includes(currentPhase)) {
    newPhase = FundingRound.PHASES.SUBMISSIONS
  } else if (submissionsOpenAt === null && [FundingRound.PHASES.SUBMISSIONS, FundingRound.PHASES.DISCUSSION, FundingRound.PHASES.VOTING, FundingRound.PHASES.COMPLETED].includes(currentPhase)) {
    newPhase = FundingRound.PHASES.PUBLISHED
  }

  if (newPhase !== currentPhase) {
    await round.setSpaceStatus(newPhase, { transacting })
    if (newPhase !== FundingRound.PHASES.DRAFT && newPhase !== FundingRound.PHASES.PUBLISHED) {
      notifications.push({ roundId: round.id, phase: newPhase })
    }
  }

  return round
}

export async function allocateTokensToSubmission (userId, postId, tokens) {
  if (!postId) throw new GraphQLError('postId is required')
  if (tokens === undefined || tokens === null) throw new GraphQLError('tokens is required')
  if (tokens < 0) throw new GraphQLError('tokens must be non-negative')

  const post = await Post.where({ id: postId }).fetch()
  if (!post) throw new GraphQLError('Post not found')
  if (post.get('type') !== Post.Type.SUBMISSION) throw new GraphQLError('Post must be a submission')

  // Find the funding round via the space this submission belongs to
  const roundRow = await bookshelf.knex('funding_rounds')
    .join('groups_posts', 'groups_posts.group_id', 'funding_rounds.group_id')
    .where('groups_posts.post_id', postId)
    .whereNull('funding_rounds.deactivated_at')
    .select('funding_rounds.id')
    .first()

  if (!roundRow) throw new GraphQLError('Post is not part of a funding round')

  const fundingRound = await FundingRound.find(roundRow.id)
  if (!fundingRound) throw new GraphQLError('Funding round not found')

  // Check if user is participating in the round
  const isParticipating = await fundingRound.isParticipating(userId)
  if (!isParticipating) throw new GraphQLError('You must be participating in this round to allocate tokens')

  const savedPost = await bookshelf.transaction(async transacting => {
    // Lock the voter's membership row so their concurrent allocations run one at a time and can't double spend the balance.
    // Leaving the round and turning off self voting take the same lock, so the round is re-read below once we hold it.
    const membership = await GroupMembership.query(q => {
      q.where({ user_id: userId, group_id: fundingRound.get('group_id'), active: true })
      q.forUpdate()
    }).fetch({ transacting })
    if (!membership) throw new GraphQLError('User not found in funding round')

    const round = await FundingRound.where({ id: fundingRound.id }).fetch({ transacting })

    // Check the voter role under lock so a role removed mid-request can't let one more vote through
    if (!(await round.canUserVote(userId, { transacting }))) {
      throw new GraphQLError('You do not have the required role to vote in this funding round')
    }

    // Check if self-voting is allowed
    if (!round.get('allow_self_voting') && parseInt(post.get('user_id')) === parseInt(userId)) {
      throw new GraphQLError('You cannot vote on your own submission')
    }

    // Votes are only accepted during voting, including before the cron moves a round past its close time
    const phase = await round.spaceStatus({ transacting })
    const votingClosesAt = round.get('voting_closes_at')
    if (phase === FundingRound.PHASES.COMPLETED || (phase === FundingRound.PHASES.VOTING && votingClosesAt && new Date(votingClosesAt) <= new Date())) {
      throw new GraphQLError('Voting has closed')
    }
    if (phase !== FundingRound.PHASES.VOTING) {
      throw new GraphQLError('Voting has not started yet')
    }

    // Get current allocation to this post
    const postUser = await PostUser.find(postId, userId, { transacting })
    const currentAllocation = postUser ? postUser.get('tokens_allocated_to') || 0 : 0

    // Calculate the difference
    const tokenDifference = tokens - currentAllocation

    const { min, max } = round.allocationLimits()
    if (tokens > max) {
      throw new GraphQLError(`Cannot allocate more than ${max} tokens per submission`)
    }
    if (tokens > 0 && tokens < min) {
      throw new GraphQLError(`Must allocate at least ${min} tokens or 0`)
    }

    // Check if user has enough tokens
    const tokensRemaining = membership.get('settings')?.tokensRemaining || 0
    if (tokenDifference > tokensRemaining) {
      throw new GraphQLError(`Not enough tokens remaining. You have ${tokensRemaining} tokens remaining.`)
    }

    // Update or create PostUser record
    if (postUser) {
      await postUser.updateAndSave({ tokens_allocated_to: tokens }, { transacting })
    } else {
      await PostUser.forge({
        post_id: postId,
        user_id: userId,
        tokens_allocated_to: tokens,
        following: false,
        active: true
      }).save({}, { transacting })
    }

    await GroupMembership.mergeSettings(membership.id, { tokensRemaining: tokensRemaining - tokenDifference }, { transacting })

    return post
  })

  await FundingRound.broadcastVoteTotals(fundingRound, [postId], { voterUserId: userId, tokensAllocated: tokens, postId })
  return savedPost
}
