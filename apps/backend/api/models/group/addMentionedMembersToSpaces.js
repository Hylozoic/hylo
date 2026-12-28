import { difference, uniq } from 'lodash'

/**
 * Adds people @mentioned in a post or comment to the Open spaces it is in, so they are notified
 * and can read it. The mention markup comes from the client, so everything is checked here:
 * - the space must be open to its whole parent group (Group#mentionsAddMembers)
 * - the author must be an active member of the space
 * - the mentioned person must be an active member of the parent group, must not be blocked by
 *   (or have blocked) the author, and must not already be in one of the post's groups
 * People who left or were removed from the space stay out, as with auto-add.
 *
 * Call this before the post is created or its activities are saved: notifications depend on the
 * memberships, and a new member's views start out read. A failure is logged and never stops the
 * post or comment from being saved.
 *
 * @param {object} params
 * @param {string|number} params.authorId - the person posting, commenting or editing
 * @param {Array<string|number>} params.groupIds - the groups the post is in
 * @param {string} params.html - the text being saved
 * @param {string} [params.previousHtml] - the text before an edit; its mentions are skipped
 */
export default async function addMentionedMembersToSpaces ({ authorId, groupIds, html, previousHtml }) {
  try {
    const mentionedIds = difference(
      RichText.getUserMentions(html),
      RichText.getUserMentions(previousHtml)
    ).filter(id => /^\d+$/.test(id) && id !== String(authorId))
    const postGroupIds = uniq((groupIds || []).map(String))
    if (mentionedIds.length === 0 || postGroupIds.length === 0) return

    const groups = await Group.query(q => q.whereIn('id', postGroupIds)).fetchAll()
    const spaces = groups.filter(group => group.mentionsAddMembers())
    if (spaces.length === 0) return

    const alreadyInIds = (await bookshelf.knex('group_memberships')
      .whereIn('group_id', postGroupIds)
      .whereIn('user_id', mentionedIds)
      .where('active', true)
      .pluck('user_id')).map(String)
    const blockedIds = (await BlockedUser.blockedFor(authorId)).rows.map(row => String(row.user_id))
    const candidateIds = difference(mentionedIds, alreadyInIds, blockedIds)
    if (candidateIds.length === 0) return

    for (const space of spaces) {
      await addToSpace({ authorId, space, candidateIds })
    }
  } catch (err) {
    console.error('Adding mentioned people to a space failed:', err)
  }
}

async function addToSpace ({ authorId, space, candidateIds }) {
  if (!(await GroupMembership.hasActiveMembership(authorId, space))) return
  const parent = await Group.findActive(space.get('parent_id'))
  if (!parent) return

  const parentMemberIds = await bookshelf.knex('group_memberships')
    .join('users', 'users.id', 'group_memberships.user_id')
    .where({ 'group_memberships.group_id': parent.id, 'group_memberships.active': true, 'users.active': true })
    .whereIn('group_memberships.user_id', candidateIds)
    .pluck('group_memberships.user_id')
  if (parentMemberIds.length === 0) return

  await bookshelf.transaction(async transacting => {
    // Two messages mentioning the same person at once must not both insert the membership
    await transacting.raw('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [`mention-add:${space.id}`])
    const lockedSpace = await Group.find(space.id, { transacting })
    if (!lockedSpace?.mentionsAddMembers()) return
    await Group.addParentMembersToSpace(lockedSpace, parentMemberIds, { transacting })
  })
}
