/**
 * The media provider behind live rooms: Cloudflare RealtimeKit.
 *
 * Everything Hylo asks of the provider goes through this file, so another
 * provider could stand in by offering the same functions. Nothing here
 * decides who may do what: callers check that in Hylo first.
 *
 * Configuration (apps/backend/.env): CLOUDFLARE_ACCOUNT_ID,
 * CLOUDFLARE_REALTIME_APP_ID, CLOUDFLARE_REALTIME_API_TOKEN.
 */

const API = 'https://api.cloudflare.com/client/v4'
const TIMEOUT_MS = 15000

// The roles a RealtimeKit app starts with. Audio rooms use them too for now,
// with the camera left off by Hylo's own room screen; their own listener and
// speaker roles come with the audio stage.
export const PROVIDER_ROLES = {
  host: 'group_call_host',
  participant: 'group_call_participant'
}

export function isLiveRoomProviderConfigured () {
  return !!(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_REALTIME_APP_ID && process.env.CLOUDFLARE_REALTIME_API_TOKEN)
}

const kitUrl = path => `${API}/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/realtime/kit/${process.env.CLOUDFLARE_REALTIME_APP_ID}${path}`

async function request (method, path, body, { fetchImpl = fetch } = {}) {
  if (!isLiveRoomProviderConfigured()) throw new Error('Live rooms are not set up on this server')
  const response = await fetchImpl(kitUrl(path), {
    method,
    headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_REALTIME_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  let json = null
  try { json = await response.json() } catch (err) {}
  if (!response.ok || !json?.success) {
    // The provider's own message, never the request (which carries the API token in a header)
    const reason = json?.errors?.[0]?.message || json?.error?.message || `HTTP ${response.status}`
    throw new Error(`The room provider refused: ${reason}`)
  }
  return json.data
}

/** Creates the provider's meeting for a room. Returns its id. */
export async function createProviderMeeting ({ title }, deps) {
  const meeting = await request('POST', '/meetings', { title: String(title || 'Room').slice(0, 120) }, deps)
  return meeting.id
}

/**
 * Lets one person into a meeting. Returns { token, participantId }: the token
 * is what their browser joins with. `userId` is recorded with the provider as
 * the participant's own id, so its webhooks can say who was in the room.
 */
export async function addProviderParticipant ({ meetingId, userId, name, picture, role }, deps) {
  const presetName = PROVIDER_ROLES[role]
  if (!presetName) throw new Error(`Unknown room role "${role}"`)
  const participant = await request('POST', `/meetings/${encodeURIComponent(meetingId)}/participants`, {
    name: String(name || 'Member').slice(0, 80),
    ...(picture ? { picture } : {}),
    preset_name: presetName,
    custom_participant_id: String(userId)
  }, deps)
  return { token: participant.token, participantId: participant.id }
}
