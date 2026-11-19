/* global bookshelf, Group, GroupMembership, Responsibility, sails */
import { GraphQLError } from 'graphql'
import { addProviderParticipant, createProviderMeeting, getProviderLiveCount, isLiveRoomProviderConfigured } from '../../../lib/liveRoomProvider'
import { canUse, requireAllowance } from '../../../lib/metering'

/**
 * Live rooms (Hylo Pro): audio and video rooms in a group. See
 * lib/liveRoomProvider.js for the media provider behind them.
 *
 * The rules that hold here, in code:
 * - Members only. Every call checks the caller is an active member of the
 *   room's group now, so someone who has left cannot list or join its rooms.
 * - Hylo Pro, per group, to open a room or to join one.
 * - Stewards decide whether the group has rooms at all, and whether any
 *   member may open one or only stewards (groups.settings.liveRooms).
 *   A room is closed by a steward or by whoever opened it.
 * - A join token is asked for on each join, for the person joining, with the
 *   host role only if they are a steward. The browser never sees the
 *   provider's API token.
 */

export const HYLO_PRO_REQUIRED_FOR_ROOMS = 'Live rooms are part of Hylo Pro. This group needs Hylo Pro to use them.'
export const LIVE_ROOM_MODES = ['video', 'audio']
const MAX_ROOMS_PER_GROUP = 20
const MAX_NAME_LENGTH = 80
const MAX_TOPIC_LENGTH = 200

const METER_FOR_MODE = { video: 'room_video_seconds', audio: 'room_audio_seconds' }

async function requireMember (userId, groupId) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!groupId) throw new GraphQLError('No groupId passed into function')
  const group = await Group.find(groupId)
  if (!group) throw new GraphQLError('Group not found')
  if (!(await GroupMembership.hasActiveMembership(userId, group))) throw new GraphQLError('Only members of this group can use its rooms')
  return group
}

const isSteward = (userId, group) => GroupMembership.hasResponsibility(userId, group, Responsibility.constants.RESP_ADMINISTRATION)

const requirePro = async group => {
  if (!(await group.hasPro())) throw new GraphQLError(HYLO_PRO_REQUIRED_FOR_ROOMS, { extensions: { code: 'HYLO_PRO_REQUIRED' } })
}

export const LIVE_ROOM_STARTERS = ['stewards', 'members']
// captions: what people say in a room is shown as live captions. Off until a steward turns it
//   on: the provider charges caption time for every minute a person is connected, speaking or
//   not, which is several times the cost of the room itself.
// recording: stewards may record a room (everyone in it is told); off until a steward turns it on
// keepTranscripts: what the captions heard is kept for the group's members to read and search
//   afterwards. Needs captions. keepTranscriptsSince is when it was last turned on: only rooms
//   that began after that are kept, so nobody's words are kept from a room where they were not told.
export const LIVE_ROOM_DEFAULTS = { enabled: true, starters: 'stewards', captions: false, recording: false, keepTranscripts: false, keepTranscriptsSince: null }

/** A group's room settings with every field present and valid; anything else falls back to its default. */
export function liveRoomSettings (group) {
  const stored = (group.get('settings') || {}).liveRooms
  const input = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : LIVE_ROOM_DEFAULTS.enabled,
    starters: LIVE_ROOM_STARTERS.includes(input.starters) ? input.starters : LIVE_ROOM_DEFAULTS.starters,
    captions: typeof input.captions === 'boolean' ? input.captions : LIVE_ROOM_DEFAULTS.captions,
    recording: typeof input.recording === 'boolean' ? input.recording : LIVE_ROOM_DEFAULTS.recording,
    keepTranscripts: typeof input.keepTranscripts === 'boolean' ? input.keepTranscripts : LIVE_ROOM_DEFAULTS.keepTranscripts,
    keepTranscriptsSince: typeof input.keepTranscriptsSince === 'string' && !Number.isNaN(Date.parse(input.keepTranscriptsSince)) ? input.keepTranscriptsSince : null
  }
}

const requireEnabled = group => {
  if (!liveRoomSettings(group).enabled) throw new GraphQLError('Live rooms are turned off for this group')
}

const presentRoom = row => ({
  id: String(row.id),
  groupId: String(row.group_id),
  name: row.name,
  mode: row.mode,
  topic: row.topic || '',
  // 'open': anyone in the room may speak. 'stage': hosts speak, the rest ask to.
  speakers: row.speakers === 'stage' ? 'stage' : 'open',
  createdById: row.created_by_id ? String(row.created_by_id) : null,
  createdAt: new Date(row.created_at).toISOString()
})

const roomsOf = groupId => bookshelf.knex('live_rooms').where({ group_id: groupId, active: true }).orderBy('id', 'asc')

// How many people are in each room now. Asked of the provider, and remembered for a few
// seconds so a menu that every member has open does not ask once per member.
const LIVE_COUNT_SECONDS = 15
const liveCounts = new Map()
let liveCountSource = null

/** For tests: what answers "how many are in this meeting" in place of the provider, and forgets what was remembered. */
export function setLiveCountSource (source) {
  liveCountSource = source
  liveCounts.clear()
}

async function liveCountFor (row) {
  if (!row.provider_meeting_id) return 0
  const known = liveCounts.get(row.provider_meeting_id)
  if (known && known.until > Date.now()) return known.count
  let count = 0
  try {
    count = await (liveCountSource || getProviderLiveCount)({ meetingId: row.provider_meeting_id })
  } catch (err) {
    // A room list is still worth showing when the provider cannot be reached
    sails.log.error(`Live count failed for room ${row.id}: ${err.message}`)
    count = known?.count || 0
  }
  liveCounts.set(row.provider_meeting_id, { count, until: Date.now() + LIVE_COUNT_SECONDS * 1000 })
  return count
}

async function presentRooms (group, userId) {
  const hasPro = await group.hasPro()
  const settings = liveRoomSettings(group)
  const canManage = await isSteward(userId, group)
  const configured = isLiveRoomProviderConfigured()
  const rows = hasPro && settings.enabled ? await roomsOf(group.id) : []
  const counts = configured || liveCountSource ? await Promise.all(rows.map(liveCountFor)) : rows.map(() => 0)
  return {
    hasPro,
    configured,
    settings,
    canManage,
    canOpen: hasPro && settings.enabled && (canManage || settings.starters === 'members'),
    modes: LIVE_ROOM_MODES,
    // How many people are in the group's rooms now, in all and room by room
    liveCount: counts.reduce((sum, count) => sum + count, 0),
    rooms: rows.map((row, index) => ({ ...presentRoom(row), liveCount: counts[index] }))
  }
}

/**
 * A group's rooms, for its members: { hasPro, configured, settings, canManage, canOpen, modes, liveCount, rooms }.
 * Works without Hylo Pro, so the menu can show what Pro would add; it lists no rooms then,
 * nor when the stewards have turned rooms off.
 */
export async function groupLiveRooms ({ userId, groupId }) {
  const group = await requireMember(userId, groupId)
  return presentRooms(group, userId)
}

/**
 * Saves a group's room settings: { enabled, starters }. Stewards only; fields
 * left out keep their value. Returns the same shape as groupLiveRooms.
 */
export async function updateLiveRoomSettings ({ userId, groupId, settings }) {
  const group = await requireMember(userId, groupId)
  if (!(await isSteward(userId, group))) throw new GraphQLError('Only stewards of this group can change its room settings')
  const input = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : null
  if (!input) throw new GraphQLError('Invalid room settings')
  if (input.enabled !== undefined && typeof input.enabled !== 'boolean') throw new GraphQLError('Invalid room settings: enabled must be true or false')
  if (input.starters !== undefined && !LIVE_ROOM_STARTERS.includes(input.starters)) throw new GraphQLError(`Invalid room settings: starters must be one of ${LIVE_ROOM_STARTERS.join(', ')}`)
  if (input.captions !== undefined && typeof input.captions !== 'boolean') throw new GraphQLError('Invalid room settings: captions must be true or false')
  if (input.recording !== undefined && typeof input.recording !== 'boolean') throw new GraphQLError('Invalid room settings: recording must be true or false')

  if (input.keepTranscripts !== undefined && typeof input.keepTranscripts !== 'boolean') throw new GraphQLError('Invalid room settings: keepTranscripts must be true or false')

  const before = liveRoomSettings(group)
  const next = { ...before }
  for (const key of ['enabled', 'starters', 'captions', 'recording', 'keepTranscripts']) {
    if (input[key] !== undefined) next[key] = input[key]
  }
  // There is nothing to keep without captions
  if (!next.captions) next.keepTranscripts = false
  // The moment it was turned on is set here, never taken from the browser
  if (next.keepTranscripts && !before.keepTranscripts) next.keepTranscriptsSince = new Date().toISOString()
  if (!next.keepTranscripts) next.keepTranscriptsSince = null
  // Only this key, in one statement, so a concurrent change to another setting is not overwritten
  await bookshelf.knex('groups').where('id', group.id).update({
    settings: bookshelf.knex.raw("jsonb_set(COALESCE(settings, '{}'::jsonb), '{liveRooms}', ?::jsonb)", [JSON.stringify(next)]),
    updated_at: new Date()
  })
  return presentRooms(await group.refresh(), userId)
}

/**
 * Opens a room in a group: stewards, or any member if the group allows that.
 * The group needs Hylo Pro. Returns the room.
 */
export async function createLiveRoom ({ userId, groupId, name, mode = 'video', topic = '', speakers = 'open' }, deps = {}) {
  const group = await requireMember(userId, groupId)
  await requirePro(group)
  requireEnabled(group)
  if (liveRoomSettings(group).starters !== 'members' && !(await isSteward(userId, group))) {
    throw new GraphQLError('Only stewards of this group can open a room')
  }
  if (!(deps.isConfigured || isLiveRoomProviderConfigured)()) throw new GraphQLError('Live rooms are not set up on this server')

  const cleanName = typeof name === 'string' ? name.trim() : ''
  const cleanTopic = typeof topic === 'string' ? topic.trim() : ''
  if (!cleanName) throw new GraphQLError('Give the room a name')
  if (cleanName.length > MAX_NAME_LENGTH) throw new GraphQLError(`A room name can be up to ${MAX_NAME_LENGTH} characters`)
  if (cleanTopic.length > MAX_TOPIC_LENGTH) throw new GraphQLError(`A room topic can be up to ${MAX_TOPIC_LENGTH} characters`)
  if (!LIVE_ROOM_MODES.includes(mode)) throw new GraphQLError('A room is either video or audio')
  if (!['open', 'stage'].includes(speakers)) throw new GraphQLError('A room is either open for anyone to speak or has a stage')
  if (speakers === 'stage' && mode !== 'audio') throw new GraphQLError('Only an audio room can have a stage')
  if ((await roomsOf(group.id)).length >= MAX_ROOMS_PER_GROUP) throw new GraphQLError(`A group can have up to ${MAX_ROOMS_PER_GROUP} rooms`)

  let meetingId
  try {
    // The provider is given the room's name only, not the group's
    meetingId = await (deps.createMeeting || createProviderMeeting)({ title: cleanName })
  } catch (err) {
    sails.log.error(`createLiveRoom failed for group ${group.id}: ${err.message}`)
    throw new GraphQLError(`The room could not be opened: ${err.message}`)
  }

  const [row] = await bookshelf.knex('live_rooms')
    .insert({ group_id: group.id, name: cleanName, mode, topic: cleanTopic, speakers, provider_meeting_id: meetingId, created_by_id: userId })
    .returning('*')
  return presentRoom(row)
}

/** Closes a room: it leaves the menu and can no longer be joined. For stewards and whoever opened it. */
export async function closeLiveRoom ({ userId, roomId }) {
  const row = roomId ? await bookshelf.knex('live_rooms').where({ id: roomId, active: true }).first() : null
  if (!row) throw new GraphQLError('Room not found')
  const group = await requireMember(userId, row.group_id)
  if (String(row.created_by_id) !== String(userId) && !(await isSteward(userId, group))) {
    throw new GraphQLError('Only stewards of this group, or the person who opened a room, can close it')
  }
  await bookshelf.knex('live_rooms').where('id', row.id).update({ active: false, updated_at: new Date() })
  return { success: true }
}

/**
 * Lets the caller into a room. Returns { room, authToken, role, me }: the
 * token is for their browser to join the provider's meeting with, as a host
 * if they are a steward and as a participant otherwise.
 */
export async function joinLiveRoom ({ userId, roomId }, deps = {}) {
  if (!/^[1-9][0-9]{0,18}$/.test(String(roomId))) throw new GraphQLError('Room not found')
  const row = await bookshelf.knex('live_rooms').where({ id: roomId, active: true }).first()
  if (!row) throw new GraphQLError('Room not found')
  const group = await requireMember(userId, row.group_id)
  await requirePro(group)
  requireEnabled(group)
  if (!(deps.isConfigured || isLiveRoomProviderConfigured)()) throw new GraphQLError('Live rooms are not set up on this server')
  if (!row.provider_meeting_id) throw new GraphQLError('This room is not ready yet')
  // Nobody new comes in once the group's minutes are used up; people already in a room stay
  await requireAllowance(group.id, METER_FOR_MODE[row.mode] || METER_FOR_MODE.video)

  const user = await bookshelf.knex('users').where('id', userId).first('name', 'avatar_url')
  const mode = row.mode === 'audio' ? 'audio' : 'video'
  const stage = mode === 'audio' && row.speakers === 'stage'
  // Stewards host every room. On a stage, whoever opened the room hosts it too, so a member
  // who opens one can speak in it and let others up; everyone else there listens until asked up.
  const hosts = (await isSteward(userId, group)) || (stage && String(row.created_by_id) === String(userId))
  const role = hosts ? 'host' : stage ? 'listener' : 'participant'
  // Captions stop when the group's caption time is used up; the room itself carries on
  const captions = liveRoomSettings(group).captions && (await canUse(group.id, 'caption_seconds')).allowed
  let participant
  try {
    participant = await (deps.addParticipant || addProviderParticipant)({
      meetingId: row.provider_meeting_id,
      userId,
      name: user?.name || '',
      picture: /^https:\/\//.test(user?.avatar_url || '') ? user.avatar_url : null,
      role,
      mode,
      captions,
      stage
    })
  } catch (err) {
    sails.log.error(`joinLiveRoom failed for room ${row.id}: ${err.message}`)
    throw new GraphQLError(`You could not be let into the room: ${err.message}`)
  }
  return {
    room: presentRoom(row),
    authToken: participant.token,
    role,
    captions,
    // Whether what is said will be kept afterwards, so the room can say so to everyone in it
    transcriptKept: captions && liveRoomSettings(group).keepTranscripts,
    // Whether this person is offered the record button; the server checks again when they press it
    canRecord: role === 'host' && liveRoomSettings(group).recording,
    me: { id: String(userId), name: user?.name || '' }
  }
}
