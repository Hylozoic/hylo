import { useEffect, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import { checkLiveRoomGuests } from 'store/actions/liveRooms'

export const GUEST_CHECK_SECONDS = 15

/**
 * In a room on a public post (`enabled`), people from outside the room's group may stay only
 * while a member of the group is in the room (or, for a timed room, around its time). The server
 * decides that and puts them out; this asks it every few seconds, so everyone in the room can be
 * shown the same countdown, and asks again the moment the countdown runs out.
 *
 * Returns { secondsLeft }: null while nothing is about to happen. `onClosed` is called when the
 * server has put the guests out and this person is one of them (`isGuest`).
 */
export default function useGuestCheck (roomId, enabled, { isGuest, onClosed, onWarning } = {}) {
  const dispatch = useDispatch()
  const [closesAt, setClosesAt] = useState(null)
  const [now, setNow] = useState(() => Date.now())
  const latest = useRef({ isGuest, onClosed, onWarning })
  latest.current = { isGuest, onClosed, onWarning }
  const [asks, setAsks] = useState(0)

  useEffect(() => {
    if (!enabled || !roomId) return
    let cancelled = false
    const check = async () => {
      let result
      try {
        const response = await dispatch(checkLiveRoomGuests(roomId))
        result = response?.payload?.data?.checkLiveRoomGuests
      } catch (err) {
        return
      }
      if (cancelled || !result) return
      if (result.closed && latest.current.isGuest) return latest.current.onClosed?.()
      const next = result.closesAt && !result.closed ? Date.parse(result.closesAt) : null
      setClosesAt(next)
      latest.current.onWarning?.(!!next)
    }
    check()
    const timer = setInterval(check, GUEST_CHECK_SECONDS * 1000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [dispatch, roomId, enabled, asks])

  // The countdown, and one more check as soon as it runs out
  useEffect(() => {
    if (!closesAt) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    const due = setTimeout(() => setAsks(count => count + 1), Math.max(0, closesAt - Date.now()) + 500)
    return () => {
      clearInterval(timer)
      clearTimeout(due)
    }
  }, [closesAt])

  return { secondsLeft: closesAt ? Math.max(0, Math.ceil((closesAt - now) / 1000)) : null }
}
