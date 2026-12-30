import { difference, isEqual, compact, uniq } from 'lodash'
import { findOutsideMembers } from '../group/outsideMentions'

function updateMedia (post, type, urls, transacting) {
  if (!urls) return
  var media = post.relations.media.filter(m => m.get('type') === type)

  return Promise.map(media, m => m.destroy({transacting}))
  .then(() => Promise.map(urls, (url, i) =>
    Media.createForSubject({
      subjectType: 'post',
      subjectId: post.id,
      type,
      url,
      position: i
    }, transacting)))
}

export function updateAllMedia (post, { imageUrls, fileUrls }, trx) {
  return (imageUrls || fileUrls ? post.load('media') : Promise.resolve())
  .tap(() => updateMedia(post, 'image', imageUrls, trx))
  .tap(() => updateMedia(post, 'file', fileUrls, trx))
}

export function updateGroups (post, newIds, trx) {
  const oldIds = post.relations.groups.pluck('id')
  if (!isEqual(newIds, oldIds)) {
    const opts = {transacting: trx}
    const cs = post.groups()
    return Promise.join(
      Promise.map(difference(newIds, oldIds), id => cs.attach(id, opts)),
      Promise.map(difference(oldIds, newIds), id => cs.detach(id, opts))
    )
  }
}

/**
 * After an edit: people newly mentioned follow the post and get a mention notification. People
 * outside the space get the notification only (see findOutsideMembers), once per post.
 *
 * @param {object} [opts]
 * @param {Array<string|number>} [opts.groupIds] - the groups the post is in after the edit
 * @param {string} [opts.previousHtml] - the text before the edit
 */
export async function updateFollowers (post, transacting, { groupIds, previousHtml } = {}) {
  const followerIds = await post.followers().fetch().then(f => f.pluck('id'))
  const newMentionedIds = RichText.getUserMentions(post.details())
  .filter(id => !followerIds.includes(id))

  const outsideMembers = await findOutsideMembers({
    actorId: post.get('user_id'),
    groupIds: groupIds || post.relations.groups?.pluck('id'),
    userIds: newMentionedIds
  })
  // Includes people who have joined the space since: they were told about the mention already
  const toldOutside = await Activity.query(q => {
    q.where('post_id', post.id).whereNull('comment_id')
    q.whereIn('reader_id', newMentionedIds)
    q.whereRaw("meta->>'outsideSpace' = 'true'")
  }).fetchAll({ transacting })
  const toldOutsideIds = toldOutside.map(activity => String(activity.get('reader_id')))
  const previouslyMentionedIds = RichText.getUserMentions(previousHtml)
  const outsideReasons = [...outsideMembers]
    .filter(([id, { blocked }]) => !blocked && !previouslyMentionedIds.includes(id) && !toldOutsideIds.includes(id))
    .map(([id, { space }]) => ({
      reader_id: id,
      post_id: post.id,
      actor_id: post.get('user_id'),
      group_id: space.id,
      reason: 'mention',
      meta: { outsideSpace: true }
    }))

  return post.addFollowers(newMentionedIds.filter(id => !outsideMembers.has(id)), {}, {transacting})
  .then(follows => {
    const newFollowerIds = compact(follows).map(f => f.get('user_id'))
    // this check removes any ids that don't correspond to valid users, which
    // can happen if the post mentioned a user and then that user was deleted
    const validMentionedIds = newMentionedIds.filter(id =>
      newFollowerIds.includes(id) && !toldOutsideIds.includes(id))

    const reasons = validMentionedIds.map(id => ({
      reader_id: id,
      post_id: post.id,
      actor_id: post.get('user_id'),
      reason: 'mention'
    }))
    return Activity.saveForReasons(reasons.concat(outsideReasons), transacting)
  })
}
