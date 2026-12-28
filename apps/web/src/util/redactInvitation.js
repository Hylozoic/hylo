const REDACTED = 'redacted'

// ?token=, ?accessCode=, and the same inside an encoded returnToUrl (%3Ftoken%3D)
const INVITE_PARAM = /((?:[?&]|%3F|%26)(?:token|accessCode)(?:=|%3D))(?:(?!%26|%23)[^&#\s])*/gi
// /groups/:slug/join/:code, /invite/:code, /view/:code
const INVITE_PATH = /^((?:https?:\/\/[^/]+)?\/(?:groups\/[^/?#]+\/join|invite|view)\/)[^/?#\s]+/i

/** Takes invitation tokens and join link codes out of a URL. */
export function redactInvitationUrl (url) {
  if (typeof url !== 'string') return url
  return url.replace(INVITE_PATH, `$1${REDACTED}`).replace(INVITE_PARAM, `$1${REDACTED}`)
}

/**
 * A copy of the value with invitation tokens and join link codes taken out of
 * every string in it. For payloads that go to analytics and error reporting,
 * whose SDKs add the page address by themselves.
 */
export function redactInvitations (value, depth = 0) {
  if (typeof value === 'string') return redactInvitationUrl(value)
  if (!value || typeof value !== 'object' || depth > 6) return value
  if (Array.isArray(value)) return value.map(item => redactInvitations(item, depth + 1))
  if (Object.getPrototypeOf(value) !== Object.prototype) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactInvitations(item, depth + 1)]))
}
