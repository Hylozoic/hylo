import { hasProFeature, PRO_FEATURE_STATES } from 'hooks/useProFeature'

export const LIVE_ROOM_POST_TYPE = 'live_room'

/**
 * Whether live rooms are offered in this group: making a live room post, and adding
 * the Live rooms view to its menu. Rooms are the liveAudioVideo Hylo Pro feature. This
 * only decides what is shown; the server decides again on each request.
 */
export function groupHasLiveRooms (group) {
  return hasProFeature(group, 'liveAudioVideo')
}

/** Whether a group is a space: a child group of a parent group, with no Hylo Pro of its own. */
export const isSpace = group => group?.type === 'space'

/**
 * The group a group's live rooms belong to, as the server has it: for a space, its parent group,
 * whose Hylo Pro plan, room settings, stewards and moderators a room posted in the space uses;
 * otherwise the group itself. `parent` is the space's parent group if it is loaded; until it is,
 * a space has no rooms to offer (null).
 */
export function liveRoomsGroupFor (group, parent) {
  if (!group) return null
  if (isSpace(group) && group.parentId) return parent || null
  return group
}

/** Whether this post is a live room. */
export const isLiveRoom = post => post?.type === LIVE_ROOM_POST_TYPE

/** Whether a group has Hylo Pro now, whatever its plan, to say whether rooms need Pro or a higher plan. */
export const groupHasPro = group => PRO_FEATURE_STATES.includes(group?.proState)
