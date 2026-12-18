import { GraphQLError } from 'graphql'
import { PINNABLE_VIEW_TYPES, MAX_PINNED_POSTS_PER_VIEW } from '@hylo/shared'
import validatePostData from '../../models/post/validatePostData'
import underlyingCreatePost from '../../models/post/createPost'
import underlyingUpdatePost from '../../models/post/updatePost'
import {
  assertCanFulfillPost,
  notifyAuthorOfModeratorFulfillment
} from '../../models/post/postFulfillmentPermissions'
import {
  assertCanAllowGroupAdminEdits,
  assertCanEditPost,
  isPostCreator
} from '../../models/post/postEditPermissions'
import { deleteDraftAfterCreate, deletePostDraftForCreate } from './draft'
import { pushTaskUpdated } from '../../models/task/liveUpdates'
import { assertTaskPlacements } from '../../models/task/placement'
import { setTaskDone } from './task'

export async function completePost (userId, postId, completionResponse) {
  const post = await Post.find(postId)
  if (!post) throw new GraphQLError('Post not found')

  let response = completionResponse
  if (typeof completionResponse === 'string') {
    try {
      response = JSON.parse(completionResponse)
    } catch (e) {
      // Not JSON (the column is jsonb, so it can't be stored as is): treat it as a single response
      response = [completionResponse]
    }
  }

  // Text responses are rich text editor HTML, which clients render as HTML
  const jsonResponse = JSON.stringify(Post.sanitizeCompletionResponse(post.get('completion_action'), response))

  await post.complete(userId, jsonResponse)
  return Post.find(postId)
}

// Project stays a post type (Q-74), but new project posts are refused (X-12): a project is now
// a task, or a space for a larger project. Existing project posts can still be read and edited.
export const NO_NEW_PROJECTS_MESSAGE = 'Projects can no longer be created. Create a task, or a space for a larger project.'

export function createPost (userId, data) {
  // Only an older client still sends the project type: refuse it rather than save it as a
  // project or silently turn it into a task
  if (data?.type === Post.Type.PROJECT) return Promise.reject(new GraphQLError(NO_NEW_PROJECTS_MESSAGE))
  return convertGraphqlPostData(data)
    .tap(convertedData => validatePostData(userId, convertedData))
    .tap(convertedData => convertedData.groupAdminsCanEdit && assertCanAllowGroupAdminEdits(userId, convertedData.group_ids))
    .tap(convertedData => assertTaskPlacements(userId, {
      groupIds: convertedData.group_ids,
      placements: convertedData.taskPlacements,
      type: convertedData.type
    }))
    .then(async validatedData => {
      const createdPost = await underlyingCreatePost(userId, validatedData)
      if (createdPost.get('type') === Post.Type.TASK) await pushTaskUpdated(createdPost.id, userId)
      await deleteDraftAfterCreate(() => deletePostDraftForCreate(userId, {
        groupId: validatedData.group_ids?.[0],
        topicName: validatedData.type === 'chat' ? validatedData.topicNames?.[0] : null,
        postType: validatedData.type || null
      }))
      return createdPost
    })
}

export function deletePost (userId, postId) {
  return Post.find(postId)
    .then(post => {
      if (!post) {
        throw new GraphQLError('Post does not exist')
      }
      if (post.get('user_id') !== userId) {
        throw new GraphQLError("You don't have permission to modify this post")
      }
      const isEvent = post.isEvent()
      const isChat = post.get('type') === Post.Type.CHAT
      const isTask = post.get('type') === Post.Type.TASK
      // Rebuild the hour card before the response, so a refresh does not bring
      // back a notice whose only chats are already deleted. The queued job is
      // a backup when this request never reaches the rebuild.
      return Post.deactivate(postId).then(async () => {
        // The task leaves its boards; its groups_posts rows stay, so its boards can still be found
        if (isTask) await pushTaskUpdated(postId, userId)
        if (!isChat) return isEvent
        return Post.upsertChatActivityNotice({ postId }).then(() => isEvent)
      })
    })
    .then(isEvent => {
      isEvent && Queue.classMethod('Post', 'processEventDeleted', { postId })
      return { success: true }
    })
}

export async function updatePost (userId, { id, data }) {
  const post = id && await Post.find(id)
  await assertCanEditPost(userId, post)
  const convertedData = await convertGraphqlPostData(data)
  if (isPostCreator(userId, post)) {
    await validatePostData(userId, convertedData)
    if (convertedData.groupAdminsCanEdit && !post.get('group_admins_can_edit')) {
      await assertCanAllowGroupAdminEdits(userId, convertedData.group_ids)
    }
  } else {
    // Other editors can change the content, but only the creator decides where it is
    // posted and who else can edit it. The post stays in its groups, so they don't need
    // to be a member of every one of them.
    await post.load('groups')
    convertedData.group_ids = post.relations.groups.pluck('id')
    delete convertedData.groupAdminsCanEdit
    await validatePostData(userId, convertedData, { skipMembershipCheck: true })
  }
  const updated = await underlyingUpdatePost(userId, id, convertedData)
  if (post.get('type') === Post.Type.TASK) await pushTaskUpdated(post.id, userId)
  return updated
}

export async function fulfillPost (userId, postId) {
  const post = await Post.find(postId)
  if (post?.get('type') === Post.Type.TASK) return setTaskDone(userId, { postId, done: true })
  await assertCanFulfillPost(userId, post)
  const isModeratorAction = post.get('user_id') !== userId
  await post.fulfill()
  Post.afterRelatedMutation(postId, { changeContext: 'completion' })
  if (isModeratorAction) {
    await notifyAuthorOfModeratorFulfillment({ post, actorId: userId, fulfilled: true })
  }
  return { success: true }
}

export async function unfulfillPost (userId, postId) {
  const post = await Post.find(postId)
  if (post?.get('type') === Post.Type.TASK) return setTaskDone(userId, { postId, done: false })
  await assertCanFulfillPost(userId, post)
  const isModeratorAction = post.get('user_id') !== userId
  await post.unfulfill()
  Post.afterRelatedMutation(postId, { changeContext: 'completion' })
  if (isModeratorAction) {
    await notifyAuthorOfModeratorFulfillment({ post, actorId: userId, fulfilled: false })
  }
  return { success: true }
}

export async function addProposalVote ({ userId, postId, optionId }) {
  if (!userId || !postId || !optionId) throw new GraphQLError(`Missing required parameters: ${JSON.stringify({ userId, postId, optionId })}`)

  const authorized = await Post.isVisibleToUser(postId, userId)
  if (!authorized) throw new GraphQLError("You don't have permission to vote on this post")

  return Post.find(postId)
    .then(async post => {
      if (post.get('proposal_status') !== Post.Proposal_Status.VOTING && post.get('proposal_status') !== Post.Proposal_Status.CASUAL) throw new GraphQLError('Cannot vote on a proposal that is in discussion or completed')
      await post.addFollowers([userId])
      return post.addProposalVote({ userId, optionId })
    })
    .catch((err) => { throw new GraphQLError(`adding of vote failed: ${err}`) })
    .then(() => ({ success: true }))
}

export async function removeProposalVote ({ userId, postId, optionId }) {
  if (!userId || !postId || !optionId) throw new GraphQLError(`Missing required parameters: ${JSON.stringify({ userId, postId, optionId })}`)

  const authorized = await Post.isVisibleToUser(postId, userId)
  if (!authorized) throw new GraphQLError("You don't have permission to vote on this post")
  return Post.find(postId)
    .then(post => {
      if (post.get('proposal_status') !== Post.Proposal_Status.VOTING && post.get('proposal_status') !== Post.Proposal_Status.CASUAL) throw new GraphQLError('Cannot vote on a proposal that is in discussion or completed')
      return post.removeProposalVote({ userId, optionId })
    })
    .catch((err) => { throw new GraphQLError(`removal of vote failed: ${err}`) })
    .then(() => ({ success: true }))
}

export async function setProposalOptions ({ userId, postId, options }) {
  if (!userId || !postId || !options) throw new GraphQLError(`Missing required parameters: ${JSON.stringify({ userId, postId, options })}`)
  await assertCanEditPost(userId, await Post.find(postId))
  return Post.find(postId)
    .then(post => {
      if (post.get('proposal_status') !== Post.Proposal_Status.DISCUSSION) throw new GraphQLError("Proposal options cannot be changed unless the proposal is in 'discussion'")
      return post.setProposalOptions({ options })
    })
    .catch((err) => { throw new GraphQLError(`setting of options failed: ${err}`) })
    .then(() => ({ success: true }))
}

export async function updateProposalOptions ({ userId, postId, options }) {
  if (!userId || !postId || !options) throw new GraphQLError(`Missing required parameters: ${JSON.stringify({ userId, postId, options })}`)
  await assertCanEditPost(userId, await Post.find(postId))
  return Post.find(postId)
    .then(post => {
      if (post.get('proposal_status') === Post.Proposal_Status.COMPLETED && post.get('proposal_status') !== Post.Proposal_Status.CASUAL) throw new GraphQLError("Proposal options cannot be changed once a proposal is complete'")
      return post.updateProposalOptions({ options, userId })
    })
    .catch((err) => { throw new GraphQLError(`setting of options failed: ${err}`) })
    .then(() => ({ success: true }))
}

export async function swapProposalVote ({ userId, postId, removeOptionId, addOptionId }) {
  if (!userId || !postId || !removeOptionId || !addOptionId) throw new GraphQLError(`Missing required parameters: ${JSON.stringify({ userId, postId, removeOptionId, addOptionId })}`)
  const authorized = await Post.isVisibleToUser(postId, userId)
  if (!authorized) throw new GraphQLError("You don't have permission to vote on this post")
  if (removeOptionId === addOptionId) throw new GraphQLError('You cannot swap a vote for the same option')

  const post = await Post.find(postId)
  if (!post) throw new GraphQLError(`Couldn't find post for ${postId}`)
  if (post.get('proposal_status') !== Post.Proposal_Status.VOTING && post.get('proposal_status') !== Post.Proposal_Status.CASUAL) throw new GraphQLError('Cannot vote on a proposal that is in discussion or completed')

  try {
    await post.removeProposalVote({ userId, optionId: removeOptionId })
    await post.addProposalVote({ userId, optionId: addOptionId })
    return { success: true }
  } catch (err) {
    throw new GraphQLError(`swap of vote failed: ${err}`)
  }
}

export async function updateProposalOutcome ({ userId, postId, proposalOutcome }) {
  const post = await Post.find(postId)
  await assertCanEditPost(userId, post)
  await post.updateProposalOutcome(proposalOutcome)
  return { success: true }
}

async function findPostToFollow (userId, postId) {
  const post = await Post.find(postId)
  if (!post || !(await Post.isVisibleToUser(postId, userId))) throw new GraphQLError('Post not found')
  if (post.get('type') === Post.Type.THREAD) throw new GraphQLError('Message threads can be muted but not unfollowed')
  return post
}

export async function followPost (userId, postId) {
  const post = await findPostToFollow(userId, postId)
  await post.addFollowers([userId])
  return Post.find(postId)
}

// Keeps the posts_users row active so saved and read state survive
export async function unfollowPost (userId, postId) {
  const post = await findPostToFollow(userId, postId)
  await post.updateFollowers([userId], { following: false })
  return Post.find(postId)
}

export async function pinPost (userId, postId, viewId) {
  const view = await GroupView.where({ id: viewId }).fetch()
  if (!view) throw new GraphQLError("Couldn't find view")

  if (!PINNABLE_VIEW_TYPES.includes(view.get('type'))) {
    throw new GraphQLError('Posts cannot be pinned to this view')
  }

  const group = await Group.find(view.get('group_id'))
  const isModerator = await GroupMembership.hasResponsibility(userId, group, Responsibility.constants.RESP_MANAGE_CONTENT)
  if (!isModerator) throw new GraphQLError("You don't have permission to modify this group")

  const postMembership = await PostMembership.find(postId, group.id)
  if (!postMembership) throw new GraphQLError("Couldn't find post in this group")

  const existing = await GroupViewPin.find(viewId, postId)
  if (existing) {
    await existing.destroy()
    return { success: true }
  }

  const count = await GroupViewPin.countForView(viewId)
  if (count >= MAX_PINNED_POSTS_PER_VIEW) {
    throw new GraphQLError('You can pin up to 3 posts in this view')
  }

  await GroupViewPin.create({
    view_id: viewId,
    post_id: postId,
    pinned_at: new Date()
  })
  return { success: true }
}

// converts input data from the way it's received in GraphQL to the format that
// the legacy code expects -- this sort of thing can be removed/refactored once
// hylo-redux is no longer in use
function convertGraphqlPostData (data) {
  return Promise.resolve(Object.assign({
    name: data.title,
    description: data.details,
    link_preview_id: data.linkPreviewId,
    link_preview_featured: data.linkPreviewFeatured,
    skip_link_preview: data.skipLinkPreview,
    group_ids: data.groupIds,
    parent_post_id: data.parentPostId,
    location_id: data.locationId,
    location: data.location,
    meeting_link: data.meetingLink,
    is_public: data.isPublic
  }, data))
}
