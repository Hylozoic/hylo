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

/** Whether this post is a live room. */
export const isLiveRoom = post => post?.type === LIVE_ROOM_POST_TYPE

/** Whether a group has Hylo Pro now, whatever its plan, to say whether rooms need Pro or a higher plan. */
export const groupHasPro = group => PRO_FEATURE_STATES.includes(group?.proState)
