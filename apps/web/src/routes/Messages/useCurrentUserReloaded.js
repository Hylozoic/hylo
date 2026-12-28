import { useEffect, useRef } from 'react'
import { useSelector } from 'react-redux'
import getMe from 'store/selectors/getMe'

/**
 * Calls `onReload` when the current user comes back after the store was emptied.
 * Blocking someone does that (userBlockingMiddleware), so a screen that stays open
 * has to load its data again. Waiting for the current user keeps a query that also
 * returns `me` from putting a partial one in the store first.
 */
export default function useCurrentUserReloaded (onReload) {
  const currentUserId = useSelector(getMe)?.id
  const previousUserIdRef = useRef(currentUserId)

  useEffect(() => {
    const previousUserId = previousUserIdRef.current
    previousUserIdRef.current = currentUserId
    if (!previousUserId && currentUserId) onReload()
  }, [currentUserId])
}
