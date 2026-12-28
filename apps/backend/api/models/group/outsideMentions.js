import { difference, uniq } from 'lodash'

/**
 * Mentions of people who aren't in the Open space they are mentioned in, but are in its parent
 * group. They get the mention notification and nothing else: they aren't added to the space and
 * don't follow the post, so they can't read it until they join.
 *
 * The mention markup comes from the client, so who qualifies is decided here:
 * - the space must be one any parent-group member can join (Group#mentionsNotifyParentMembers)
 * - the author must be an active member of the space
 * - the mentioned person must be an active member of the parent group, and must have no membership,
 *   current or former, in any of the post's groups
 *
 * `blocked` is true when the person and the author have blocked each other: they get nothing.
 *
 * @param {object} params
 * @param {string|number} params.actorId - who wrote the mention
 * @param {Array<string|number>} params.groupIds - the groups the post is in
 * @param {Array<string>} params.userIds - the people mentioned
 * @returns {Promise<Map<string, {space: Group, blocked: boolean}>>} by user id; anyone else is left out
 */
export async function findOutsideMembers ({ actorId, groupIds, userIds }) {
  const found = new Map()
  const mentionedIds = uniq((userIds || []).map(String)).filter(id => /^\d+$/.test(id) && id !== String(actorId))
  if (!actorId || mentionedIds.length === 0 || !groupIds || groupIds.length === 0) return found

  const groups = await Group.query(q => q.whereIn('id', groupIds).where('active', true)).fetchAll()
  const spaces = groups.filter(group => group.mentionsNotifyParentMembers())
  if (spaces.length === 0) return found

  const currentOrFormerIds = await bookshelf.knex('group_memberships')
    .whereIn('group_id', groups.map(group => group.id))
    .whereIn('user_id', mentionedIds)
    .pluck('user_id')
  const candidateIds = difference(mentionedIds, currentOrFormerIds.map(String))
  if (candidateIds.length === 0) return found

  const blockedIds = new Set((await BlockedUser.blockedFor(actorId)).rows.map(row => String(row.user_id)))

  for (const space of spaces) {
    if (!(await GroupMembership.hasActiveMembership(actorId, space))) continue
    const parent = await Group.findActive(space.get('parent_id'))
    if (!parent) continue
    // Links to the space are built from its parent's slug
    space.relations.parentGroup = parent

    const parentMemberIds = await bookshelf.knex('group_memberships')
      .join('users', 'users.id', 'group_memberships.user_id')
      .where({ 'group_memberships.group_id': parent.id, 'group_memberships.active': true, 'users.active': true })
      .whereIn('group_memberships.user_id', candidateIds)
      .pluck('group_memberships.user_id')
    for (const id of parentMemberIds.map(String)) {
      if (!found.has(id)) found.set(id, { space, blocked: blockedIds.has(id) })
    }
  }
  return found
}

/** Whether an activity is about its reader being mentioned in a post or comment. */
export function isMentionActivity (activity) {
  return (activity.get('meta')?.reasons || []).some(reason => /^(mention|commentMention)/.test(reason))
}

/**
 * The space to send the reader of a mention to when they aren't in any of the post's groups:
 * its join page, which opens the post once they join. Null when the rules above don't allow it.
 *
 * @param {Activity} activity
 * @param {Post} post - with `groups` loaded
 */
export async function outsideSpaceForMention (activity, post) {
  if (!isMentionActivity(activity)) return null
  const readerId = String(activity.get('reader_id'))
  const outsideMembers = await findOutsideMembers({
    actorId: activity.get('actor_id'),
    groupIds: post?.relations.groups?.map(group => group.id),
    userIds: [readerId]
  })
  const match = outsideMembers.get(readerId)
  return match && !match.blocked ? match.space : null
}
