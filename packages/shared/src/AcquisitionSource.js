/**
 * Where a new account first came from. The web app keeps it in the browser and sends it
 * with sign-up; the backend cleans it again and saves it in users.settings.
 */

const MAX_HOST_LENGTH = 253
const MAX_VALUE_LENGTH = 64
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign']
const CHANNELS = ['invite', 'sandbox_demo']
const HOST_PATTERN = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*$/

// Postgres refuses to store NUL characters and half emoji (lone surrogates) in jsonb.
// No \p{} or lookbehind here: the mobile app also bundles this package.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g // eslint-disable-line no-control-regex
const SURROGATES = /[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g
const dropLoneSurrogates = text => text.replace(SURROGATES, match => match.length === 2 ? match : '')

function cleanText (value) {
  if (typeof value !== 'string') return null
  const text = value.slice(0, 1000).replace(CONTROL_CHARACTERS, '').trim().slice(0, MAX_VALUE_LENGTH)
  return dropLoneSurrogates(text).trim() || null
}

/** The host of a URL or bare host, or null if there is none or it is one of Hylo's own. */
function cleanHost (value) {
  if (typeof value !== 'string' || value.length > 2000) return null
  const text = value.trim()
  const host = new URL(text.includes('://') ? text : `https://${text}`).hostname.toLowerCase().replace(/\.$/, '')
  if (host.length > MAX_HOST_LENGTH || !HOST_PATTERN.test(host)) return null
  if (host === 'hylo.com' || host.endsWith('.hylo.com')) return null
  return host
}

/**
 * Keeps only the known keys, as short strings, and reduces the referrer to a host.
 * Takes untrusted input and never throws: anything unusable is dropped.
 * @param {*} input - an object, or its JSON string
 * @returns {{ referrer?, utm_source?, utm_medium?, utm_campaign?, channel? }|null}
 */
export function cleanAcquisitionSource (input) {
  const attempt = fn => {
    try {
      return fn()
    } catch (err) {
      return null
    }
  }

  const source = typeof input === 'string'
    ? attempt(() => input.length <= 5000 ? JSON.parse(input) : null)
    : input
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null

  const own = key => Object.prototype.hasOwnProperty.call(source, key) ? source[key] : undefined
  const result = {}

  const referrer = attempt(() => cleanHost(own('referrer')))
  if (referrer) result.referrer = referrer
  for (const key of UTM_KEYS) {
    const value = attempt(() => cleanText(own(key)))
    if (value) result[key] = value
  }
  const channel = attempt(() => own('channel'))
  if (CHANNELS.includes(channel)) result.channel = channel

  return Object.keys(result).length > 0 ? result : null
}
