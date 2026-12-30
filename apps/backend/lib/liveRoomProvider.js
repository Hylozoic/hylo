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

/**
 * Hylo's own roles at the provider (it calls them presets). A person joins a
 * room with exactly one, picked from three things Hylo knows:
 *   mode     'video' or 'audio': an audio role cannot send video or share a
 *            screen, and is what the provider charges its audio-only rate for;
 *   role     'host' (a steward: may mute, remove and record) or 'participant';
 *   captions whether what this person says is turned into live captions.
 * A video room's participant may also be kept from sharing their screen until a
 * host allows it, for rooms where only hosts share (`share: false`), and from
 * speaking until a host allows it, for rooms where people ask before speaking
 * (`speak: false`): six more, one for each mix of those and captions.
 * An audio room can also have a stage: hosts speak, and everyone else comes in
 * as a 'listener' who has to ask a host before they can. Those are four more.
 * One more, the viewer, is for the muted look into a live room that its card gives:
 * it can see and hear, cannot be seen or heard, and is not shown to the people in the room.
 * All nineteen are made on the provider's app by ensureProviderRoles.
 */
export const LIVE_ROOM_ROLES = ['host', 'participant', 'listener']

// Only a video room's participant can be kept from sharing: a host always may, and nobody shares in an audio room
const keptFromSharing = ({ mode, role, stage, share = true }) => !share && !stage && mode !== 'audio' && role !== 'host'
// Likewise only a video room's participant asks before speaking (an audio room has its stage for that)
const keptFromSpeaking = ({ mode, role, stage, speak = true }) => !speak && !stage && mode !== 'audio' && role !== 'host'

export const providerRoleName = ({ mode, role, captions, stage, share = true, speak = true }) => stage
  ? `hylo_stage_${role === 'host' ? 'host' : 'listener'}${captions ? '_cc' : ''}`
  : `hylo_${mode === 'audio' ? 'audio' : 'video'}_${role === 'host' ? 'host' : 'member'}${keptFromSharing({ mode, role, stage, share }) ? '_noshare' : ''}${keptFromSpeaking({ mode, role, stage, speak }) ? '_asks' : ''}${captions ? '_cc' : ''}`

// Only its colors are used by the provider's own interface, which Hylo does not show
const UNUSED_INTERFACE = {
  design_tokens: {
    border_radius: 'rounded',
    border_width: 'thin',
    spacing_base: 4,
    theme: 'dark',
    colors: {
      brand: { 300: '#023dd0', 400: '#0248f5', 500: '#2160fd', 600: '#3e75fd', 700: '#5c8afe' },
      background: { 600: '#222222', 700: '#1f1f1f', 800: '#1b1b1b', 900: '#181818', 1000: '#141414' },
      danger: '#FF2D2D',
      text: '#EEEEEE',
      text_on_brand: '#EEEEEE',
      success: '#62A504',
      video_bg: '#191919',
      warning: '#FFCD07'
    }
  }
}

/** What the provider is told one role may do. */
export function providerRoleDefinition ({ mode, role, captions, stage = false, share = true, speak = true }) {
  const host = role === 'host'
  const audioOnly = stage || mode === 'audio'
  const seen = audioOnly ? 'NOT_ALLOWED' : 'ALLOWED'
  // Someone kept from sharing can be allowed to by a host, in the room (see can_change_participant_permissions)
  const shares = keptFromSharing({ mode, role, stage, share }) ? 'NOT_ALLOWED' : seen
  // On a stage, a host may speak and a listener may ask to
  // On a stage, a host may speak and a listener may ask to. Someone who asks before speaking in a
  // video room cannot until a host allows them, in the room (see can_change_participant_permissions)
  const heard = stage && !host ? 'CAN_REQUEST' : keptFromSpeaking({ mode, role, stage, speak }) ? 'NOT_ALLOWED' : 'ALLOWED'
  return {
    name: providerRoleName({ mode, role, captions, stage, share, speak }),
    config: {
      view_type: audioOnly ? 'AUDIO_ROOM' : 'GROUP_CALL',
      media: {
        video: { quality: 'hd', frame_rate: 24 },
        screenshare: { quality: 'hd', frame_rate: 5 }
      },
      max_video_streams: { mobile: 9, desktop: 9 },
      max_screenshare_count: audioOnly ? 0 : 1
    },
    permissions: {
      media: {
        audio: { can_produce: heard },
        video: { can_produce: seen },
        screenshare: { can_produce: shares }
      },
      ...(stage ? { stage_enabled: true, stage_access: heard, accept_stage_requests: host } : {}),
      transcription_enabled: !!captions,
      // What only a host may do to other people in the room: mute them (they can unmute again),
      // stop their camera, and stop their screen share or allow them to share (by changing what
      // their role lets them do, for this room only)
      kick_participant: host,
      disable_participant_audio: host,
      disable_participant_video: host,
      disable_participant_screensharing: host,
      pin_participant: host,
      can_spotlight: host,
      can_record: host,
      can_edit_meeting_title: false,
      can_change_participant_permissions: host,
      can_accept_production_requests: host,
      accept_waiting_requests: host,
      // Hylo decides who gets in, so nobody waits at the provider's door
      waiting_room_type: 'SKIP',
      // The name shown is the person's Hylo name
      can_edit_display_name: false,
      can_livestream: false,
      hidden_participant: false,
      is_recorder: false,
      recorder_type: 'NONE',
      show_participant_list: true,
      chat: {
        public: { can_send: true, text: true, files: false },
        private: { can_send: false, can_receive: false, text: false, files: false }
      },
      polls: { can_create: false, can_vote: false, can_view: false },
      plugins: { can_close: false, can_start: false, can_edit_config: false, config: {} },
      connected_meetings: { can_alter_connected_meetings: false, can_switch_connected_meetings: false, can_switch_to_parent_meeting: false }
    },
    ui: UNUSED_INTERFACE
  }
}

export const VIEWER_ROLE_NAME = 'hylo_viewer'

/** What the provider is told a viewer may do: watch, and nothing else. */
export function providerViewerRoleDefinition () {
  const base = providerRoleDefinition({ mode: 'video', role: 'participant', captions: false })
  return {
    ...base,
    name: VIEWER_ROLE_NAME,
    config: { ...base.config, max_screenshare_count: 0 },
    permissions: {
      ...base.permissions,
      media: {
        audio: { can_produce: 'NOT_ALLOWED' },
        video: { can_produce: 'NOT_ALLOWED' },
        screenshare: { can_produce: 'NOT_ALLOWED' }
      },
      hidden_participant: true,
      show_participant_list: false,
      chat: {
        public: { can_send: false, text: false, files: false },
        private: { can_send: false, can_receive: false, text: false, files: false }
      }
    }
  }
}

const allRoleDefinitions = () => [
  providerViewerRoleDefinition(),
  ...['video', 'audio'].flatMap(mode =>
    ['host', 'participant'].flatMap(role => [false, true].map(captions => providerRoleDefinition({ mode, role, captions })))),
  // A video room's participant who cannot share, cannot speak, or both, until a host allows it
  ...[[false, true], [true, false], [false, false]].flatMap(([share, speak]) =>
    [false, true].map(captions => providerRoleDefinition({ mode: 'video', role: 'participant', captions, share, speak }))),
  ...['host', 'listener'].flatMap(role => [false, true].map(captions => providerRoleDefinition({ mode: 'audio', role, captions, stage: true })))
]

export function isLiveRoomProviderConfigured () {
  return !!(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_REALTIME_APP_ID && process.env.CLOUDFLARE_REALTIME_API_TOKEN)
}

const kitUrl = path => `${API}/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/realtime/kit/${process.env.CLOUDFLARE_REALTIME_APP_ID}${path}`

// A join token is only needed to get into the room, and anyone holding it can use it, so it is
// good for minutes, not the provider's default of 100 days. Someone already in the room is not put
// out when it runs out, but the SDK reconnects after a dropped connection with the token it joined
// with, so the browser asks for a new one (joinLiveRoom, with every check made again) once this
// one is too old to get back in with.
export const JOIN_TOKEN_MINUTES = 10
// A viewer's token is for a look that starts now
export const VIEWER_TOKEN_MINUTES = 3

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
 * since a moment: [{ id, meetingId, status, startedAt, endedAt, captionSeconds }].
 */
export async function listProviderSessions ({ since }, deps) {
  const sessions = await everyPage(`/sessions?start_time=${encodeURIComponent(since.toISOString())}&sort_by=createdAt&sort_order=ASC`, data => data?.sessions, deps)
  return sessions.map(session => ({
    id: session.id,
    meetingId: session.associated_id,
    status: session.status,
    startedAt: session.started_at,
    endedAt: session.ended_at || null,
    // How much speech the provider has turned into captions in this session so far
    captionSeconds: Math.round((Number(session.transcription_minutes_consumed) || 0) * 60)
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

/**
 * Makes sure Hylo's roles exist on the provider's app and say what this file
 * says: missing ones are created, the rest brought up to date. Returns
 * { created, updated } as lists of names. Safe to run at any time.
 */
export async function ensureProviderRoles (deps) {
  const existing = await everyPage('/presets', data => data, deps)
  const idByName = Object.fromEntries(existing.map(preset => [preset.name, preset.id]))
  const result = { created: [], updated: [] }
  for (const definition of allRoleDefinitions()) {
    if (idByName[definition.name]) {
      await request('PATCH', `/presets/${encodeURIComponent(idByName[definition.name])}`, definition, deps)
      result.updated.push(definition.name)
    } else {
      await request('POST', '/presets', definition, deps)
      result.created.push(definition.name)
    }
  }
  return result
}

const MAX_TRANSCRIPT_BYTES = 5 * 1024 * 1024

/**
 * The rows of the provider's transcript file. It has no header, and each row is
 * six quoted cells: the time said (seconds since 1970), the provider's ids for
 * the connection and the person, the Hylo user id given when they were let
 * in, their name, and what they said. A quote inside a cell is doubled.
 */
export function parseProviderTranscript (csv) {
  const lines = []
  const row = /^"((?:[^"]|"")*)","((?:[^"]|"")*)","((?:[^"]|"")*)","((?:[^"]|"")*)","((?:[^"]|"")*)","((?:[^"]|"")*)"\s*$/
  // What was said may itself hold a line break, so rows are split only where a new row can begin
  for (const raw of String(csv || '').split(/\r?\n(?="\d)/)) {
    const cells = raw.match(row)
    if (!cells) continue
    const [seconds, , , hyloUserId, name, text] = cells.slice(1).map(cell => cell.replace(/""/g, '"'))
    const said = text.trim()
    if (!said || !/^\d+$/.test(seconds)) continue
    lines.push({
      at: new Date(Number(seconds) * 1000).toISOString(),
      userId: /^[1-9][0-9]*$/.test(hyloUserId) ? hyloUserId : null,
      name: name.trim().slice(0, 120),
      text: said.slice(0, 2000)
    })
  }
  return lines.sort((a, b) => a.at.localeCompare(b.at))
}

/**
 * What was said in a session, as the provider's captions recorded it:
 * [{ at, userId, name, text }], oldest first. Empty when it has nothing.
 */
export async function getProviderTranscript ({ sessionId }, deps = {}) {
  let data
  try {
    data = await request('GET', `/sessions/${encodeURIComponent(sessionId)}/transcript`, null, deps)
  } catch (err) {
    if (/not found|no transcript/i.test(err.message)) return []
    throw err
  }
  if (!data?.transcript_download_url) return []
  const response = await (deps.fetchImpl || fetch)(data.transcript_download_url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!response.ok) throw new Error(`The transcript could not be fetched (HTTP ${response.status})`)
  const csv = await response.text()
  if (csv.length > MAX_TRANSCRIPT_BYTES) throw new Error('The transcript is too large to keep')
  return parseProviderTranscript(csv)
}

/** How many people are in a meeting right now; 0 when nobody is. */
export async function getProviderLiveCount ({ meetingId }, deps) {
  try {
    const session = await request('GET', `/meetings/${encodeURIComponent(meetingId)}/active-session`, null, deps)
    return Number(session?.live_participants) || 0
  } catch (err) {
    // The provider answers "not found" for a meeting nobody is in
    if (/no active session/i.test(err.message)) return 0
    throw err
  }
}

/**
 * Who is in a meeting right now, by their Hylo user ids, from the provider's record of its active
 * session: { sessionId, startedAt, people: [{ userId, joinedAt, leftAt }] }, one entry for each time
 * someone came in (leftAt is null while they are still there). Someone looking in from a card is
 * left out. null when nobody is in the meeting.
 */
export async function getProviderPresence ({ meetingId }, deps) {
  let session
  try {
    session = await request('GET', `/meetings/${encodeURIComponent(meetingId)}/active-session`, null, deps)
  } catch (err) {
    if (/no active session/i.test(err.message)) return null
    throw err
  }
  if (!session?.id) return null
  const people = (await listProviderSessionParticipants({ sessionId: session.id }, deps))
    .filter(person => person.userId)
    .map(({ userId, joinedAt, leftAt }) => ({ userId, joinedAt, leftAt }))
  return { sessionId: session.id, startedAt: session.started_at || session.created_at || null, people }
}

/** Puts these people (Hylo user ids) out of a meeting's active session. */
export async function kickProviderParticipants ({ meetingId, userIds }, deps) {
  if (!userIds?.length) return
  await request('POST', `/meetings/${encodeURIComponent(meetingId)}/active-session/kick`, { custom_participant_ids: userIds.map(String) }, deps)
}

const presentRecording = recording => ({
  id: recording.id,
  // INVOKED | RECORDING | UPLOADING | UPLOADED | ERRORED | PAUSED
  status: recording.status,
  downloadUrl: recording.download_url || null,
  fileSize: Number(recording.file_size) || null,
  durationSeconds: Math.round(Number(recording.recording_duration) || 0) || null,
  startedAt: recording.started_time || null,
  stoppedAt: recording.stopped_time || null
})

/** Starts recording a meeting that people are in. Returns the provider's recording. */
export async function startProviderRecording ({ meetingId }, deps) {
  return presentRecording(await request('POST', '/recordings', { meeting_id: meetingId }, deps))
}

/** Stops a recording. The file is ready some time after (see getProviderRecording). */
export async function stopProviderRecording ({ recordingId }, deps) {
  return presentRecording(await request('PUT', `/recordings/${encodeURIComponent(recordingId)}`, { action: 'stop' }, deps))
}

/** A recording as the provider has it now: its status, and where to fetch the file once it is UPLOADED. */
export async function getProviderRecording ({ recordingId }, deps) {
  return presentRecording(await request('GET', `/recordings/${encodeURIComponent(recordingId)}`, null, deps))
}

/** Creates the provider's meeting for a room. Returns its id. */
export async function createProviderMeeting ({ title }, deps) {
  const meeting = await request('POST', '/meetings', { title: String(title || 'Room').slice(0, 120) }, deps)
  return meeting.id
}

// A provider app that has not been set up yet (scripts/setup-live-rooms.js) has none of Hylo's
// roles: make them and try once more, so a new environment works without a manual step
async function addWithRoles (add, deps) {
  try {
    return await add()
  } catch (err) {
    if (!/preset/i.test(err.message)) throw err
    await ensureProviderRoles(deps)
    return add()
  }
}

/**
 * Lets one person watch a meeting without being in it: nobody in the room sees them, and they
 * cannot speak, show a camera or write. Returns { token }. Their time is recorded apart from
 * any time they spend in the room itself (the 'preview-' in front of their id).
 */
export async function addProviderViewer ({ meetingId, userId }, deps) {
  const participant = await addWithRoles(() => request('POST', `/meetings/${encodeURIComponent(meetingId)}/participants`, {
    name: 'Viewer',
    preset_name: VIEWER_ROLE_NAME,
    custom_participant_id: `preview-${userId}`,
    token: { expires_on: new Date(Date.now() + VIEWER_TOKEN_MINUTES * 60 * 1000).toISOString() }
  }, deps), deps)
  return { token: participant.token }
}

/**
 * Lets one person into a meeting. Returns { token, participantId, expiresAt }: the token
 * is what their browser joins with, and expiresAt when it stops being good for joining. `userId` is recorded with the provider as
 * the participant's own id, so its webhooks can say who was in the room.
 * `share: false` keeps a video room's participant from sharing their screen until a host allows it,
 * and `speak: false` from speaking.
 */
export async function addProviderParticipant ({ meetingId, userId, name, picture, role, mode = 'video', captions = false, stage = false, share = true, speak = true }, deps) {
  if (!LIVE_ROOM_ROLES.includes(role) || (role === 'listener') !== (stage && role !== 'host')) throw new Error(`Unknown room role "${role}"`)
  const expiresAt = new Date(Date.now() + JOIN_TOKEN_MINUTES * 60 * 1000).toISOString()
  const add = () => request('POST', `/meetings/${encodeURIComponent(meetingId)}/participants`, {
    name: String(name || 'Member').slice(0, 80),
    ...(picture ? { picture } : {}),
    preset_name: providerRoleName({ mode, role, captions, stage, share, speak }),
    custom_participant_id: String(userId),
    token: { expires_on: expiresAt }
  }, deps)

  const participant = await addWithRoles(add, deps)
  return { token: participant.token, participantId: participant.id, expiresAt }
}
