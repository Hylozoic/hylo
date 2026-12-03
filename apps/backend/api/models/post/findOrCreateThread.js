import { GraphQLError } from 'graphql'
import { pick } from 'lodash'
import { uniq } from 'lodash/fp'

/** Error code when some participants can't be messaged (extensions: { participantIds }). */
export const CANNOT_MESSAGE_PARTICIPANTS = 'CANNOT_MESSAGE_PARTICIPANTS'

export function findThread (userIds) {
  return Post.havingExactFollowers(userIds)
    .query(q => q.where('posts_users.following', true).where({ type: Post.Type.THREAD }))
    .fetch()
}

export default async function findOrCreateThread (userId, providedParticipantIds, skipValidation = false) {
  const participantIds = uniq(providedParticipantIds)
  // Intended (#1815): a thread with exactly these followers is returned without
  // validating anyone, so people can always get back to a conversation they are already
  // in, even with someone they could no longer start one with (left the group, blocked
  // since). Replies in an existing thread (createMessage) aren't checked either. Only a
  // new combination of people goes through validateThreadData.
  const post = await findThread(uniq([userId].concat(participantIds)))
  if (post) return post
  if (skipValidation || await validateThreadData(userId, participantIds)) {
    return createThread(userId, participantIds)
  }
}

export async function createThread (userId, participantIds) {
  const attrs = await setupNewThreadAttrs(userId)
  let post
  await bookshelf.transaction(async trx => {
    post = await Post.create(attrs, { transacting: trx })
    await afterSavingThread(post, { participantIds, transacting: trx })
  })
  return post
}

export async function validateThreadData (userId, participantIds) {
  if (String(userId) === User.AXOLOTL_ID) {
    // Can always send a message from axolotl
    return true
  }

  if (!(participantIds && participantIds.length)) {
    throw new GraphQLError("participantIds can't be empty")
  }
  // Who may be messaged is User.messageableIdsFor's rule (shared active group or a
  // connection in either direction, never anyone blocked), which is stricter than who may
  // be seen (personFilter): a public profile alone doesn't make someone messageable.
  // The sender may list themselves.
  const otherIds = uniq(participantIds.map(String)).filter(id => id !== String(userId))
  const validIds = otherIds.length
    ? (await User.messageableIdsFor(userId).whereIn('users.id', otherIds)).map(row => String(row.id))
    : []
  const rejectedIds = otherIds.filter(id => !validIds.includes(id))

  if (rejectedIds.length > 0) {
    throw new GraphQLError("You can't start a conversation with some of these people", {
      extensions: { code: CANNOT_MESSAGE_PARTICIPANTS, participantIds: rejectedIds }
    })
  }
  return true
}

function setupNewThreadAttrs (userId) {
  return Promise.resolve({
    type: Post.Type.THREAD,
    visibility: Post.Visibility.DEFAULT,
    user_id: userId,
    link_preview_id: null
  })
}

async function afterSavingThread (post, opts) {
  const userId = post.get('user_id')
  const participantIds = uniq([userId].concat(opts.participantIds))
  const trxOpts = pick(opts, 'transacting')

  const followers = await post.addFollowers(participantIds, {}, trxOpts)
  return followers
}
