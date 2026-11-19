import { useEffect, useState } from 'react'
import { useDispatch } from 'react-redux'
import { fetchGroupLiveRooms } from 'store/actions/liveRooms'

const REFRESH_MS = 30000

/**
 * How many people are in a group's live rooms right now, kept up to date
 * while the page is open and visible. 0 until known, and when `enabled` is false.
 */
export default function useLiveRoomCount (groupId, enabled = true) {
  const dispatch = useDispatch()
  const [count, setCount] = useState(0)

  useEffect(() => {
    if (!enabled || !groupId) {
      setCount(0)
      return
    }
    let cancelled = false
    const load = async () => {
      // A tab nobody is looking at does not keep asking
      if (document.visibilityState === 'hidden') return
      const response = await dispatch(fetchGroupLiveRooms(groupId))
      const result = response?.payload?.data?.groupLiveRooms
      if (!cancelled && !response?.error && result) setCount(result.liveCount || 0)
    }
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [dispatch, groupId, enabled])

  return count
}
