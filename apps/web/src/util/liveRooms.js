import { LIVE_ROOMS } from 'config/featureFlags'
import { hasFeature } from 'store/models/Me'

export const LIVE_ROOM_POST_TYPE = 'live_room'

/**
 * Whether live rooms are offered in this group: making a live room post, and adding
 * the Live rooms view to its menu. Live rooms are part of Hylo Pro. This only decides
 * what is shown; the server decides again on each request.
 */
export function groupHasLiveRooms (group) {
  return hasFeature(LIVE_ROOMS) && !!group?.hasPro
}

/** Whether this post is a live room. */
export const isLiveRoom = post => post?.type === LIVE_ROOM_POST_TYPE
