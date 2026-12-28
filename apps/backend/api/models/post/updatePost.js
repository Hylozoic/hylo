import { GraphQLError } from 'graphql'
import setupPostAttrs from './setupPostAttrs'
import updateChildren from './updateChildren'
import { isEqual } from 'lodash'
import {
  updateGroups,
  updateAllMedia,
  updateFollowers
} from './util'
import { partitionImageUrls } from '../../../lib/uploader/rehostRemoteMedia'
import { EVENT_TYPES } from '../../../lib/analytics/trackActivity'
import { groupIdsForPost, track } from '../../../lib/analytics/track'
import { assertCanEditPost } from './postEditPermissions'
import { changedTaskFields, logTaskEdit, setTaskAssignees } from '../task/assignees'
import { placeTaskOnBoards } from '../task/placement'
import addMentionedMembersToSpaces from '../group/addMentionedMembersToSpaces'

export default function updatePost (userId, id, params) {
  if (!id) throw new GraphQLError('updatePost called with no ID')
  const { hosted: hostedImageUrls, remote: remoteImageUrls } = partitionImageUrls(params.imageUrls)
  const paramsForUpdate = params.imageUrls
    ? { ...params, imageUrls: hostedImageUrls }
    : params
  return setupPostAttrs(userId, paramsForUpdate)
    .then(attrs => bookshelf.transaction(transacting =>
      Post.find(id).then(async post => {
        if (!post) throw new GraphQLError('Post not found')
        await assertCanEditPost(userId, post)
        const updatableTypes = [
          Post.Type.ACTION,
          Post.Type.CHAT,
          Post.Type.DISCUSSION,
          Post.Type.EVENT,
          Post.Type.OFFER,
          Post.Type.PROJECT,
          Post.Type.PROPOSAL,
          Post.Type.REQUEST,
          Post.Type.RESOURCE,
          Post.Type.SUBMISSION,
          Post.Type.TASK
        ]
        if (!updatableTypes.includes(post.get('type'))) {
          throw new GraphQLError("This post can't be modified")
        }

        // Keep the original author when someone else (a group admin the creator allowed, or a track steward) updates the post
        delete attrs.user_id

        if (!isEqual(post.details(), paramsForUpdate.description) || !isEqual(post.title(), paramsForUpdate.name)) {
          attrs.edited_at = new Date()
        }

        // important: record relevant event changes before post is saved
        const eventChanges = post.isEvent() && getEventChanges({ post, params: paramsForUpdate })

        // also before saving: which task fields this update changes, for the task event log
        const taskFields = post.isTask() ? changedTaskFields(post, attrs) : []

        // Outside the transaction: the notifications for new mentions read memberships without it
        await addMentionedMembersToSpaces({
          authorId: userId,
          groupIds: paramsForUpdate.group_ids,
          html: attrs.description,
          previousHtml: post.get('description')
        })

        return post.save(attrs, { patch: true, transacting })
          .tap(updatedPost => logTaskEdit({ post: updatedPost, fields: taskFields, actorId: userId, transacting }))
          .tap(updatedPost => afterUpdatingPost(updatedPost, { params: paramsForUpdate, userId, eventChanges, transacting }))
      })))
    .then(post => {
      if (remoteImageUrls.length > 0) {
        Queue.classMethod('Post', 'rehostAndAttachImages', {
          postId: id,
          userId,
          imageUrls: remoteImageUrls,
          startPosition: (hostedImageUrls || []).length
        }, 0)
      }
      return post
    })
    .then(async post => {
      const groupIds = await groupIdsForPost(post.id)
      track({
        type: EVENT_TYPES.POST_UPDATED,
        userId,
        groupIds,
        object: { type: 'post', id: post.id },
        postId: post.id,
        postType: post.get('type')
      })
      return post
    })
}

export function afterUpdatingPost (post, opts) {
  const {
    params,
    params: { requests, group_ids, topicNames, memberIds, eventInviteeIds, proposalOptions }, // eslint-disable-line camelcase
    userId,
    eventChanges,
    transacting
  } = opts

  return post.ensureLoad(['groups'])
    .then(() => Promise.all([
      updateChildren(post, requests, transacting),
      updateGroups(post, group_ids, transacting),
      updateAllMedia(post, params, transacting),
      Tag.updateForPost(post, topicNames, userId, transacting),
      updateFollowers(post, transacting)
    ]))
    .then(() => post.isEvent() && Queue.classMethod('Post', 'processEventUpdated', { postId: post.id, eventInviteeIds, userId, eventChanges }))
    .then(() => post.get('type') === 'project' && memberIds && post.setPostMembers(memberIds, { transacting }))
    .then(() => post.isTask() && memberIds && setTaskAssignees({ post, userIds: memberIds, actorId: userId, transacting }))
    // A task that was added to another group needs a column on that group's board
    .then(() => post.isTask() && placeTaskOnBoards(post, { transacting }))
    .then(() => post.get('type') === 'proposal' && proposalOptions && post.updateProposalOptions({ options: proposalOptions, userId, opts: { transacting } }))
    .then(() => Post.afterRelatedMutation(post.id, { changeContext: 'edit' }))
}

export function getEventChanges ({ post, params }) {
  return {
    start_time: post.get('start_time').getTime() !== params.startTime.getTime() && params.startTime,
    end_time: post.get('end_time').getTime() !== params.endTime.getTime() && params.endTime,
    location: post.get('location') !== params.location && params.location,
    meeting_link: post.get('meeting_link') !== params.meetingLink && params.meetingLink
  }
}
