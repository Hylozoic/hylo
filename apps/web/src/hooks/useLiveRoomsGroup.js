import { useSelector } from 'react-redux'
import getGroupForId from 'store/selectors/getGroupForId'
import { isSpace, liveRoomsGroupFor } from 'util/liveRooms'

/**
 * The group whose Hylo Pro plan and room settings this group's live rooms use: a space's parent
 * group, or the group itself (see liveRoomsGroupFor). null for a space whose parent is not loaded.
 */
export default function useLiveRoomsGroup (group) {
  const parentId = isSpace(group) ? group.parentId : null
  const parent = useSelector(state => parentId ? getGroupForId(state, parentId) : null)
  return liveRoomsGroupFor(group, parent)
}
