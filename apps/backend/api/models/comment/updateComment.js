import { GraphQLError } from 'graphql'
import { difference, uniq, isEqual } from 'lodash'
import { groupIdsForPost } from '../../../lib/analytics/track'
import { findOutsideMembers } from '../group/outsideMentions'
import { updateMedia } from './util'

export default async function updateComment (commenterId, id, params) {
  if (!id) throw new GraphQLError('updateComment called with no ID')

  const comment = await Comment.find(id, { withRelated: ['post', 'media'] })

  if (!comment) throw new GraphQLError(`cannot find comment with ID: ${id}`)

  let { text, attachments } = params

  const attrs = { text }
  const post = comment.relations.post
  const mentioned = RichText.getUserMentions(text)
  const existingFollowers = await post.followers().fetch().then(f => f.pluck('id'))
  // People outside the space don't follow a post they are mentioned on (see createComment)
  const outsideMembers = mentioned.length === 0
    ? new Map()
    : await findOutsideMembers({ actorId: commenterId, groupIds: await groupIdsForPost(post.id), userIds: mentioned })
  const newFollowers = difference(uniq(mentioned.concat(commenterId)), existingFollowers)
    .filter(id => !outsideMembers.has(String(id)))

  if (!isEqual(comment.text(), params.text)) {
    attrs.edited_at = new Date()
  }

  return bookshelf.transaction(trx =>
    comment.save(attrs, {transacting: trx})
      .then(() => updateMedia(comment, attachments, trx))
  )
  .then(() => post.addFollowers(newFollowers))
  .then(() => comment)
}
