import { URL } from 'react-native-url-polyfill'
import { DEFAULT_APP_HOST } from './config'

const HYLO_WEB_ORIGINS = new Set([
  'https://hylo.com',
  'https://www.hylo.com',
  'https://staging.hylo.com'
])

/**
 * Hylo-as-OIDC-provider and third-party OIDC flows must stay in the system browser.
 * Used when App Links still deliver these URLs to the native app (merged manifest, etc.).
 */
export function shouldOpenHyloOidcInExternalBrowser (providedPathOrURL: string): boolean {
  try {
    const u = new URL(providedPathOrURL, DEFAULT_APP_HOST)
    if (!HYLO_WEB_ORIGINS.has(u.origin)) return false
    const p = u.pathname
    if (p === '/oauth' || p.startsWith('/oauth/')) return true
    if (p.startsWith('/noo/oauth')) return true
    if (p.startsWith('/noo/oidc')) return true
    return false
  } catch {
    return false
  }
}

/** Full https URL to hand to Linking.openURL (preserves staging vs www). */
export function hyloUrlForExternalBrowser (providedPathOrURL: string): string {
  return new URL(providedPathOrURL, DEFAULT_APP_HOST).toString()
}
