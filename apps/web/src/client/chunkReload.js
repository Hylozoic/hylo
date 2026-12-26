/*
  Reload recovery for chunks and stylesheets that fail to load. After a deploy,
  an open tab still asks for the old hashed files, which no longer exist, and a
  reload picks up the new ones. A file can also keep failing for one visitor
  (a blocker, a bad network), and then reloading again only loops. So we allow
  one reload per cooldown, remembered in session storage, and never reload when
  session storage can't be used.
*/

export const RELOAD_STORAGE_KEY = 'vite-reload-attempted'
export const RELOAD_COOLDOWN_MS = 5 * 60 * 1000

// Set once this page has asked to reload, so later failures wait for it
let reloadStarted = false

export function resetReloadStateForTests () {
  reloadStarted = false
}

function sessionStorageOrNull () {
  try {
    return window.sessionStorage || null
  } catch (e) {
    return null
  }
}

/**
 * Reloads the page if no recovery reload happened within the cooldown.
 * Returns true when it reloaded, false when the caller has to cope without one.
 */
export function reloadForLoadError ({
  storage = sessionStorageOrNull(),
  now = Date.now(),
  reload = () => window.location.reload()
} = {}) {
  if (reloadStarted) return true
  if (!storage) return false

  try {
    const lastAttempt = Number(storage.getItem(RELOAD_STORAGE_KEY))
    // abs() so a clock set back by more than the cooldown doesn't block reloads for good
    if (lastAttempt && Math.abs(now - lastAttempt) < RELOAD_COOLDOWN_MS) return false
    storage.setItem(RELOAD_STORAGE_KEY, String(now))
    // Make sure it was saved, or we couldn't stop the next reload
    if (storage.getItem(RELOAD_STORAGE_KEY) !== String(now)) return false
  } catch (e) {
    return false
  }

  reloadStarted = true
  reload()
  return true
}

/** True when Vite failed to load a stylesheet for a dynamic import. The JS can still run without it. */
export function isCssPreloadError (error) {
  return typeof error?.message === 'string' && error.message.startsWith('Unable to preload CSS')
}

/**
 * Handler for Vite's `vite:preloadError` event. A failed stylesheet is let
 * through (preventDefault), so the module still loads and the page works
 * without those styles instead of failing. A failed JS chunk still throws and
 * the nearest ErrorBoundary shows a message.
 */
export function handleVitePreloadError (event, options) {
  reloadForLoadError(options)
  if (isCssPreloadError(event?.payload)) event.preventDefault()
}
