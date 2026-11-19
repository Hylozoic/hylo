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

// A join token is only needed to get into the room, so it is not left valid for
// the provider's default of 100 days. Someone already in a room is not put out when it runs out.
const JOIN_TOKEN_HOURS = 12

async function request (method, path, body, deps) {
  return (await requestWithPaging(method, path, body, deps)).data
}

async function requestWithPaging (method, path, body, { fetchImpl = fetch } = {}) {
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
  return json
}

const PAGE_SIZE = 100
const MAX_PAGES = 50

// Every item of a paged list: `pick` takes the list out of one page's data
async function everyPage (path, pick, deps) {
  const items = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const json = await requestWithPaging('GET', `${path}${path.includes('?') ? '&' : '?'}page_no=${page}&per_page=${PAGE_SIZE}`, null, deps)
    const found = pick(json.data) || []
    items.push(...found)
    if (found.length < PAGE_SIZE || items.length >= (json.paging?.total_count || 0)) break
  }
  return items
}

/**
 * The provider's sessions (one stretch of a meeting being in use) that started
 * since a moment: [{ id, meetingId, status, startedAt, endedAt }].
 */
export async function listProviderSessions ({ since }, deps) {
  const sessions = await everyPage(`/sessions?start_time=${encodeURIComponent(since.toISOString())}&sort_by=createdAt&sort_order=ASC`, data => data?.sessions, deps)
  return sessions.map(session => ({
    id: session.id,
    meetingId: session.associated_id,
    status: session.status,
    startedAt: session.started_at,
    endedAt: session.ended_at || null
  }))
}

/**
 * Who was in a session and for how long: [{ id, userId, joinedAt, leftAt,
 * seconds, audioOnly }]. userId is the Hylo user id given when they were let
 * in. `audioOnly` is whether the provider counts them at its audio-only rate,
 * which goes by the kind of role they joined with, not by their camera.
 */
export async function listProviderSessionParticipants ({ sessionId }, deps) {
  const participants = await everyPage(`/sessions/${encodeURIComponent(sessionId)}/participants?include_peer_events=true`, data => data?.participants, deps)
  return participants.map(participant => ({
    id: participant.id,
    userId: /^[1-9][0-9]*$/.test(String(participant.custom_participant_id || '')) ? String(participant.custom_participant_id) : null,
    joinedAt: participant.joined_at,
    leftAt: participant.left_at || null,
    seconds: Math.round((Number(participant.duration) || 0) * 60),
    audioOnly: (participant.peer_events || []).length > 0 && participant.peer_events.every(event => event.preset_view_type === 'AUDIO_ROOM')
  }))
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
    custom_participant_id: String(userId),
    token: { expires_on: new Date(Date.now() + JOIN_TOKEN_HOURS * 3600 * 1000).toISOString() }
  }, deps)
  return { token: participant.token, participantId: participant.id }
}
