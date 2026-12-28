import { useEffect } from 'react'

/**
 * When the person was last here, per device, for the "New since your last visit" divider.
 * localStorage holds the last time Hylo was opened or hidden. The first read in a tab copies it to
 * sessionStorage, so the divider stays in the same place for as long as the tab is open, reloads
 * included. Without storage (private windows, blocked site data) there is no last visit.
 */
const lastSeenKey = userId => `hylo-last-seen:${userId}`
const lastVisitKey = userId => `hylo-last-visit:${userId}`

/** This tab's last-visit time in ms, or null on a first visit or without storage. */
export function getLastVisit (userId) {
  if (!userId) return null
  try {
    const key = lastVisitKey(userId)
    if (window.sessionStorage.getItem(key) === null) {
      window.sessionStorage.setItem(key, window.localStorage.getItem(lastSeenKey(userId)) || '')
    }
    return Number(window.sessionStorage.getItem(key)) || null
  } catch (e) {
    return null
  }
}

/** Records that the person is here now, keeping this tab's last-visit time as it was. */
export function markSeen (userId) {
  if (!userId) return
  getLastVisit(userId)
  try {
    window.localStorage.setItem(lastSeenKey(userId), String(Date.now()))
  } catch (e) {}
}

/** Marks the person as seen when the app starts and whenever its tab is hidden. */
export function useLastVisitTracker (userId) {
  useEffect(() => {
    if (!userId) return
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') markSeen(userId)
    }
    markSeen(userId)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [userId])
}
