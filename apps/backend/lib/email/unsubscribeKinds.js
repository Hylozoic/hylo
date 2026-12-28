/* global bookshelf */

// What unsubscribing from an email switches off:
//   group_digest     that group's digestFrequency becomes 'never' (group digests and chat digests)
//   combined_digest  the same for every group on that frequency
//   group_email      that group's sendEmail (posts, announcements, event invitations)
//   comment_digest   comment_notifications
//   message_digest   dm_notifications
//   other            nothing: this email has no single switch, so it links to the settings page
// Spaces follow the settings of their parent group.
export const UNSUBSCRIBE_KIND = {
  GROUP_DIGEST: 'group_digest',
  COMBINED_DIGEST: 'combined_digest',
  GROUP_EMAIL: 'group_email',
  COMMENT_DIGEST: 'comment_digest',
  MESSAGE_DIGEST: 'message_digest',
  OTHER: 'other'
}

const { GROUP_DIGEST, COMBINED_DIGEST, GROUP_EMAIL, COMMENT_DIGEST, MESSAGE_DIGEST, OTHER } = UNSUBSCRIBE_KIND

const isId = value => /^\d+$/.test(value || '')
const isFrequency = value => ['daily', 'weekly'].includes(value)

export const isUnsubscribeKind = kind => Object.values(UNSUBSCRIBE_KIND).includes(kind)

/** Whether one click is enough to stop this email. */
export function hasSingleSwitch ({ kind, groupId, frequency }) {
  switch (kind) {
    case GROUP_DIGEST:
    case GROUP_EMAIL:
      return isId(groupId)
    case COMBINED_DIGEST:
      return isFrequency(frequency)
    default:
      return isUnsubscribeKind(kind) && kind !== OTHER
  }
}

/** The group whose membership settings decide: for a space, the parent group if the person is in it. */
export async function governingGroup (userId, groupId) {
  if (!isId(groupId)) return null
  const group = await bookshelf.knex('groups').where({ id: groupId }).first('id', 'name', 'type', 'parent_id')
  if (!group || group.type !== 'space' || !group.parent_id) return group || null
  const parent = await bookshelf.knex('groups')
    .join('group_memberships', 'group_memberships.group_id', 'groups.id')
    .where({ 'groups.id': group.parent_id, 'group_memberships.user_id': userId, 'group_memberships.active': true })
    .first('groups.id', 'groups.name')
  return parent || group
}

// The updates below merge into the settings in one statement, so they can't undo a change made at the same time

const updateMemberships = (userId, settings) =>
  bookshelf.knex('group_memberships')
    .where({ user_id: userId, active: true })
    .update({ settings: bookshelf.knex.raw("coalesce(settings, '{}'::jsonb) || ?::jsonb", [JSON.stringify(settings)]) })

const updateGroupMembership = async (userId, groupId, settings) => {
  const group = await governingGroup(userId, groupId)
  return group ? updateMemberships(userId, settings).where({ group_id: group.id }) : 0
}

// 'both' becomes 'push' and 'email' becomes 'none'
const stopEmailChannel = (userId, key) =>
  bookshelf.knex('users')
    .where({ id: userId })
    .whereRaw("settings->>? in ('both', 'email')", [key])
    .update({
      settings: bookshelf.knex.raw(
        "settings || jsonb_build_object(?::text, case settings->>? when 'both' then 'push' else 'none' end)", [key, key]
      )
    })

/** Switches off this kind of email for the person. Resolves the number of rows changed. */
export async function applyUnsubscribe (userId, { kind, groupId, frequency }) {
  if (!hasSingleSwitch({ kind, groupId, frequency })) return 0
  switch (kind) {
    case GROUP_DIGEST:
      return updateGroupMembership(userId, groupId, { digestFrequency: 'never' })
    case COMBINED_DIGEST:
      return updateMemberships(userId, { digestFrequency: 'never' }).whereRaw("settings->>'digestFrequency' = ?", [frequency])
    case GROUP_EMAIL:
      return updateGroupMembership(userId, groupId, { sendEmail: false })
    case COMMENT_DIGEST:
      return stopEmailChannel(userId, 'comment_notifications')
    case MESSAGE_DIGEST:
      return stopEmailChannel(userId, 'dm_notifications')
  }
}
