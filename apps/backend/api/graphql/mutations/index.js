import { GraphQLError } from 'graphql'
import { isEmpty, mapKeys, omit, pick, snakeCase, size, trim } from 'lodash'
import { v4 as uuidv4 } from 'uuid'
import { SKILL_MAX_LENGTH } from '@hylo/shared'
import convertGraphqlData from './convertGraphqlData'
import { startEmailChange, validateEmailChange } from './emailChange'
import { pushToSockets, userRoom } from '../../services/Websockets'
import { groupIdsForPost, track, trackReaction } from '../../../lib/analytics/track'
import { EVENT_TYPES } from '../../../lib/analytics/trackActivity'
import { saveTimezone } from '../../../lib/group/digest2/localMorning'

export {
  createAffiliation,
  deleteAffiliation
} from './affiliation'
export {
  saveDraft,
  deleteDraft
} from './draft'
export {
  grantContentAccess,
  revokeContentAccess,
  refundContentAccess,
  recordStripePurchase
} from './contentAccess'
export {
  createUserProfileLink,
  updateUserProfileLink,
  deleteUserProfileLink,
  reorderUserProfileLinks
} from './userProfileLink'
export {
  createComment,
  createMessage,
  deleteComment,
  canDeleteComment,
  updateComment,
  canUpdateComment
} from './comment'
export {
  createGroupView,
  updateGroupView,
  updateGroupViewUser,
  deleteGroupView,
  reorderGroupView,
  setGroupViewHidden,
  setHomeView,
  markViewAsRead,
  markGroupAsRead,
  updateViewSettings,
  addPostToView,
  removePostFromView,
  reorderViewPost,
  designGroupViewTurn,
  suggestGroupViews,
  groupViewDesignSession,
  saveGroupViewDesignSession,
  deleteGroupViewDesignSession
} from './group_views'
export {
  askGroupAssistant,
  askGroupQuestion,
  assistantForMember,
  groupAssistant,
  markGroupAssistantDraftPosted,
  saveGroupAssistantVoiceNote,
  setGroupAssistantConsent,
  summarizeGroupChat,
  updateGroupAssistantSettings,
  updateGroupAssistantVoice
} from './group_assistant'
export {
  createSpace,
  updateSpace,
  archiveSpace,
  deleteSpace,
  joinSpace,
  convertSpaceToChildGroup,
  convertGroupToSpace,
  convertChatSpaceToDiscussion
} from './spaces'
export {
  respondToEvent,
  invitePeopleToEvent
} from './event'
export {
  acceptGroupRelationshipInvite,
  addMember,
  cancelGroupRelationshipInvite,
  createGroup,
  invitePeerRelationship,
  deleteGroup,
  deleteGroupRelationship,
  deletePeerRelationship,
  deleteGroupTopic,
  inviteGroupToGroup,
  joinGroup,
  createGroupInviteLink,
  updateGroupInviteLink,
  deleteGroupInviteLink,
  rejectGroupRelationshipInvite,
  removeMember,
  unblockMember,
  updateGroup,
  updateGroupTheme,
  importGroupThemeFromUrl,
  updatePeerRelationship
} from './group'
export {
  createInvitation,
  expireInvitation,
  resendInvitation,
  reinviteAll,
  useInvitation
} from './invitation'
export {
  acceptJoinRequest,
  cancelJoinRequest,
  createJoinRequest,
  declineJoinRequest
} from './join_request'
export {
  findOrCreateLocation
} from './location'
export { rejoinGroup, updateAllMemberships, updateMembership } from './membership'
export { registerDevice } from './mobile'
export {
  completePost,
  createPost,
  followPost,
  fulfillPost,
  unfollowPost,
  unfulfillPost,
  setProposalOptions,
  addProposalVote,
  removeProposalVote,
  swapProposalVote,
  updatePost,
  updateProposalOptions,
  updateProposalOutcome,
  deletePost,
  pinPost
} from './post'
export {
  savePost,
  unsavePost
} from './savePost'
export {
  createModerationAction,
  clearModerationAction,
  recordClickthrough
} from './moderation_actions'
export {
  assignTask,
  createTaskStatus,
  deleteTaskStatus,
  moveTask,
  unassignTask,
  undoTaskDone,
  updateTaskStatus
} from './task'
export { convertProjectToSpace } from './projectSpace'
export {
  addPeopleToProjectRole,
  createProject,
  createProjectRole,
  deleteProjectRole,
  joinProject,
  leaveProject,
  processStripeToken
} from './project'
export {
  addGroupResponsibility,
  updateGroupResponsibility,
  deleteGroupResponsibility,
  addResponsibilityToRole,
  removeResponsibilityFromRole
} from './responsibilities'
export {
  addGroupRole,
  addRoleToMember,
  removeRoleFromMember,
  updateGroupRole
} from './role'
export { deleteSavedSearch, createSavedSearch } from './savedSearch'
export {
  createTopic,
  subscribe
} from './topic'
export {
  createTrack,
  deleteTrack,
  duplicateTrack,
  enrollInTrack,
  leaveTrack,
  updateTrack
} from './track'
export {
  allocateTokensToSubmission,
  createFundingRound,
  deleteFundingRound,
  doPhaseTransition,
  joinFundingRound,
  leaveFundingRound,
  updateFundingRound
} from './fundingRound'
export { metricPeople, recordEvents, retentionExplore } from './analytics'
export {
  blockUser,
  deactivateUser,
  deleteUser,
  login,
  logout,
  reactivateUser,
  register,
  registerStripeAccount,
  sendEmailVerification,
  sendPasswordReset,
  unblockUser,
  updateStripeAccount,
  verifyEmail
} from './user'
export {
  cancelEmailChange,
  verifyEmailChange
} from './emailChange'
export {
  createZapierTrigger,
  deleteZapierTrigger
} from './zapier'
export {
  createStripeConnectedAccount,
  createStripeAccountLink,
  createStripeOffering,
  updateStripeOffering,
  createStripeCheckoutSession,
  checkStripeStatus,
  fulfillStripeCheckoutSession
} from './stripe'
export {
  activateHyloProCheckoutSession,
  createHyloProCheckoutSession,
  createHyloProPortalSession
} from './hyloPro'
export {
  hyloProMetrics,
  hyloProSubscriptions,
  hyloProGroups,
  hyloProPayments,
  hyloProChargeEvents,
  grantHyloPro,
  updateHyloProGrant,
  revokeHyloProGrant,
  cancelHyloProSubscription,
  resumeHyloProSubscription,
  extendHyloProSubscription,
  refundHyloProPayment
} from './hyloProAdmin'
export {
  membershipChangeCommit
} from './membershipChange'
export {
  addEmailEnabledTester,
  removeEmailEnabledTester
} from './emailEnabledTesters'
export {
  createSiteBanner,
  updateSiteBanner,
  publishSiteBanner,
  unpublishSiteBanner,
  deleteSiteBanner,
  dismissSiteBanner
} from './siteBanners'
export {
  requestPublicListing,
  reviewPublicListingRequest,
  publicListingRequests
} from './publicListingRequest'
export { default as findOrCreateThread } from '../../models/post/findOrCreateThread'
export { muteMessageThread, unmuteMessageThread } from './messageThread'

export async function updateMe (sessionId, userId, changes, { ip, isAdminLogin } = {}) {
  const user = await User.find(userId)
  if (!user) throw new GraphQLError('User not found')

  const convertedChanges = convertGraphqlData(changes)

  // A new email address only replaces the current one once it has been verified (see ./emailChange).
  // Check it before saving anything else, so an invalid or duplicate email still fails the whole update.
  let newEmail
  if (convertedChanges.email !== undefined) {
    newEmail = await validateEmailChange(user, convertedChanges.email, { ip })
    delete convertedChanges.email
  }

  // Generate calendar token if RSVP calendar subscription is enabled and token doesn't exist
  if (convertedChanges.settings?.rsvp_calendar_sub) {
    !user.get('calendar_token') && (convertedChanges.calendar_token = uuidv4())
    Queue.classMethod('User', 'createRsvpCalendarSubscription', { userId: user.id })
  }
  // if disabling, the subscription will become empty, same as unsubscribing
  if (convertedChanges.settings?.rsvp_calendar_sub === false && user.get('calendar_token')) {
    Queue.classMethod('User', 'createRsvpCalendarSubscription', { userId: user.id })
  }

  // Saved separately, because it has its own check and decides when email digests are sent
  const timezone = convertedChanges.settings?.timezone
  if (timezone !== undefined) convertedChanges.settings = omit(convertedChanges.settings, 'timezone')

  const savedUser = await user.validateAndSave(sessionId, convertedChanges)
  // An admin logged in as this person reports the admin's time zone
  if (timezone && !isAdminLogin && await saveTimezone(userId, timezone)) await savedUser.refresh()
  if (newEmail) await startEmailChange(savedUser, newEmail, { ip })
  return savedUser
}

export async function allowGroupInvites (userId, groupId, data) {
  if (!await GroupMembership.hasResponsibility(userId, groupId, Responsibility.constants.RESP_ADMINISTRATION)) {
    throw new GraphQLError('You do not have permission to do that')
  }
  return Group.where('id', groupId).fetch()
    .then(g => g.addSetting({ allow_group_invites: data }, true))
    .then(() => ({ success: true }))
}

export async function leaveGroup (userId, groupId) {
  const group = await Group.find(groupId)
  const user = await User.find(userId)
  await user.leaveGroup(group)
  return groupId
}

export async function findOrCreateLinkPreviewByUrl ({ url }) {
  const hyloAttrs = await LinkPreview.attrsForHyloUrl(url)
  if (hyloAttrs) {
    let preview = await LinkPreview.find(url)
    if (!preview) {
      try {
        preview = await LinkPreview.forge({ url, created_at: new Date() }).save()
      } catch (err) {
        if (err.message && err.message.includes('duplicate key value')) {
          preview = await LinkPreview.find(url)
        } else {
          throw err
        }
      }
    }
    if (!preview) return
    return preview.save({ ...hyloAttrs, done: true, updated_at: new Date() })
  }

  const preview = await LinkPreview.find(url)

  if (!preview) return LinkPreview.queue(url)
  if (!preview.get('done')) return

  return preview
}

export async function updateGroupTopic (userId, id, data) {
  const whitelist = mapKeys(pick(data, ['visibility', 'isDefault']), (v, k) => snakeCase(k))
  if (isEmpty(whitelist)) return null

  const groupTag = await GroupTag.where({ id }).fetch()
  if (!groupTag || !await GroupMembership.hasResponsibility(userId, groupTag.get('group_id'), Responsibility.constants.RESP_ADMINISTRATION)) {
    throw new GraphQLError('You do not have permission to do that')
  }

  return GroupTag.query().where({ id }).update(whitelist)
    .then(() => ({ success: true }))
}

export function updateGroupTopicFollow (userId, { id, data }) {
  // TopicFollow unread (newPostCount / lastReadPostId) is obsolete — GroupViews own unread now.
  // Keep this mutation for any remaining callers but ignore unread fields.
  return Promise.resolve({ success: true })
}

export async function updateTopicFollow (userId, { id, data }) {
  const tagFollow = await TagFollow.where({ id }).fetch()
  if (!tagFollow) return null

  const whitelist = {}
  // Notification settings only — unread tracking moved to GroupViewUser
  if (['all', 'none', 'important'].includes(data.settings?.notifications)) {
    const newSettings = tagFollow.settings || {}
    newSettings.notifications = data.settings.notifications
    whitelist.settings = JSON.stringify(newSettings)
  }

  if (isEmpty(whitelist)) return tagFollow
  return tagFollow.save(whitelist)
}

export function markActivityRead (userId, activityid) {
  return Activity.find(activityid)
    .then(a => {
      if (a.get('reader_id') !== userId) return
      return a.save({ unread: false })
    })
}

export function markAllActivitiesRead (userId) {
  return Activity.query().where('reader_id', userId).update({ unread: false })
    .then(() => ({ success: true }))
}

export async function markThreadRead (root, { messageThreadId }, context) {
  const messageThread = await Post.find(messageThreadId)
  await messageThread.markAsRead(context.currentUserId)
  return messageThread
}

export async function markThreadUnread (root, { messageThreadId }, context) {
  const messageThread = await Post.find(messageThreadId)
  await messageThread.markAsUnread(context.currentUserId)
  return messageThread
}

export function unlinkAccount (userId, provider) {
  return User.find(userId)
    .then(user => {
      if (!user) throw new GraphQLError(`Couldn't find user with id ${userId}`)
      return user.unlinkAccount(provider)
    })
    .then(() => ({ success: true }))
}

async function createSkill (name) {
  name = trim(name)
  if (isEmpty(name)) {
    throw new GraphQLError('Skill cannot be blank')
  } else if (size(name) > SKILL_MAX_LENGTH) {
    throw new GraphQLError(`Skill must be ${SKILL_MAX_LENGTH} characters or fewer`)
  }
  let skill
  try {
    skill = await Skill.forge({ name }).save()
  } catch (err) {
    if (!err.message || !err.message.includes('duplicate')) {
      throw err
    }
    skill = await Skill.find(name)
  }
  return skill
}

export async function addSkill (userId, name) {
  const skill = await createSkill(name)

  try {
    await skill.users().attach({ user_id: userId })
  } catch (err) {
    if (!err.message || !err.message.includes('duplicate')) {
      throw err
    }
  }

  return skill
}

export async function addSkillToLearn (userId, name) {
  const skill = await createSkill(name)

  try {
    await skill.usersLearning().attach({ user_id: userId, type: Skill.Type.LEARNING })
  } catch (err) {
    if (!err.message || !err.message.includes('duplicate')) {
      throw err
    }
  }

  return skill
}

export async function addSuggestedSkillToGroup (userId, groupId, name) {
  const group = await Group.find(groupId)
  if (!group) throw new GraphQLError('Invalid group')
  const isAdministrator = await GroupMembership.hasResponsibility(userId, group, Responsibility.constants.RESP_ADMINISTRATION, {})
  if (!isAdministrator) throw new GraphQLError('You don\'t have permission to add skill to group')

  const skill = await createSkill(name)

  try {
    await group.suggestedSkills().attach({ skill_id: skill.id })
  } catch (err) {
    if (!err.message || !err.message.includes('duplicate')) {
      throw err
    }
  }

  return skill
}

export function removeSkill (userId, skillIdOrName) {
  return Skill.find(skillIdOrName)
    .then(skill => {
      if (!skill) throw new GraphQLError(`Couldn't find skill with ID or name ${skillIdOrName}`)
      return skill.users().detach({ user_id: userId, type: Skill.Type.HAS })
    })
    .then(() => ({ success: true }))
}

export function removeSkillToLearn (userId, skillIdOrName) {
  return Skill.find(skillIdOrName)
    .then(skill => {
      if (!skill) throw new GraphQLError(`Couldn't find skill with ID or name ${skillIdOrName}`)
      return skill.usersLearning().detach({ user_id: userId, type: Skill.Type.LEARNING })
    })
    .then(() => ({ success: true }))
}

export async function removeSuggestedSkillFromGroup (userId, groupId, skillIdOrName) {
  const group = await Group.find(groupId)
  if (!group) throw new GraphQLError('Invalid group')
  const isAdministrator = await GroupMembership.hasResponsibility(userId, group, Responsibility.constants.RESP_ADMINISTRATION)
  if (!isAdministrator) throw new GraphQLError('You don\'t have permission to remove skill from group')

  return Skill.find(skillIdOrName)
    .then(skill => {
      if (!skill) throw new GraphQLError(`Couldn't find skill with ID or name ${skillIdOrName}`)
      return group.suggestedSkills().detach({ skill_id: skill.id })
    })
    .then(() => ({ success: true }))
}

// TODO COMOD: This need to be left in place to handle comments and members flags. Although it doesn't seem like you can flag comments or members in EVO atm...
export function flagInappropriateContent (userId, { category, reason, linkData }) {
  let link
  // TODO use FlaggedItem.Type
  switch (trim(linkData.type)) {
    case 'post':
      link = Frontend.Route.post(linkData.id, linkData.slug)
      break
    case 'comment':
      link = Frontend.Route.thread(linkData.id)
      break
    case 'member':
      link = Frontend.Route.profile(linkData.id)
      break
    default:
      return Promise.reject(new Error('Invalid Link Type'))
  }

  return FlaggedItem.create({
    user_id: userId,
    category,
    reason,
    link,
    object_id: linkData.id,
    object_type: linkData.type
  })
    .tap(flaggedItem => Queue.classMethod('FlaggedItem', 'notifyModerators', { id: flaggedItem.id }))
    .then(() => ({ success: true }))
}

export function messageGroupStewards (userId, groupId) {
  return Group.messageStewards(userId, groupId)
}

// Notify other people in a direct-message thread that reactions on a message changed
async function pushCommentReactionUpdate (comment, userId) {
  const postId = comment.get('post_id')
  if (!postId) return

  const thread = await Post.find(postId)
  if (!thread) return
  const followers = await thread.followers().fetch().then(x => x.models)
  const excludingSender = followers.map(x => x.id).filter(id => id !== userId)

  await comment.load(['reactions.user'])
  const commentReactions = comment.related('reactions').map(reaction => {
    const user = reaction.related('user')
    return {
      id: reaction.id,
      emojiFull: reaction.get('emoji_full'),
      user: user?.id
        ? { id: user.id, name: user.get('name') }
        : null
    }
  })

  const response = {
    id: comment.id,
    createdAt: (comment.get('created_at') || new Date()).toString(),
    editedAt: comment.get('edited_at') ? comment.get('edited_at').toString() : undefined,
    creator: comment.get('user_id'),
    messageThread: postId,
    text: comment.get('text'),
    commentReactions
  }

  excludingSender.forEach(participantId =>
    pushToSockets(userRoom(participantId), 'messageUpdated', response))
}

/** Looks up the reaction row just saved and writes it to the activity log. */
function recordReaction (userId, entity, entityType) {
  const write = async () => {
    const reaction = await bookshelf.knex('reactions')
      .where({ user_id: userId, entity_id: entity.id, entity_type: entityType })
      .orderBy('id', 'desc')
      .first()
    if (!reaction) return
    const post = entityType === 'comment' ? await Post.find(entity.get('post_id')) : entity
    const groupIds = post ? await groupIdsForPost(post.id) : []
    trackReaction({
      userId,
      reaction,
      post,
      groupIds,
      targetUserId: entity.get('user_id'),
      commentId: entityType === 'comment' ? entity.id : null
    })
  }
  write().catch(() => {})
}

export function reactOn (userId, entityId, data, context) {
  const lookUp = {
    post: Post,
    comment: Comment
  }
  const { entityType } = data
  if (!['post', 'comment'].includes(entityType)) {
    throw new Error('entityType invalid: you need to say its a post or a comment')
  }
  return lookUp[entityType].find(entityId)
    .then(async entity => {
      const result = await entity.addReaction(userId, data.emojiFull)
      if (result) recordReaction(userId, entity, entityType)

      // Note subscriptions for reactions on posts are handled by the postUpdates subscription

      // If reacting to a comment, publish to comments subscription
      if (entityType === 'comment' && context?.pubSub) {
        const comment = await Comment.find(entityId, { withRelated: ['post'] })
        const postId = comment.get('post_id')

        if (process.env.NODE_ENV === 'development') {
          console.log(`📡 Publishing comment reaction update for comment ${entityId} on post ${postId}`)
        }

        context.pubSub.publish(`comments:postId:${postId}`, { comment })

        // Also publish to parent comment if this is a threaded comment
        const parentCommentId = comment.get('comment_id')
        if (parentCommentId) {
          context.pubSub.publish(`comments:commentId:${parentCommentId}`, { comment })
        }

        await pushCommentReactionUpdate(comment, userId)
      }

      return result
    })
}

export function deleteReaction (userId, entityId, data, context) {
  const lookUp = {
    post: Post,
    comment: Comment
  }
  const { entityType } = data
  if (!['post', 'comment'].includes(entityType)) {
    throw new Error('entityType invalid: you need to say its a post or a comment')
  }
  return lookUp[entityType].find(entityId)
    .then(async entity => {
      const reaction = await bookshelf.knex('reactions')
        .where({ user_id: userId, entity_id: entity.id, entity_type: entityType })
        .first()
      const result = await entity.deleteReaction(userId, data.emojiFull)
      if (reaction) {
        const post = entityType === 'comment' ? await Post.find(entity.get('post_id')) : entity
        const groupIds = post ? await groupIdsForPost(post.id) : []
        track({
          type: EVENT_TYPES.REACTION_REMOVED,
          userId,
          groupIds: post && post.get('type') === 'thread' ? [] : groupIds,
          object: { type: 'reaction', id: reaction.id },
          postId: post ? post.id : null,
          postType: post ? post.get('type') : null,
          properties: entityType === 'comment' ? { commentId: entity.id } : null
        })
      }

      // Note subscriptions for reactions on posts are handled by the postUpdates subscription

      // If deleting reaction from a comment, publish to comments subscription
      if (entityType === 'comment' && context?.pubSub) {
        const comment = await Comment.find(entityId, { withRelated: ['post'] })
        const postId = comment.get('post_id')

        if (process.env.NODE_ENV === 'development') {
          console.log(`📡 Publishing comment reaction deletion for comment ${entityId} on post ${postId}`)
        }

        context.pubSub.publish(`comments:postId:${postId}`, { comment })

        // Also publish to parent comment if this is a threaded comment
        const parentCommentId = comment.get('comment_id')
        if (parentCommentId) {
          context.pubSub.publish(`comments:commentId:${parentCommentId}`, { comment })
        }

        await pushCommentReactionUpdate(comment, userId)
      }

      return result
    })
}

export async function removePost (userId, postId, groupIdOrSlug) {
  const group = await Group.find(groupIdOrSlug)
  return Promise.join(
    Post.find(postId),
    GroupMembership.hasResponsibility(userId, group, Responsibility.constants.RESP_MANAGE_CONTENT),
    (post, isModerator) => {
      if (!post) throw new GraphQLError(`Couldn't find post with id ${postId}`)
      if (!isModerator) throw new GraphQLError('You don\'t have permission to remove this post')
      return post.removeFromGroup(groupIdOrSlug)
    })
    .then(() => ({ success: true }))
}
