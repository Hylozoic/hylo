/* global Activity, Group, GroupMembership, Queue */
import sentry from '../../../lib/sentry'

export const INVITATION_ACCEPTED = 'invitationAccepted'

const sameId = (a, b) => String(a) === String(b)

/**
 * Whether the inviter is still in the group they invited someone to. Someone who
 * was never in a space can still invite people to it from its parent group.
 */
async function inviterStillActive (inviterId, group, transacting) {
  const membership = await GroupMembership.forPair(inviterId, group.id, { includeInactive: true }).fetch({ transacting })
  if (membership) return !!membership.get('active')
  const parentId = group.get('parent_id')
  return !!parentId && !!(await GroupMembership.forPair(inviterId, parentId).fetch({ transacting }))
}

/**
 * Tells the person who sent an email invitation that it was accepted, in the app
 * and by push, at most once per invitation. A failure here never fails the join.
 * @returns {Promise<Activity|null>} the activity created, if any
 */
export async function notifyInviter (invitation, userId, { transacting } = {}) {
  const inviterId = invitation.get('invited_by_id')
  if (!inviterId || invitation.isExpired() || sameId(inviterId, userId)) return null

  const createOnce = async trx => {
    // Two uses of one invitation at the same moment wait for each other here
    await bookshelf.knex('group_invites').where({ id: invitation.id }).forUpdate().select('id').transacting(trx)
    const earlier = await bookshelf.knex('activities')
      .where({ reader_id: inviterId, group_id: invitation.get('group_id') })
      .whereRaw("meta->>'invitationId' = ?", [String(invitation.id)])
      .first('id')
      .transacting(trx)
    if (earlier) return null

    const group = await Group.find(invitation.get('group_id'), { transacting: trx })
    if (!group || !(await inviterStillActive(inviterId, group, trx))) return null

    return Activity.createWithNotifications({
      actor_id: userId,
      reader_id: inviterId,
      group_id: group.id,
      other_group_id: group.get('parent_id') || null,
      meta: { reasons: [INVITATION_ACCEPTED], invitationId: String(invitation.id) }
    }, trx)
  }

  if (transacting) return createOnce(transacting)

  try {
    const activity = await bookshelf.transaction(createOnce)
    if (activity) await Queue.classMethod('Notification', 'sendUnsent')
    return activity
  } catch (error) {
    sentry.captureException(error)
    return null
  }
}

/**
 * Of these people, the ones already told that this person's latest join to the
 * group (or to one of its spaces) came from their invitation.
 * @returns {Promise<Set<string>>} their user ids
 */
export async function readersToldOfInvitedJoin (readerIds, { userId, groupId }) {
  if (readerIds.length === 0) return new Set()
  const activities = await bookshelf.knex('activities')
    .whereIn('reader_id', readerIds)
    .where({ actor_id: userId })
    .where(q => q.where('group_id', groupId).orWhere('other_group_id', groupId))
    .whereRaw("(meta->'reasons' @> ? or meta->'reasons' @> ?)", ['["memberJoinedGroup"]', JSON.stringify([INVITATION_ACCEPTED])])
    .orderBy('id', 'desc')
    .select('reader_id', 'meta')
  const latest = new Map()
  activities.forEach(activity => {
    const readerId = String(activity.reader_id)
    if (!latest.has(readerId)) latest.set(readerId, activity.meta.reasons)
  })
  return new Set([...latest].filter(([, reasons]) => reasons.includes(INVITATION_ACCEPTED)).map(([readerId]) => readerId))
}
