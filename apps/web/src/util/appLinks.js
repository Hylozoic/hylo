// Shared with the web server (src/server), so this must not import anything browser-only

export const APP_STORE_APP_ID = '1002185140'
export const APP_STORE_APP_URL = `https://apps.apple.com/us/app/hylo/id${APP_STORE_APP_ID}`
export const ANDROID_APP_PACKAGE = 'com.hylo.hyloandroid'
export const GOOGLE_PLAY_APP_URL = `https://play.google.com/store/apps/details?id=${ANDROID_APP_PACKAGE}`

export const DEFAULT_APP_LINK_HOST = 'www.hylo.com'
// Hosts whose links the mobile app opens (intentFilters in apps/mobile-leap/app.config.ts)
const APP_LINK_HOSTS = [DEFAULT_APP_LINK_HOST, 'staging.hylo.com']

// Query parameters that choose what a page shows. All others are left out of app links,
// so an invitation token, access code or return URL can never end up in one.
const PAGE_QUERY_PARAMS = [
  'activeOnly', 'c', 'calendarDate', 'calendarMode', 'commentId', 'dueDate', 'postId', 'q',
  'rsvpFilter', 's', 'search', 'sortBy', 't', 'tab', 'timeframe', 'topics', 'v'
]

/**
 * The address the mobile app opens for a page, or null when the app doesn't handle the host.
 * @param {string} host - may include a port
 * @param {string} path - path and query
 * @returns {URL|null}
 */
export function appPageUrl (host, path) {
  const name = String(host || '').toLowerCase()
  const appHost = name === 'hylo.com' ? DEFAULT_APP_LINK_HOST : name
  if (!APP_LINK_HOSTS.includes(appHost)) return null

  // Joined rather than resolved, so a path like //example.com can't change the host
  const url = new URL(`https://${appHost}${String(path || '').startsWith('/') ? path : '/'}`)
  const query = new URLSearchParams()
  url.searchParams.forEach((value, name) => {
    if (PAGE_QUERY_PARAMS.includes(name)) query.append(name, value)
  })
  url.search = query.toString()
  url.hash = ''
  return url
}

/**
 * An Android intent link that opens this page in the Hylo app, or the Play Store when the
 * app isn't installed. Null for hosts the app doesn't handle.
 */
export function androidIntentUrl (href) {
  let page
  try {
    page = new URL(href)
  } catch {
    return null
  }
  const url = appPageUrl(page.host, `${page.pathname}${page.search}`)
  if (!url) return null
  const fallback = encodeURIComponent(GOOGLE_PLAY_APP_URL)
  return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=https;package=${ANDROID_APP_PACKAGE};S.browser_fallback_url=${fallback};end`
}

/** A browser on Android, not a WebView inside another app (those add "; wv" to the user agent). */
export function isAndroidBrowser (userAgent) {
  return /Android/i.test(userAgent || '') && !/;\s*wv\)/i.test(userAgent || '')
}
