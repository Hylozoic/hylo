/**
 * Whether a post can be made public, from its groups. The backend applies the same
 * rule (Group.selectIdsInCommons, Group.selectHiddenIds and setupPostAttrs).
 *
 * Groups are plain objects with allowInPublic, type and visibility. parentOf(group)
 * returns a space's parent group (or nothing).
 */

// Group visibility: hidden groups and spaces never hold public posts
export const GROUP_VISIBILITY_HIDDEN = 0

/**
 * A group is in the Commons when allowInPublic is set, and a group's presence in
 * the Commons is transitive to its spaces: a space is in the Commons when its
 * parent group is.
 */
export function isInCommons (group, parent) {
  if (!group) return false
  if (group.allowInPublic) return true
  return group.type === 'space' && !!parent?.allowInPublic
}

/** A hidden group or space, or a space whose parent group is hidden. */
export function isHiddenForPublicPosts (group, parent) {
  if (!group) return false
  if (Number(group.visibility) === GROUP_VISIBILITY_HIDDEN) return true
  return group.type === 'space' && !!parent && Number(parent.visibility) === GROUP_VISIBILITY_HIDDEN
}

/**
 * Why a post in these groups can't be public, or null when it can:
 * - 'hidden': one of the groups is hidden, or is a space of a hidden group
 * - 'notInCommons': none of the groups is in the Commons
 */
export function publicPostBlocker (groups, parentOf = () => null) {
  const list = (groups || []).filter(Boolean)
  if (list.some(g => isHiddenForPublicPosts(g, parentOf(g)))) return 'hidden'
  if (!list.some(g => isInCommons(g, parentOf(g)))) return 'notInCommons'
  return null
}
