const MAX_RETURN_PATH_LENGTH = 2000

/**
 * The path when it stays inside the app, else null. The return path can come from
 * a link's returnToUrl param, so a full or protocol-relative URL, or one a browser
 * would read as such (backslashes, tabs and newlines), must not send anyone to
 * another site. The backend applies the same rules (sanitizeReturnToUrl).
 * @param {*} returnToPath
 * @returns {string|null}
 */
export function sanitizeReturnToPath (returnToPath) {
  if (typeof returnToPath !== 'string' || returnToPath.length > MAX_RETURN_PATH_LENGTH) return null
  if (!returnToPath.startsWith('/') || returnToPath.startsWith('//')) return null
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(returnToPath)) return null
  return returnToPath
}

/**
 * True when a stored return path carries group invite credentials (join link or email invite).
 * @param {string|null|undefined} returnToPath
 */
export function isInviteReturnPath (returnToPath) {
  if (!returnToPath) return false
  try {
    const url = new URL(returnToPath, 'https://hylo.com')
    return url.searchParams.has('accessCode') || url.searchParams.has('token')
  } catch {
    return false
  }
}

/**
 * The path without its group invite credentials.
 * @param {string} path - path + query
 */
export function withoutInviteParams (path) {
  const [pathname, search = ''] = path.split('?')
  const params = new URLSearchParams(search)
  params.delete('accessCode')
  params.delete('token')
  const rest = params.toString()
  return rest ? `${pathname}?${rest}` : pathname
}

/**
 * Whether the current location matches the stored return destination (path + query).
 * @param {{ pathname: string, search: string }} location
 * @param {string} returnToPath
 */
export function isAtReturnToPath (location, returnToPath) {
  if (!returnToPath) return false
  try {
    const dest = new URL(returnToPath, 'https://hylo.com')
    return location.pathname === dest.pathname && location.search === dest.search
  } catch {
    return false
  }
}

/**
 * A /login or /signup link that brings the person back to `returnToPath` afterwards
 * (NonAuthLayoutRouter stores the returnToUrl param as the returnToPath).
 * @param {string} authPath - '/login' or '/signup'
 * @param {string|null|undefined} returnToPath - path + query to come back to
 */
export function authPathWithReturnTo (authPath, returnToPath) {
  if (!sanitizeReturnToPath(returnToPath) || returnToPath === '/') return authPath
  return `${authPath}?returnToUrl=${encodeURIComponent(returnToPath)}`
}
