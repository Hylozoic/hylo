/* eslint-disable camelcase */
/* global bookshelf, Group, GroupMembership, Post, GroupRole, User, MemberGroupRole, FundingRound, Tag, RichText, Queue */
import { GraphQLError } from 'graphql'
import { sendPhaseTransitionNotifications, sendReminderNotifications, notifyStewardsOfSubmission } from './FundingRound/notifications'
import * as Websockets from '../services/Websockets'

/** Active space membership for a funding-round participant (join space = participate). */
function participationMembership (round, userId, { transacting, includeInactive } = {}) {
  const groupId = round.get('group_id')
  if (!groupId || !userId) return Promise.resolve(null)
  return GroupMembership.forPair(userId, groupId, { includeInactive }).fetch({ transacting })
}

/** Tokens remaining for a participant, stored on membership settings. */
function tokensRemainingFromMembership (membership) {
  if (!membership || !membership.get('active')) return null
  const value = membership.getSetting?.('tokensRemaining') ?? membership.get('settings')?.tokensRemaining
  return value === undefined || value === null ? null : value
}

module.exports = bookshelf.Model.extend({
  tableName: 'funding_rounds',
  requireFetch: false,
  hasTimestamps: true,

  criteria () {
    return RichText.processHTML(this.get('criteria'))
  },

  /** Min and max tokens per submission. An unset minimum is 0 and an unset maximum is 1. */
  allocationLimits () {
    const min = this.get('min_token_allocation')
    const max = this.get('max_token_allocation')
    return {
      min: min == null ? 0 : Number(min),
      max: max == null ? 1 : Number(max)
    }
  },

  /** Display name lives on the Funding Round space group. */
  async displayName ({ transacting } = {}) {
    if (this.relations.group) return this.relations.group.get('name') || ''
    const space = await this.group().fetch({ transacting })
    return space ? space.get('name') : ''
  },

  /** Lifecycle status lives on the space group. */
  async spaceStatus ({ transacting } = {}) {
    const space = this.relations.group || await this.group().fetch({ transacting })
    const status = space && space.get('status')
    if (Object.values(FundingRound.PHASES).includes(status)) return status
    return FundingRound.PHASES.DRAFT
  },

  async setSpaceStatus (status, { transacting } = {}) {
    const space = this.relations.group || await this.group().fetch({ transacting })
    if (!space) return
    await space.save({ status }, { patch: true, transacting })
    if (this.relations.group) this.relations.group.set({ status })
  },

  // Serialize JSON columns before saving to database
  format: function (attrs) {
    const formatted = Object.assign({}, attrs)
    // Ensure role fields are properly JSON stringified if they're arrays
    if (formatted.submitter_roles && Array.isArray(formatted.submitter_roles)) {
      formatted.submitter_roles = JSON.stringify(formatted.submitter_roles)
    }
    if (formatted.voter_roles && Array.isArray(formatted.voter_roles)) {
      formatted.voter_roles = JSON.stringify(formatted.voter_roles)
    }
    return formatted
  },

  /** The Funding Round's space Group via funding_rounds.group_id (1:1). */
  group: function () {
    return this.belongsTo(Group, 'group_id')
  },

  /**
   * Submission posts on the funding-round space (groups_posts).
   * Marks alreadyJoinedGroupPosts so GraphQL postFilter does not join groups_posts again.
   */
  submissions: function () {
    const spaceId = this.get('group_id')
    return Post.collection().query(q => {
      q.queryContext({ alreadyJoinedGroupPosts: true })
      q.join('groups_posts', 'groups_posts.post_id', 'posts.id')
      q.where('groups_posts.group_id', spaceId)
      q.where('posts.type', Post.Type.SUBMISSION)
      q.orderBy('posts.id', 'asc')
    })
  },

  submitterRoles: async function () {
    const rolesData = this.get('submitter_roles')
    if (!rolesData || rolesData.length === 0) return []

    const roles = await Promise.all(rolesData.map(async roleInfo => {
      return await GroupRole.where({ id: roleInfo.id }).fetch()
    }))

    return roles.filter(r => r) // Filter out any nulls
  },

  /** Participants = active members of the funding-round space. */
  users: function () {
    return this.belongsToMany(User, 'group_memberships', 'group_id', 'user_id', 'group_id')
      .query(q => {
        q.where('group_memberships.active', true)
      })
      .withPivot(['settings', 'created_at'])
  },

  joinedAt: async function (userId) {
    const membership = await participationMembership(this, userId)
    return membership && membership.get('active') ? membership.get('created_at') : null
  },

  isParticipating: async function (userId) {
    const membership = await participationMembership(this, userId)
    return !!(membership && membership.get('active'))
  },

  userSettings: async function (userId) {
    const membership = await participationMembership(this, userId)
    return membership && membership.get('active') ? membership.get('settings') : null
  },

  tokensRemaining: async function (userId) {
    const membership = await participationMembership(this, userId)
    return tokensRemainingFromMembership(membership)
  },

  allocations: async function () {
    const spaceId = this.get('group_id')
    if (!spaceId) return []

    const rows = await bookshelf.knex('groups_posts')
      .join('posts', 'posts.id', 'groups_posts.post_id')
      .join('posts_users', 'posts_users.post_id', 'groups_posts.post_id')
      .where('groups_posts.group_id', spaceId)
      .where('posts.type', Post.Type.SUBMISSION)
      .where('posts.active', true)
      .whereNotNull('posts_users.tokens_allocated_to')
      .where('posts_users.tokens_allocated_to', '>', 0)
      .where('posts_users.active', true)
      .select('posts_users.user_id', 'posts_users.post_id', 'posts_users.tokens_allocated_to')

    if (!rows.length) return []

    const normalizeId = value => String(value)
    const userIds = [...new Set(rows.map(r => normalizeId(r.user_id)).filter(Boolean))]
    const postIds = [...new Set(rows.map(r => normalizeId(r.post_id)).filter(Boolean))]

    const [users, posts] = await Promise.all([
      userIds.length ? User.query(q => q.whereIn('id', userIds)).fetchAll() : Promise.resolve(User.collection()),
      postIds.length ? Post.query(q => q.whereIn('id', postIds)).fetchAll() : Promise.resolve(Post.collection())
    ])

    const userMap = new Map(users.models.map(u => [normalizeId(u.id), u]))
    const postMap = new Map(posts.models.map(p => [normalizeId(p.id), p]))

    return rows.map(row => ({
      user: userMap.get(normalizeId(row.user_id)) || null,
      submission: postMap.get(normalizeId(row.post_id)) || null,
      tokensAllocated: row.tokens_allocated_to || 0
    }))
  },

  voterRoles: async function () {
    const rolesData = this.get('voter_roles')
    if (!rolesData || rolesData.length === 0) return []

    const roles = await Promise.all(rolesData.map(async roleInfo => {
      return await GroupRole.where({ id: roleInfo.id }).fetch()
    }))

    return roles.filter(r => r) // Filter out any nulls
  },

  // Check if a user has any of the required submitter roles (roles live on the parent group for spaces)
  canUserSubmit: async function (userId) {
    const rolesData = this.get('submitter_roles')
    // If no roles are specified, anyone can submit
    if (!rolesData || rolesData.length === 0) return true

    const group = await this.group().fetch()
    if (!group) return false
    const roleScopeId = await Group.roleScopeId(group)

    // Check if user has any of the specified roles
    for (const roleInfo of rolesData) {
      const hasRole = await MemberGroupRole.where({
        user_id: userId,
        group_id: roleScopeId,
        group_role_id: roleInfo.id
      }).fetch()
      if (hasRole) return true
    }

    return false
  },

  // Check if a user has any of the required voter roles (roles live on the parent group for spaces)
  canUserVote: async function (userId, { transacting } = {}) {
    const rolesData = this.get('voter_roles')
    // If no roles are specified, anyone can vote
    if (!rolesData || rolesData.length === 0) return true

    const group = await this.group().fetch({ transacting })
    if (!group) return false
    const roleScopeId = await Group.roleScopeId(group, { transacting })

    // Check if user has any of the specified roles
    for (const roleInfo of rolesData) {
      const hasRole = await MemberGroupRole.query(q => {
        q.where({ user_id: userId, group_id: roleScopeId, group_role_id: roleInfo.id })
        // Inside a transaction, share-lock the role so it can't be removed until the transaction ends
        if (transacting) q.forShare()
      }).fetch({ transacting })
      if (hasRole) return true
    }

    return false
  }
}, {

  PHASES: {
    DRAFT: 'draft',
    PUBLISHED: 'published',
    SUBMISSIONS: 'submissions',
    DISCUSSION: 'discussion',
    VOTING: 'voting',
    COMPLETED: 'completed'
  },

  /**
   * Ensure a submission post is on the funding-round space and bump num_submissions.
   */
  addPost: async function (postOrId, fundingRoundOrId, userId, { transacting } = {}) {
    const postId = typeof postOrId === 'number' || typeof postOrId === 'string' ? postOrId : postOrId.get('id')
    const fundingRound = await (typeof fundingRoundOrId === 'object' ? fundingRoundOrId : FundingRound.find(fundingRoundOrId))
    if (!fundingRound) {
      throw new GraphQLError('Funding Round not found')
    }

    // Check if user has permission to submit
    if (userId) {
      const canSubmit = await fundingRound.canUserSubmit(userId)
      if (!canSubmit) {
        throw new GraphQLError('You do not have the required role to submit to this funding round')
      }
    }

    const spaceId = fundingRound.get('group_id')
    if (!spaceId) {
      throw new GraphQLError('Funding round space not found')
    }

    const existing = await bookshelf.knex('groups_posts')
      .where({ group_id: spaceId, post_id: postId })
      .transacting(transacting)
      .first()

    if (!existing) {
      const post = typeof postOrId === 'object' ? postOrId : await Post.find(postId, { transacting })
      if (!post) throw new GraphQLError('Post not found')
      await post.groups().attach(spaceId, { transacting })
    }

    await fundingRound.save({ num_submissions: fundingRound.get('num_submissions') + 1 }, { transacting })
    return fundingRound
  },

  // Check for phase transitions and perform them, sending notifications
  checkPhaseTransitions: async function () {
    const now = new Date()
    let transitionCount = 0

    const fetch = (statuses, column) => FundingRound.query(q => {
      q.join('groups', 'groups.id', 'funding_rounds.group_id')
      q.where('funding_rounds.deactivated_at', null)
      q.where('groups.active', true)
      q.whereIn('groups.status', statuses)
      q.whereNotNull(`funding_rounds.${column}`)
      q.where(`funding_rounds.${column}`, '<=', now)
    }).fetchAll()

    // Draft → published is explicit (Publish button), not date-driven.
    // Steps run in order so a round whose dates have all passed moves through several in one run.
    const steps = [
      { from: [FundingRound.PHASES.PUBLISHED], to: FundingRound.PHASES.SUBMISSIONS, column: 'submissions_open_at' },
      { from: [FundingRound.PHASES.SUBMISSIONS], to: FundingRound.PHASES.DISCUSSION, column: 'submissions_close_at' },
      { from: [FundingRound.PHASES.SUBMISSIONS, FundingRound.PHASES.DISCUSSION], to: FundingRound.PHASES.VOTING, column: 'voting_opens_at', distributeTokens: true },
      { from: [FundingRound.PHASES.VOTING], to: FundingRound.PHASES.COMPLETED, column: 'voting_closes_at' }
    ]

    for (const step of steps) {
      const rounds = await fetch(step.from, step.column)
      for (const round of rounds.models) {
        // Each round commits on its own so one failure can't undo or block the others,
        // and its notification is only queued once its new phase is saved
        try {
          const moved = await bookshelf.transaction(async transacting => {
            const currentPhase = await FundingRound.lockSpaceStatus(round, { transacting })
            if (!step.from.includes(currentPhase)) return false
            if (step.distributeTokens) await FundingRound.distributeTokens(round, { transacting })
            await round.setSpaceStatus(step.to, { transacting })
            return true
          })
          if (moved) {
            transitionCount++
            await FundingRound.queuePhaseNotifications([{ roundId: round.id, phase: step.to }])
          }
        } catch (error) {
          console.error(`Error moving funding round ${round.id} to ${step.to}:`, error)
        }
      }
    }

    return transitionCount
  },

  /**
   * Lock the round's space row and return its current phase, so a manual transition
   * and the cron can't move the same round at once.
   */
  lockSpaceStatus: async function (round, { transacting }) {
    const row = await bookshelf.knex('groups')
      .where({ id: round.get('group_id') })
      .forUpdate()
      .first('status')
      .transacting(transacting)
    const status = row && row.status
    return Object.values(FundingRound.PHASES).includes(status) ? status : FundingRound.PHASES.DRAFT
  },

  /** Queue phase-change emails. Call only after the transaction that changed the phase has committed. */
  queuePhaseNotifications: function (notifications) {
    return Promise.all((notifications || []).map(({ roundId, phase }) =>
      Queue.classMethod('FundingRound', 'sendPhaseTransitionNotifications', { roundId, phase })
    ))
  },

  create: async function (attrs, userId) {
    attrs.voting_method = attrs.voting_method || 'token_allocation_constant'
    if (attrs.min_token_allocation == null) attrs.min_token_allocation = 0
    if (attrs.max_token_allocation == null) attrs.max_token_allocation = 1

    return await bookshelf.transaction(async transacting => {
      const round = this.forge({ created_at: new Date(), updated_at: new Date(), ...attrs })
      await round.save({}, { transacting })

      // Create the special chat room for this round
      const topic = await Tag.findOrCreate('‡funding_round_' + round.id, { transacting })
      await Tag.addToGroup({ group_id: attrs.group_id, tag_id: topic.id, isSubscribing: true }, { transacting })

      // Add creator as a participant (space membership)
      await FundingRound.join(round, userId, { transacting })

      return round
    })
  },

  find: function (id) {
    if (!id) return Promise.resolve(null)
    return FundingRound.where({ id }).query(q => {
      q.where('deactivated_at', null)
    }).fetch()
  },

  /**
   * Join a funding round by joining its space. Returns the GroupMembership.
   */
  join: async function (roundOrId, userId, { transacting } = {}) {
    if (!transacting) {
      return bookshelf.transaction(async trx => {
        return await FundingRound.join(roundOrId, userId, { transacting: trx })
      })
    }

    const round = typeof roundOrId === 'object' ? roundOrId : await FundingRound.find(roundOrId)
    if (!round) {
      throw new GraphQLError('Funding Round not found')
    }

    const space = await round.group().fetch({ transacting })
    if (!space) {
      throw new GraphQLError('Funding round space not found')
    }

    let membership = await GroupMembership.forPair(userId, space, { includeInactive: true }).fetch({ transacting })
    if (membership && membership.get('active')) {
      return membership
    }

    const created = await space.addMembers([userId], { analyticsSource: GroupMembership.JoinSource.FUNDING_ROUND }, { transacting })
    membership = created[0] || await GroupMembership.forPair(userId, space).fetch({ transacting })
    await membership.save({ created_at: new Date() }, { patch: true, transacting })
    await round.save({ num_participants: (round.get('num_participants') || 0) + 1 }, { transacting })

    await FundingRound.grantLateJoinerTokens(round, userId, membership, { transacting })

    return membership
  },

  /**
   * Give someone who joins during voting their full token balance, when the round
   * allows late joiners and every voter gets the same number of tokens.
   */
  grantLateJoinerTokens: async function (round, userId, membership, { transacting } = {}) {
    if (!round || !membership || !userId) return
    const totalTokens = round.get('total_tokens')
    const canAllocate = round.get('allow_late_joiners') &&
      round.get('voting_method') === 'token_allocation_constant' &&
      totalTokens &&
      await round.spaceStatus({ transacting }) === FundingRound.PHASES.VOTING
    if (!canAllocate) return
    if (!await round.canUserVote(userId, { transacting })) return
    membership.addSetting({ tokensRemaining: totalTokens })
    await GroupMembership.mergeSettings(membership.id, { tokensRemaining: totalTokens }, { transacting })
  },

  /**
   * Leave a funding round by leaving its space (deactivates membership).
   * Votes and tokensRemaining are settled by Group.removeMembers so parent-group
   * cascade (and moderator removal) follow the same path.
   */
  leave: async function (roundId, userId) {
    return bookshelf.transaction(async transacting => {
      const round = await FundingRound.find(roundId)
      if (!round) {
        throw new GraphQLError('Funding round not found')
      }
      const space = await round.group().fetch({ transacting })
      if (!space) return null

      const membership = await participationMembership(round, userId, { transacting, includeInactive: true })
      if (!membership || !membership.get('active')) {
        return null
      }

      await space.removeMembers([userId], { transacting })
      return membership
    })
  },

  /**
   * Tell everyone watching this round's group that submission totals changed.
   * Only while voting, and only when the round is set to show votes as they come in.
   * The submissions page sits under the parent group, whose socket room those viewers are in.
   */
  broadcastVoteTotals: async function (roundOrId, postIds, { voterUserId, tokensAllocated, postId } = {}) {
    const round = typeof roundOrId === 'object' ? roundOrId : await FundingRound.find(roundOrId)
    if (!round || !round.get('show_realtime_votes')) return null

    const phase = await round.spaceStatus()
    if (phase !== FundingRound.PHASES.VOTING) return null

    const ids = [...new Set((postIds || []).map(id => parseInt(id, 10)).filter(Boolean))]
    if (ids.length === 0) return null

    const spaceId = round.get('group_id')
    const [postRows, roundRow, space] = await Promise.all([
      bookshelf.knex('posts_users')
        .whereIn('post_id', ids)
        .groupBy('post_id')
        .select('post_id')
        .sum('tokens_allocated_to as total'),
      bookshelf.knex('posts_users')
        .join('groups_posts', 'posts_users.post_id', 'groups_posts.post_id')
        .join('posts', 'posts.id', 'groups_posts.post_id')
        .where('groups_posts.group_id', spaceId)
        .where('posts.type', Post.Type.SUBMISSION)
        .sum('posts_users.tokens_allocated_to as total')
        .first(),
      round.group().fetch()
    ])

    const totalsByPost = {}
    postRows.forEach(row => { totalsByPost[String(row.post_id)] = parseInt(row.total, 10) || 0 })
    const payload = {
      groupId: String(spaceId),
      fundingRoundId: String(round.id),
      voterUserId: voterUserId ? String(voterUserId) : null,
      posts: ids.map(id => ({
        id: String(id),
        totalTokensAllocated: totalsByPost[String(id)] || 0,
        ...(voterUserId && String(id) === String(postId) ? { tokensAllocated: tokensAllocated || 0 } : {})
      })),
      totalTokensAllocated: parseInt(roundRow?.total, 10) || 0
    }

    const rooms = [Websockets.groupRoom(spaceId)]
    const parentId = space && space.get('parent_id')
    if (parentId) rooms.push(Websockets.groupRoom(parentId))
    await Promise.all(rooms.map(room => Websockets.pushToSockets(room, 'fundingRoundVotesUpdated', payload)))
    return { rooms, payload }
  },

  // Distribute tokens to all eligible participants via membership settings
  distributeTokens: async function (roundOrId, { transacting } = {}) {
    const round = typeof roundOrId === 'object' ? roundOrId : await FundingRound.find(roundOrId)

    if (!round) {
      throw new GraphQLError('Funding Round not found')
    }

    // Check if tokens have already been distributed (phase is voting or completed)
    const phase = await round.spaceStatus({ transacting })
    if (phase === FundingRound.PHASES.VOTING || phase === FundingRound.PHASES.COMPLETED) {
      return round
    }

    // Check if voting has opened (allow up to 1 minute tolerance for timing issues)
    const votingOpensAt = round.get('voting_opens_at')
    if (!votingOpensAt) {
      throw new GraphQLError('Voting has not been scheduled')
    }
    const votingDate = new Date(votingOpensAt)
    const now = new Date()
    const oneMinuteFromNow = new Date(now.getTime() + 60000) // 1 minute buffer
    if (votingDate > oneMinuteFromNow) {
      throw new GraphQLError('Voting has not opened yet')
    }

    const votingMethod = round.get('voting_method')
    const totalTokens = round.get('total_tokens')

    if (!totalTokens) {
      throw new GraphQLError('Total tokens not set for this round')
    }

    const spaceId = round.get('group_id')
    const memberships = await GroupMembership.query(q => {
      q.where({ group_id: spaceId, active: true })
    }).fetchAll({ transacting })

    if (memberships.length === 0) {
      throw new GraphQLError('No users in this round')
    }

    // Filter users by voter roles if specified
    const voterRolesData = round.get('voter_roles')
    let eligibleMemberships = memberships.models

    if (voterRolesData && voterRolesData.length > 0) {
      const eligibleChecks = await Promise.all(
        memberships.models.map(async (membership) => {
          const canVote = await round.canUserVote(membership.get('user_id'))
          return { membership, canVote }
        })
      )
      eligibleMemberships = eligibleChecks
        .filter(({ canVote }) => canVote)
        .map(({ membership }) => membership)

      if (eligibleMemberships.length === 0) {
        throw new GraphQLError('No users with required voter roles in this round')
      }
    }

    let tokensPerUser = totalTokens

    // Calculate tokens per user based on voting method
    if (votingMethod === 'token_allocation_divide') {
      tokensPerUser = Math.floor(totalTokens / eligibleMemberships.length)
    }

    // Distribute tokens to each eligible participant
    await GroupMembership.mergeSettings(eligibleMemberships.map(membership => membership.id), { tokensRemaining: tokensPerUser }, { transacting })

    return round
  },

  // Clear all token allocations and reset distribution status
  clearTokenDistribution: async function (roundOrId, { transacting } = {}) {
    const round = typeof roundOrId === 'object' ? roundOrId : await FundingRound.find(roundOrId)

    if (!round) {
      throw new GraphQLError('Funding Round not found')
    }

    const spaceId = round.get('group_id')

    // Reset all participant token balances on space memberships
    const memberships = await GroupMembership.query(q => {
      q.where({ group_id: spaceId, active: true })
    }).fetchAll({ transacting })

    await GroupMembership.mergeSettings(memberships.pluck('id'), { tokensRemaining: 0 }, { transacting })

    // Clear all token allocations on submissions
    const submissions = await round.submissions().fetch({ transacting })
    const submissionIds = submissions.pluck('id')

    if (submissionIds.length > 0) {
      await bookshelf.knex('posts_users')
        .whereIn('post_id', submissionIds)
        .update({ tokens_allocated_to: 0 })
        .transacting(transacting)
    }

    return round
  },

  // Notification methods
  sendPhaseTransitionNotifications,
  sendReminderNotifications,
  notifyStewardsOfSubmission
})
