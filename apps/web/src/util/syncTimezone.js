import { isSandboxMode } from 'sandbox/isSandbox'
import updateUserSettings from 'store/actions/updateUserSettings'

// The last value the server did not accept, so it isn't sent again on every page load
const REJECTED_KEY = 'hylo-timezone-rejected'

/** The browser's IANA time zone (e.g. 'Europe/Berlin'), or undefined when it can't tell. */
export function browserTimezone () {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch (e) {
    return undefined
  }
}

/**
 * Saves the browser's time zone on the account when it differs from the saved one, so email
 * digests arrive in the person's morning. Also runs in the mobile app's WebView.
 * Never rejects: a failed save is tried again on the next page load.
 * @param {Function} dispatch
 * @param {Object} me - as just fetched from the server, with settings.timezone
 */
export default async function syncTimezone (dispatch, me) {
  const timezone = browserTimezone()
  if (!me?.id || !timezone || me.settings?.timezone === timezone || isSandboxMode()) return

  const rejectedValue = `${me.id}:${timezone}`
  try {
    if (window.localStorage.getItem(REJECTED_KEY) === rejectedValue) return
    const action = await dispatch(updateUserSettings({ settings: { timezone } }))
    const updatedMe = action?.payload?.data?.updateMe
    if (updatedMe && updatedMe.settings?.timezone !== timezone) {
      window.localStorage.setItem(REJECTED_KEY, rejectedValue)
    }
  } catch (e) {
    // Digests keep their previous send time
  }
}
