import { cleanAcquisitionSource } from '@hylo/shared'
import { getCookieConsent } from 'util/cookieConsent'
import isWebView from 'util/webView'

/**
 * Where this browser first came from, sent with sign-up so a new account can keep it.
 * Nothing here may throw: sign-up has to work when storage is blocked.
 */

export const ACQUISITION_SOURCE_KEY = 'hylo_acquisition_source'

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign']
const INVITE_PATH = /^\/(groups\/[^/]+\/join\/[^/]+|invite\/[^/]+|view\/[^/]+|h\/use-invitation|h\/invitation)(\/|$)/

const analyticsRejected = () => getCookieConsent()?.analytics === false

/** The stored source, or null when there is none or the person has rejected analytics. */
export function getAcquisitionSource () {
  try {
    if (analyticsRejected()) return null
    return cleanAcquisitionSource(window.localStorage.getItem(ACQUISITION_SOURCE_KEY))
  } catch (err) {
    return null
  }
}

export function clearAcquisitionSource () {
  try {
    window.localStorage.removeItem(ACQUISITION_SOURCE_KEY)
  } catch (err) {}
}

function save (source) {
  try {
    if (source && !analyticsRejected()) window.localStorage.setItem(ACQUISITION_SOURCE_KEY, JSON.stringify(source))
  } catch (err) {}
}

/**
 * Call once per page load. The first visit with an external referrer or a utm tag sets
 * those together; the first invite link sets the channel. Later visits change neither.
 */
export function captureAcquisitionSource ({ location = window.location, referrer = document.referrer } = {}) {
  try {
    if (isWebView()) return
    const stored = getAcquisitionSource() || {}
    const next = { ...stored }

    if (!stored.referrer && !UTM_KEYS.some(key => stored[key])) {
      const params = new URLSearchParams(location.search)
      const visit = cleanAcquisitionSource({
        referrer,
        ...Object.fromEntries(UTM_KEYS.map(key => [key, params.get(key)]))
      }) || {}
      if (visit.referrer === location.hostname) delete visit.referrer
      Object.assign(next, visit)
    }
    if (!stored.channel && INVITE_PATH.test(location.pathname)) next.channel = 'invite'

    if (Object.keys(next).length > Object.keys(stored).length) save(next)
  } catch (err) {}
}

/** For the sign-up link in the /sandbox demo banner. */
export function markSandboxSignup () {
  const stored = getAcquisitionSource()
  if (!stored?.channel) save({ ...stored, channel: 'sandbox_demo' })
}
