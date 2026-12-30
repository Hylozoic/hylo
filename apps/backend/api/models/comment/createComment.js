import { flatten, difference, uniq } from 'lodash'
import { postRoom, pushToSockets, userRoom } from '../../services/Websockets'
import { groupIdsForPost, trackComment } from '../../../lib/analytics/track'
import { refineOne, refineMany } from '../util/relations'
import { findOutsideMembers } from '../group/outsideMentions'

export default async function createComment (commenterId, opts = {}) {
  const { text, post, parentComment } = opts

  const attrs = {
    text,
    created_at: new Date(),
    recent: true,
    user_id: commenterId,
    post_id: post.id,
    comment_id: parentComment ? parentComment.id : null,
    active: true,
    created_from: opts.created_from || null
  }

  const mentioned = RichText.getUserMentions(text)

  const existingFollowers = await post.followers().fetch().then(f => f.pluck('id'))
  const isThread = post.get('type') === Post.Type.THREAD

  // People outside the space are only notified of the mention, so they don't follow the post
  const outsideMembers = isThread || mentioned.length === 0
    ? new Map()
    : await findOutsideMembers({ actorId: commenterId, groupIds: await groupIdsForPost(post.id), userIds: mentioned })
  const newFollowers = difference(uniq(mentioned.concat(commenterId)), existingFollowers)
    .filter(id => !outsideMembers.has(String(id)))

  return bookshelf.transaction(async (trx) => {
    const comment = await new Comment(attrs).save(null, { transacting: trx })
    if (isThread) {
      const postUser = await PostUser.find(post.id, commenterId, { transacting: trx })
      if (postUser) {
        // So it doesn't show a new message in a message thread for the person adding the message
        await postUser.updateAndSave({ last_read_at: new Date() }, { transacting: trx })
      }
    }
    await createMedia(comment, opts, trx)
    return comment
  }).then(async (comment) => {
    recordComment(comment, post, isThread)
    await createOrUpdateConnections(commenterId, existingFollowers)
    await post.addFollowers(newFollowers)
    await notifySockets(comment, post, isThread)

    if (isThread) {
      await Queue.classMethod('Comment', 'notifyAboutMessage', { commentId: comment.id })
    } else {
      await comment.createActivities()
    }

    await Queue.classMethod('Post', 'updateFromNewComment', {
      postId: post.id,
      commentId: comment.id
    })
    return comment
  })
}

export const createMedia = (comment, opts, trx) => {
  return Promise.all(flatten([
    opts.attachments && Promise.map(opts.attachments, (attachment, i) =>
      Media.createForSubject({
        subjectType: 'comment',
        subjectId: comment.id,
        type: attachment.attachmentType,
        url: attachment.url,
        position: i
      }, trx))
  ]))
}

/** Writes the comment or message to the activity log without delaying the request. */
function recordComment (comment, post, isThread) {
  const write = groupIds => trackComment(comment, post, groupIds)
  if (isThread) {
    write([])
    return
  }
  groupIdsForPost(post.id).then(write).catch(() => {})
}

function notifySockets (comment, post, isThread) {
  if (isThread) return pushMessageToSockets(comment, post)
  return pushCommentToSockets(comment)
}

export async function pushMessageToSockets (message, thread) {
  const followers = await thread.followers().fetch().then(x => x.models)
  const userIds = followers.map(x => x.id)
  const excludingSender = userIds.filter(id => id !== message.get('user_id'))

  await message.load('media')

  let response = refineOne(message,
    ['id', 'created_at', 'user_id', 'post_id', 'comment_id'],
    {
      user_id: 'creator',
      post_id: 'messageThread',
      comment_id: 'parentComment'
    }
  )

  response.createdAt = response.createdAt && response.createdAt.toString()
  response.text = message.text({ forUserId: message.get('user_id') })
  response.attachments = (message.relations.media || []).map(m => ({
    id: m.id,
    type: m.get('type'),
    url: m.get('url'),
    position: m.get('position')
  }))

  let socketMessageName

  if (thread.get('num_comments') === 0) {
    response = Object.assign(
      {
        participants: refineMany(followers, ['id', 'name', 'avatar_url']),
        messages: [response]
      },
      refineOne(thread, ['id', 'created_at', 'updated_at'])
    )
    socketMessageName = 'newThread'
  } else {
    socketMessageName = 'messageAdded'
  }

  const postUsers = await PostUser.query(q => {
    q.where('post_id', thread.id)
    q.whereIn('user_id', excludingSender)
  }).fetchAll()

  const mutedByUserId = {}
  postUsers.forEach(postUser => {
    mutedByUserId[postUser.get('user_id')] = !!postUser.get('muted_at')
  })

  return Promise.map(excludingSender, userId =>
    pushToSockets(userRoom(userId), socketMessageName, {
      ...response,
      isMuted: mutedByUserId[userId] || false
    }))
}

export async function pushMessageUpdatedToSockets (message, thread) {
  const followers = await thread.followers().fetch().then(x => x.models)
  const userIds = followers.map(x => x.id)
  const excludingSender = userIds.filter(id => id !== message.get('user_id'))

  const response = refineOne(message,
    ['id', 'created_at', 'edited_at', 'user_id', 'post_id'],
    {
      user_id: 'creator',
      post_id: 'messageThread'
    }
  )

  response.createdAt = response.createdAt && response.createdAt.toString()
  response.editedAt = response.editedAt && response.editedAt.toString()
  response.text = message.text({ forUserId: message.get('user_id') })

  return Promise.map(excludingSender, userId =>
    pushToSockets(userRoom(userId), 'messageUpdated', response))
}

function pushCommentToSockets (comment) {
  return comment.ensureLoad('user')
    .then(() => pushToSockets(
      postRoom(comment.get('post_id')),
      'commentAdded',
      Object.assign({},
        refineOne(comment, ['id', 'created_at']),
        {
          creator: refineOne(comment.relations.user, ['id', 'name', 'avatar_url']),
          post: comment.get('post_id'),
          parentComment: comment.get('comment_id'),
          text: comment.text({ forUserId: comment.get('user_id') })
        }
      )
    ))
}

const createOrUpdateConnections = (userId, existingFollowers) => {
  return existingFollowers
    .filter(f => f !== userId)
    .forEach(follower => UserConnection.createOrUpdate(userId, follower, 'message'))
}
