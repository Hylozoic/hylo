import { pathnameOpensPost } from '@hylo/navigation'
import { isDrawerNavLayout } from 'util/mobile'

/**
 * True when a cold load or refresh should show the context menu instead of
 * the view. Only applies when the screen cannot show the menu and view together.
 * Deep links that should open their destination (posts, invites, a DM thread)
 * stay on that destination.
 */
export function shouldOpenContextMenuOnColdLoad ({
  pathname = '',
  search = '',
  viewportWidth
} = {}) {
  if (!isDrawerNavLayout(viewportWidth)) return false
  if (pathnameOpensPost(pathname, search)) return false
  if (pathname.startsWith('/welcome')) return false
  if (pathname.startsWith('/create-group')) return false
  if (pathname.startsWith('/invite/') || pathname.startsWith('/view/') || pathname.startsWith('/h/')) return false
  if (pathname.includes('/join/')) return false
  if (/^\/messages\/.+/.test(pathname)) return false

  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  if (params.has('accessCode') || params.has('token')) return false

  return true
}
