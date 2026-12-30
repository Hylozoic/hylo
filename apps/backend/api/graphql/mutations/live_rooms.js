/* global bookshelf, Group, GroupMembership, GroupView, Post, Responsibility, sails */
import { GraphQLError } from 'graphql'
import { addProviderParticipant, addProviderViewer, createProviderMeeting, getProviderLiveCount, getProviderPresence, isLiveRoomProviderConfigured, kickProviderParticipants } from '../../../lib/liveRoomProvider'
import { canUse, requireAllowance } from '../../../lib/metering'
import { deleteFromS3, signedPrivateUrl, uploadPrivateStream } from '../../../lib/uploader/storage'
import HyloProService from '../../services/HyloProService'
import RedisClient from '../../services/RedisClient'

/**
 * Live rooms (Hylo Pro): audio and video rooms. A live room is a post of type
 * 'live_room', so it is scheduled, shared, listed and commented on like any
 * post; the live_rooms table keeps what a post has no place for. See
 * lib/liveRoomProvider.js for the media provider behind them.
 *
 * The rules that hold here, in code:
 * - Anyone who can see the post can come into its room, checked on every join.
 * - The first group a live room post goes to is the room's group (for a space,
 *   its parent group). Its Hylo Pro plan decides what rooms can do (see
 *   LIVE_ROOM_PRO_FEATURES), and the room's minutes come out of its allowance.
 * - Stewards of that group decide whether it has rooms at all, and whether
 *   any member may make one or only stewards (groups.settings.liveRooms).
 * - A room posted in a space is the parent group's in every way: its plan, minutes, settings
 *   (and the room's own overrides, kept in the parent's settings), its hosts (the parent's
 *   stewards and moderators, where a space's roles are held), who counts as a member for the
 *   guest rule (anyone in the space is in the parent too), and where its recordings and
 *   transcripts are listed. Those are shown only to people who can see the room's post.
 * - A room's hosts are whoever made the post and the stewards and moderators
 *   (manage content) of its group. A host can end the room, mute anyone (who
 *   can unmute again), stop anyone's screen share, and allow someone to share
 *   where only hosts may.
 * - A video room's hosts' browsers send a picture of the room now and then, which
 *   the post shows once the room is over. It is a photo of people, so it is a
 *   private file, and everyone coming into the room is told it is kept.
 * - A join token is asked for on each join, for the person joining, and is good for a few minutes
 *   (lib/liveRoomProvider.js JOIN_TOKEN_MINUTES). A browser that loses its connection after that
 *   joins again, through every check here. The browser never sees the provider's API token.
 * - A room on a public post can be seen by people outside its group (guests),
 *   but it is the group's room, on the group's minutes. Guests may be in it only
 *   while a member of the room's group is, or, for a room with a start and end
 *   time, from 15 minutes before it starts until 15 minutes after it ends. When
 *   that stops being so, everyone in the room is warned, and a minute later the
 *   guests are put out of it (see checkLiveRoomGuests). The room itself stays,
 *   for members to come back to.
 */

export const HYLO_PRO_REQUIRED_FOR_ROOMS = 'Live rooms are part of Hylo Pro. This group needs Hylo Pro to use them.'

// The Hylo Pro features (packages/shared HyloProFeatures.js) that live rooms are made of, each
// checked on the room's group:
// - liveAudioVideo: rooms themselves: making and joining one, the card's look in, captions, the stage and the settings
// - recording: starting a recording, watching one, and the recording setting
// - transcriptions: saved transcripts and the setting that keeps them
export const LIVE_ROOM_PRO_FEATURES = ['liveAudioVideo', 'recording', 'transcriptions']
const NOT_IN_PLAN = {
  liveAudioVideo: "This group's Hylo Pro plan doesn't include live rooms.",
  recording: "This group's Hylo Pro plan doesn't include recording live rooms.",
  transcriptions: "This group's Hylo Pro plan doesn't include saved transcripts."
}
export const LIVE_ROOM_POST_TYPE = 'live_room'
export const LIVE_ROOM_MODES = ['video', 'audio']
const MAX_NAME_LENGTH = 80
// The room's picture: a JPEG a host's browser sends, no more often than this and no larger
const STILL_EVERY_SECONDS = 30
const MAX_STILL_BYTES = 600 * 1024
const STILL_LINK_SECONDS = 3600
// The muted look into a live room that its card gives: how long one lasts, and how long before
// the same person is given another of the same room
export const PREVIEW_SECONDS = 120
const PREVIEW_AGAIN_SECONDS = 600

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
// Stewards and those who look after the group's content (Moderators) both keep order in its rooms
const isModerator = async (userId, group) =>
  (await isSteward(userId, group)) || GroupMembership.hasResponsibility(userId, group, Responsibility.constants.RESP_MANAGE_CONTENT)

/**
 * Throws unless the group has live rooms' Pro feature `key` (one of LIVE_ROOM_PRO_FEATURES):
 * HYLO_PRO_REQUIRED without Pro, HYLO_PRO_FEATURE_REQUIRED when its plan leaves the feature out.
 */
export async function requireLiveRoomFeature (group, key) {
  if (await group.hasProFeature(key)) return
  await HyloProService.requireProFeature(group, key, (await group.hasPro()) ? NOT_IN_PLAN[key] : HYLO_PRO_REQUIRED_FOR_ROOMS)
}

/** Which of live rooms' Pro features the group has now: { liveAudioVideo, recording, transcriptions }. */
export async function liveRoomFeatures (group) {
  const features = await group.proFeatures()
  return Object.fromEntries(LIVE_ROOM_PRO_FEATURES.map(key => [key, !!features[key]]))
}

export const LIVE_ROOM_STARTERS = ['stewards', 'members']
// captions: what people say in a room is shown as live captions. Off until a steward turns it
//   on: the provider charges caption time for every minute a person is connected, speaking or
//   not, which is several times the cost of the room itself.
// recording: stewards may record a room (everyone in it is told); off until a steward turns it on
// keepTranscripts: what the captions heard is kept for the group's members to read and search
//   afterwards. Needs captions. keepTranscriptsSince is when it was last turned on: only rooms
//   that began after that are kept, so nobody's words are kept from a room where they were not told.
// micOnJoin: whether people come into a room with their microphone 'muted', 'unmuted', or as they
//   left it in their last room ('choice', remembered by their browser)
// cameraPrompt: whether people coming into a video room are asked to turn their camera on
// screenShare: who may share their screen: 'everyone', or 'hosts' (anyone else asks a host, who can allow it)
// chat: who may write in a room's chat (its post's comments): 'on' (anyone in it), 'off', or 'hosts'
//   (only hosts write; everyone reads)
// askToSpeak: in a video room, people who are not hosts raise a hand and a host lets them speak
// knock: people from outside the group knock on a room on a public post, and a member lets them in
export const LIVE_ROOM_MIC_ON_JOIN = ['muted', 'unmuted', 'choice']
export const LIVE_ROOM_SCREEN_SHARE = ['everyone', 'hosts']
export const LIVE_ROOM_CHAT = ['on', 'off', 'hosts']
export const LIVE_ROOM_DEFAULTS = { enabled: true, starters: 'stewards', captions: false, recording: false, keepTranscripts: false, keepTranscriptsSince: null, micOnJoin: 'muted', cameraPrompt: false, screenShare: 'everyone', chat: 'on', askToSpeak: false, knock: false }

// The settings one room can set for itself, over its group's: each must be a valid value of its own
const isBoolean = value => typeof value === 'boolean'
const ROOM_SETTING_VALID = {
  micOnJoin: value => LIVE_ROOM_MIC_ON_JOIN.includes(value),
  cameraPrompt: isBoolean,
  screenShare: value => LIVE_ROOM_SCREEN_SHARE.includes(value),
  chat: value => LIVE_ROOM_CHAT.includes(value),
  askToSpeak: isBoolean,
  knock: isBoolean
}
export const LIVE_ROOM_OVERRIDE_KEYS = Object.keys(ROOM_SETTING_VALID)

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
    keepTranscriptsSince: typeof input.keepTranscriptsSince === 'string' && !Number.isNaN(Date.parse(input.keepTranscriptsSince)) ? input.keepTranscriptsSince : null,
    micOnJoin: LIVE_ROOM_MIC_ON_JOIN.includes(input.micOnJoin) ? input.micOnJoin : LIVE_ROOM_DEFAULTS.micOnJoin,
    cameraPrompt: typeof input.cameraPrompt === 'boolean' ? input.cameraPrompt : LIVE_ROOM_DEFAULTS.cameraPrompt,
    screenShare: LIVE_ROOM_SCREEN_SHARE.includes(input.screenShare) ? input.screenShare : LIVE_ROOM_DEFAULTS.screenShare,
    chat: LIVE_ROOM_CHAT.includes(input.chat) ? input.chat : LIVE_ROOM_DEFAULTS.chat,
    askToSpeak: isBoolean(input.askToSpeak) ? input.askToSpeak : LIVE_ROOM_DEFAULTS.askToSpeak,
    knock: isBoolean(input.knock) ? input.knock : LIVE_ROOM_DEFAULTS.knock
  }
}

/**
 * What one room sets for itself over its group's settings: only the keys it overrides, each valid
 * (anything else is left out). Kept in the room's group's settings, under liveRoomOverrides and the
 * room's id, so a room needs no column of its own.
 */
export function liveRoomOverrides (group, roomId) {
  const all = (group.get('settings') || {}).liveRoomOverrides
  const stored = all && typeof all === 'object' ? all[String(roomId)] : null
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  return Object.fromEntries(LIVE_ROOM_OVERRIDE_KEYS.filter(key => key in stored && ROOM_SETTING_VALID[key](stored[key])).map(key => [key, stored[key]]))
}

/** A room's settings: its group's, with whatever the room sets for itself over them. */
export function roomSettingsFor (group, roomId) {
  return { ...liveRoomSettings(group), ...liveRoomOverrides(group, roomId) }
}

// A room's own settings as they arrive with its post (liveRoomSettings): null or {} means "use the
// group's settings"; otherwise only known keys with valid values
function cleanRoomOverrides (input) {
  if (input === null || input === undefined) return {}
  if (typeof input !== 'object' || Array.isArray(input)) throw new GraphQLError('Invalid room settings')
  const clean = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === null || value === undefined) continue
    if (!ROOM_SETTING_VALID[key]) throw new GraphQLError(`Invalid room settings: ${key} is not a room setting`)
    if (!ROOM_SETTING_VALID[key](value)) throw new GraphQLError(`Invalid room settings: ${key} has an invalid value`)
    clean[key] = value
  }
  return clean
}

// Saves (or, when empty, clears) one room's own settings, in one statement that touches nothing else
async function saveRoomOverrides (groupId, roomId, overrides, { transacting } = {}) {
  const key = String(roomId)
  const value = Object.keys(overrides).length
    ? bookshelf.knex.raw("COALESCE(settings->'liveRoomOverrides', '{}'::jsonb) || jsonb_build_object(?::text, ?::jsonb)", [key, JSON.stringify(overrides)])
    : bookshelf.knex.raw("COALESCE(settings->'liveRoomOverrides', '{}'::jsonb) - ?::text", [key])
  await bookshelf.knex('groups').where('id', groupId)
    .modify(q => { if (transacting) q.transacting(transacting) })
    .update({ settings: bookshelf.knex.raw("jsonb_set(COALESCE(settings, '{}'::jsonb), '{liveRoomOverrides}', ?)", [value]), updated_at: new Date() })
}

const requireEnabled = group => {
  if (!liveRoomSettings(group).enabled) throw new GraphQLError('Live rooms are turned off for this group')
}

const presentRoom = row => ({
  id: String(row.id),
  postId: row.post_id ? String(row.post_id) : null,
  groupId: String(row.group_id),
  name: row.name,
  mode: row.mode === 'audio' ? 'audio' : 'video',
  // 'open': anyone in the room may speak. 'stage': hosts speak, the rest ask to.
  speakers: row.speakers === 'stage' ? 'stage' : 'open',
  createdById: row.created_by_id ? String(row.created_by_id) : null,
  createdAt: new Date(row.created_at).toISOString(),
  endedAt: row.ended_at ? new Date(row.ended_at).toISOString() : null
})

// How many people are in each room now. Asked of the provider, and remembered for a few
// seconds so a list that every member has open does not ask once per member.
const LIVE_COUNT_SECONDS = 15
const liveCounts = new Map()
let liveCountSource = null

/** For tests: what answers "how many are in this meeting" in place of the provider, and forgets what was remembered. */
export function setLiveCountSource (source) {
  liveCountSource = source
  liveCounts.clear()
}

// What the provider says: everyone connected to the room's meeting, people looking in included
async function providerCountFor (row) {
  const known = liveCounts.get(row.provider_meeting_id)
  if (known && known.until > Date.now()) return known.count
  let count = 0
  try {
    count = await (liveCountSource || getProviderLiveCount)({ meetingId: row.provider_meeting_id })
  } catch (err) {
    // A post is still worth showing when the provider cannot be reached
    sails.log.error(`Live count failed for room ${row.id}: ${err.message}`)
    count = known?.count || 0
  }
  liveCounts.set(row.provider_meeting_id, { count, until: Date.now() + LIVE_COUNT_SECONDS * 1000 })
  return count
}

async function liveCountFor (row) {
  // A room nobody has come into yet has no meeting at the provider, and an ended one is not asked about
  if (!row.provider_meeting_id || row.ended_at) return 0
  if (!liveCountSource && !isLiveRoomProviderConfigured()) return 0
  const count = await providerCountFor(row)
  if (count === 0) return 0
  // The provider counts someone looking in from a card as a person in the room. Hylo does not:
  // a room is live when someone is really in it, or looks would keep an empty room live for each other.
  const [{ looking }] = await bookshelf.knex('live_room_previews').where('room_id', row.id).where('expires_at', '>', new Date()).count('id as looking')
  return Math.max(0, count - Number(looking))
}

/**
 * Where a room is in its life:
 * - 'ended': a host ended it, or its post's end time has passed and nobody is still in it
 * - 'live': someone is in it now
 * - 'upcoming': its post's start time is still ahead
 * - 'open': none of those; anyone who can see the post can come in
 * A room whose post has no end time is a standing room: it goes between open and live for
 * as long as no host ends it.
 */
export function liveRoomStatus ({ endedAt, startTime, endTime, liveCount = 0, now = new Date() }) {
  if (endedAt) return 'ended'
  if (liveCount > 0) return 'live'
  if (endTime && new Date(endTime) <= now) return 'ended'
  if (startTime && new Date(startTime) > now) return 'upcoming'
  return 'open'
}

const roomOfPost = (postId, { transacting } = {}) => bookshelf.knex('live_rooms')
  .where({ post_id: postId, active: true })
  .modify(q => { if (transacting) q.transacting(transacting) })
  .first()

const statusOf = async (row, post) => {
  const liveCount = await liveCountFor(row)
  return { liveCount, status: liveRoomStatus({ endedAt: row.ended_at, startTime: post.get('start_time'), endTime: post.get('end_time'), liveCount }) }
}

// Guests and a room on a public post (see the rules at the top of this file)
export const GUEST_WINDOW_MINUTES = 15
export const GUEST_GRACE_SECONDS = 60

/**
 * Whether guests may be in a room now: { open, closesAt }. open while a member of the room's group
 * is in it, or, for a timed room, within its window. Otherwise closesAt is when the guests are put
 * out: a minute after the last member left, or after the window closed, whichever was later (or
 * after the session began, if neither is known). The same answer every time it is asked, so every
 * browser counts down to the same moment.
 */
export function guestPolicy ({ startTime, endTime, memberPresent, lastMemberLeftAt, sessionStartedAt, now = new Date() }) {
  const timed = !!(startTime && endTime)
  const windowMs = GUEST_WINDOW_MINUTES * 60 * 1000
  const opensAt = timed ? new Date(startTime).getTime() - windowMs : null
  const shutsAt = timed ? new Date(endTime).getTime() + windowMs : null
  const at = now.getTime()
  const inWindow = timed && at >= opensAt && at <= shutsAt
  if (memberPresent || inWindow) return { open: true, timed, closesAt: null }
  const since = Math.max(
    lastMemberLeftAt ? new Date(lastMemberLeftAt).getTime() : 0,
    timed && at > shutsAt ? shutsAt : 0
  ) || (sessionStartedAt ? new Date(sessionStartedAt).getTime() : at)
  return { open: false, timed, closesAt: new Date(since + GUEST_GRACE_SECONDS * 1000) }
}

// Who is in each room, from the provider, remembered for a few seconds like the live count
const PRESENCE_SECONDS = 10
const presences = new Map()
let presenceSource = null

/** For tests: what answers "who is in this meeting" in place of the provider, and forgets what was remembered. */
export function setPresenceSource (source) {
  presenceSource = source
  presences.clear()
}

/**
 * Who is in a room now, split into the room's group's members and guests:
 * { memberPresent, guests: [userId], lastMemberLeftAt, sessionStartedAt }.
 */
async function guestsIn (row, { fresh = false } = {}) {
  const empty = { memberPresent: false, guests: [], lastMemberLeftAt: null, sessionId: null, sessionStartedAt: null }
  if (!row.provider_meeting_id || row.ended_at) return empty
  if (!presenceSource && !isLiveRoomProviderConfigured()) return empty
  const known = presences.get(row.provider_meeting_id)
  let presence
  if (!fresh && known && known.until > Date.now()) {
    presence = known.presence
  } else {
    presence = await (presenceSource || getProviderPresence)({ meetingId: row.provider_meeting_id })
    presences.set(row.provider_meeting_id, { presence, until: Date.now() + PRESENCE_SECONDS * 1000 })
  }
  if (!presence) return empty
  const ids = [...new Set(presence.people.map(person => String(person.userId)))]
  const members = new Set(ids.length === 0
    ? []
    : (await bookshelf.knex('group_memberships').where({ group_id: row.group_id, active: true }).whereIn('user_id', ids).select('user_id')).map(m => String(m.user_id)))
  const here = presence.people.filter(person => !person.leftAt)
  const lastMemberLeftAt = presence.people
    .filter(person => person.leftAt && members.has(String(person.userId)))
    .map(person => person.leftAt)
    .sort()
    .pop() || null
  return {
    memberPresent: here.some(person => members.has(String(person.userId))),
    guests: [...new Set(here.filter(person => !members.has(String(person.userId))).map(person => String(person.userId)))],
    lastMemberLeftAt,
    sessionId: presence.sessionId || null,
    sessionStartedAt: presence.startedAt
  }
}

/**
 * The guest rule for one room (on a public post): { guarded, memberPresent, guests, closesAt, closed }.
 * Once a room's minute of warning is up, its guests are put out of the provider's meeting, here.
 * Nothing changes for a room on a post only members can see (guarded: false).
 */
async function enforceGuestRule (row, post, deps = {}) {
  if (!post.get('is_public')) return { guarded: false }
  const now = (deps.now || (() => new Date()))()
  const presence = await guestsIn(row)
  if (presence.guests.length === 0) return { guarded: true, memberPresent: presence.memberPresent, guests: 0, closesAt: null, closed: false }
  const policy = guestPolicy({ startTime: post.get('start_time'), endTime: post.get('end_time'), ...presence, now })
  if (policy.open) return { guarded: true, memberPresent: presence.memberPresent, guests: presence.guests.length, closesAt: null, closed: false }
  if (now < policy.closesAt) return { guarded: true, memberPresent: false, guests: presence.guests.length, closesAt: policy.closesAt.toISOString(), closed: false }
  // Asked again before putting anyone out, in case a member has just come in
  const latest = await guestsIn(row, { fresh: true })
  if (latest.memberPresent || latest.guests.length === 0) return { guarded: true, memberPresent: latest.memberPresent, guests: latest.guests.length, closesAt: null, closed: false }
  try {
    await (deps.kick || kickProviderParticipants)({ meetingId: row.provider_meeting_id, userIds: latest.guests })
  } catch (err) {
    sails.log.error(`Could not put guests out of room ${row.id}: ${err.message}`)
    return { guarded: true, memberPresent: false, guests: latest.guests.length, closesAt: policy.closesAt.toISOString(), closed: false }
  }
  presences.delete(row.provider_meeting_id)
  liveCounts.delete(row.provider_meeting_id)
  return { guarded: true, memberPresent: false, guests: 0, closesAt: policy.closesAt.toISOString(), closed: true }
}

// Knocking: where a room says so (settings.knock), someone from outside the group knocks, and a
// member of the group in the room lets them in or not. Kept in Redis, not at the provider: nobody is
// given a token before they are let in. Who is waiting is kept for the room; who was let in or turned
// away, for the provider's session (one stretch of the room being in use), so a room that empties
// and fills again asks again.
const KNOCK_FRESH_SECONDS = 30
const KNOCK_ANSWER_HOURS = 12
const knocksKey = roomId => `liveroom:${roomId}:knocks`
const answerKey = (roomId, sessionId, answer) => `liveroom:${roomId}:session:${sessionId}:${answer}`

async function knockAnswerFor (roomId, sessionId, userId) {
  if (!sessionId) return null
  const redis = RedisClient.create()
  if (await redis.sismember(answerKey(roomId, sessionId, 'admitted'), String(userId))) return 'admitted'
  if (await redis.sismember(answerKey(roomId, sessionId, 'denied'), String(userId))) return 'denied'
  return null
}

async function knock (roomId, user) {
  const redis = RedisClient.create()
  await redis.hset(knocksKey(roomId), String(user.id), JSON.stringify({ name: user.name || '', avatarUrl: user.avatarUrl || null, at: Date.now() }))
  await redis.expire(knocksKey(roomId), 3600)
}

// Who is knocking now: those who asked in the last half minute (a waiting browser asks again every few seconds)
async function waitingKnocks (roomId) {
  const all = await RedisClient.create().hgetall(knocksKey(roomId))
  return Object.entries(all || {})
    .map(([userId, value]) => { try { return { userId, ...JSON.parse(value) } } catch (err) { return null } })
    .filter(knocker => knocker && Date.now() - knocker.at < KNOCK_FRESH_SECONDS * 1000)
    .sort((a, b) => a.at - b.at)
    .map(({ userId, name, avatarUrl }) => ({ userId, name, avatarUrl }))
}

/**
 * A member of the room's group, in a room on a public post that has guests knock, lets one in
 * (admit) or turns them away, for the room's current session. Returns { success }.
 */
export async function answerLiveRoomKnock ({ userId, roomId, guestId, admit }) {
  const { row, post, group } = await roomForViewer(userId, roomId)
  if (!post.get('is_public') || !roomSettingsFor(group, row.id).knock) throw new GraphQLError('Nobody knocks on this room')
  if (!(await GroupMembership.hasActiveMembership(userId, group))) throw new GraphQLError('Only members of this group can let people in')
  if (!/^[1-9][0-9]{0,18}$/.test(String(guestId))) throw new GraphQLError('Invalid person')
  const { sessionId } = await guestsIn(row, { fresh: true })
  if (!sessionId) throw new GraphQLError('Nobody is in this room')
  const redis = RedisClient.create()
  const key = answerKey(row.id, sessionId, admit ? 'admitted' : 'denied')
  await redis.sadd(key, String(guestId))
  await redis.expire(key, KNOCK_ANSWER_HOURS * 3600)
  await redis.hdel(knocksKey(row.id), String(guestId))
  return { success: true }
}

/**
 * For everyone in a room on a public post, every few seconds: whether guests may stay, and when
 * they will be put out if no member of the group comes back ({ guarded, memberPresent, closesAt,
 * closed }), and where guests knock, who is waiting to be let in (knocks, for members). Asking also puts the guests out once their time is up; the scheduler does the same
 * for rooms nobody is asking about (enforceLiveRoomGuestsSafely).
 */
export async function checkLiveRoomGuests ({ userId, roomId }, deps = {}) {
  const { row, post, group } = await roomForViewer(userId, roomId)
  const result = await enforceGuestRule(row, post, deps)
  if (!result.guarded || !roomSettingsFor(group, row.id).knock) return result
  // Where guests knock, the members in the room see who is waiting
  const member = await GroupMembership.hasActiveMembership(userId, group)
  return { ...result, knock: true, knocks: member ? await waitingKnocks(row.id) : [] }
}

/** The guest rule for every room on a public post that may have people in it, for the scheduler. Never throws. */
export async function enforceLiveRoomGuestsSafely (deps = {}) {
  if (!presenceSource && !isLiveRoomProviderConfigured()) return null
  try {
    const rows = await bookshelf.knex('live_rooms')
      .join('posts', 'posts.id', 'live_rooms.post_id')
      .where({ 'live_rooms.active': true, 'posts.active': true, 'posts.is_public': true })
      .whereNull('live_rooms.ended_at')
      .whereNotNull('live_rooms.provider_meeting_id')
      .select('live_rooms.*')
    let closed = 0
    for (const row of rows) {
      try {
        const result = await enforceGuestRule(row, await Post.find(row.post_id), deps)
        if (result.closed) closed++
      } catch (err) {
        sails.log.error(`Guest check failed for room ${row.id}: ${err.message}`)
      }
    }
    return { rooms: rows.length, closed }
  } catch (err) {
    sails.log.error(`Live room guest checks failed: ${err.message}`)
    return null
  }
}

/**
 * What a live room post says about its room, for anyone who can see the post:
 * { id, mode, speakers, status, liveCount, endedAt, stillUrl }, or null for any other post.
 * With deps.userId, a member of the room's group also gets { recordingId, transcriptId, groupSlug }.
 */
export async function liveRoomForPost (post, deps = {}) {
  if (!post || post.get('type') !== LIVE_ROOM_POST_TYPE) return null
  const row = await roomOfPost(post.id)
  if (!row) return null
  const { id, mode, speakers, endedAt } = presentRoom(row)
  const group = await Group.find(row.group_id)
  const settings = group ? roomSettingsFor(group, row.id) : LIVE_ROOM_DEFAULTS
  return {
    id,
    mode,
    speakers,
    endedAt,
    // What this room sets for itself over its group's settings (for its post's editor), and who may write in its chat
    settings: group ? liveRoomOverrides(group, row.id) : {},
    chat: settings.chat,
    canChat: deps.userId ? await canChatIn({ row, post, group, settings }, deps.userId) : false,
    stillUrl: await stillUrlFor(row, deps),
    ...(await recordsFor(row, deps.userId)),
    ...(await statusOf(row, post))
  }
}

// Whether someone may write in a room's chat, which is its post's comments: anyone, nobody, or its hosts
async function canChatIn ({ row, post, group, settings }, userId) {
  if (settings.chat === 'on') return true
  if (settings.chat === 'off' || !group) return false
  return hostsRoom(userId, { post, group })
}

/**
 * Refuses a comment on a live room post whose room has its chat off, or open only to its hosts.
 * A live room's chat is its post's comments, so this is checked where comments are made.
 * Does nothing for any other post.
 */
export async function assertCanChatInLiveRoom (userId, post) {
  if (!post || post.get('type') !== LIVE_ROOM_POST_TYPE) return
  const row = await roomOfPost(post.id)
  if (!row) return
  const group = await Group.find(row.group_id)
  if (!group) return
  const settings = roomSettingsFor(group, row.id)
  if (await canChatIn({ row, post, group, settings }, userId)) return
  throw new GraphQLError(settings.chat === 'off' ? 'Chat is off in this room' : 'Only the hosts of this room can write in its chat', { extensions: { code: 'LIVE_ROOM_CHAT_CLOSED', chat: settings.chat } })
}

// The room's latest recording and kept transcript, for a member of the room's group, who is who
// may open them: { recordingId, transcriptId, groupSlug }. Each only while the group's plan has
// recording or transcriptions. Nothing for anyone else.
async function recordsFor (row, userId) {
  if (!userId) return {}
  const recording = await bookshelf.knex('live_room_recordings').where({ room_id: row.id, status: 'ready' }).whereNotNull('storage_key').orderBy('id', 'desc').first('id')
  const transcript = await bookshelf.knex('live_room_transcripts').where({ room_id: row.id }).orderBy('started_at', 'desc').first('id')
  if (!recording && !transcript) return {}
  const group = await Group.find(row.group_id)
  if (!group || !(await GroupMembership.hasActiveMembership(userId, group))) return {}
  const features = await liveRoomFeatures(group)
  if (!(recording && features.recording) && !(transcript && features.transcriptions)) return {}
  return {
    recordingId: recording && features.recording ? String(recording.id) : null,
    transcriptId: transcript && features.transcriptions ? String(transcript.id) : null,
    groupSlug: group.get('slug')
  }
}

// A link to the room's picture that works for an hour, for someone who can see the post
async function stillUrlFor (row, deps = {}) {
  if (!row.still_key) return null
  try {
    return await (deps.signUrl || signedPrivateUrl)(row.still_key, { seconds: STILL_LINK_SECONDS })
  } catch (err) {
    // A post is still worth showing without its picture
    sails.log.error(`Link to the picture of room ${row.id} failed: ${err.message}`)
    return null
  }
}

/**
 * Keeps a picture of a video room, sent by a host's browser while the room is live:
 * `image` is a JPEG as a data URL. One picture is kept for a room, each new one in place
 * of the last, as a private file. Returns { saved }, false when one was kept moments ago.
 */
export async function saveLiveRoomStill ({ userId, roomId, image }, deps = {}) {
  const found = await roomForViewer(userId, roomId)
  const { row } = found
  if (!(await hostsRoom(userId, found))) throw new GraphQLError('Only the hosts of a room can keep its picture')
  if (row.mode !== 'video') throw new GraphQLError('Only a video room has a picture')
  if (row.ended_at) throw new GraphQLError('This room has ended')
  const match = typeof image === 'string' ? image.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/) : null
  if (!match) throw new GraphQLError('The picture has to be a JPEG')
  const bytes = Buffer.from(match[1], 'base64')
  // What says it is a JPEG has to be one
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new GraphQLError('The picture has to be a JPEG')
  if (bytes.length > MAX_STILL_BYTES) throw new GraphQLError('The picture is too large')
  if (row.still_at && Date.now() - new Date(row.still_at).getTime() < STILL_EVERY_SECONDS * 1000) return { saved: false }

  const key = `live-room-stills/${row.id}.jpg`
  try {
    await (deps.uploadFile || uploadPrivateStream)(key, bytes, { contentType: 'image/jpeg' })
  } catch (err) {
    sails.log.error(`Keeping the picture of room ${row.id} failed: ${err.message}`)
    throw new GraphQLError('The picture could not be kept')
  }
  await bookshelf.knex('live_rooms').where('id', row.id).update({ still_key: key, still_at: new Date(), updated_at: new Date() })
  return { saved: true }
}

/**
 * Deletes the kept picture of a room whose post was deleted (Post.deactivate queues this): it is a
 * photo of people, kept only for the post to show. Returns { deleted }. Leaves the room's record
 * pointing at nothing if the file was already gone.
 */
export async function forgetLiveRoomStill (postId, deps = {}) {
  const row = await bookshelf.knex('live_rooms').where('post_id', postId).whereNotNull('still_key').first()
  if (!row) return { deleted: false }
  try {
    await (deps.deleteFile || deleteFromS3)(row.still_key)
  } catch (err) {
    sails.log.error(`Deleting the picture of room ${row.id} failed: ${err.message}`)
    return { deleted: false }
  }
  await bookshelf.knex('live_rooms').where('id', row.id).update({ still_key: null, still_at: null, updated_at: new Date() })
  return { deleted: true }
}

// The room's options as they arrive with a post: liveRoomMode and liveRoomSpeakers.
// What is left out keeps the room's value, or the default for a new room.
function roomOptions (params, existing) {
  const mode = params.liveRoomMode ?? existing?.mode ?? 'video'
  const speakers = params.liveRoomSpeakers ?? existing?.speakers ?? 'open'
  if (!LIVE_ROOM_MODES.includes(mode)) throw new GraphQLError('A room is either video or audio')
  if (!['open', 'stage'].includes(speakers)) throw new GraphQLError('A room is either open for anyone to speak or has a stage')
  if (speakers === 'stage' && mode !== 'audio') throw new GraphQLError('Only an audio room can have a stage')
  return { mode, speakers }
}

// A space has no Hylo Pro, settings or allowance of its own: a room posted in a space is its parent group's
const roomGroupFor = async group =>
  (group.get('type') === 'space' && group.get('parent_id') && await Group.find(group.get('parent_id'))) || group

/**
 * Whether this person may make a live room post with these params. The first group the
 * post goes to is the room's group: it needs live rooms in its Hylo Pro plan and rooms turned on, its settings
 * say who may open one, and its allowance is what the room's minutes come out of.
 * Does nothing for any other post type.
 */
export async function assertCanCreateLiveRoomPost (userId, params) {
  if (params.type !== LIVE_ROOM_POST_TYPE) return
  const group = await roomGroupFor(await requireMember(userId, (params.group_ids || [])[0]))
  await requireLiveRoomFeature(group, 'liveAudioVideo')
  requireEnabled(group)
  if (liveRoomSettings(group).starters !== 'members' && !(await isSteward(userId, group))) {
    throw new GraphQLError('Only stewards of this group can open a room')
  }
  roomOptions(params)
}

/**
 * Makes the room for a new live room post, or brings a room up to date with its post after
 * an edit (its name, and the mode and speakers if they were sent). A post that becomes a
 * live room in an edit is checked the way a new one is. Does nothing for any other post.
 */
export async function saveLiveRoomForPost (post, params, { transacting, userId } = {}) {
  if (post.get('type') !== LIVE_ROOM_POST_TYPE) return null
  const existing = await roomOfPost(post.id, { transacting })
  const name = (post.get('name') || '').trim().slice(0, MAX_NAME_LENGTH) || 'Live room'
  const query = bookshelf.knex('live_rooms').modify(q => { if (transacting) q.transacting(transacting) })
  // The room's own settings, when they were sent (liveRoomSettings): checked before anything is saved
  const overrides = params.liveRoomSettings !== undefined ? cleanRoomOverrides(params.liveRoomSettings) : null
  if (existing) {
    if (overrides) {
      // Only whoever made the post, or a steward or moderator of the room's group, sets how its room works
      const group = await Group.find(existing.group_id)
      const changes = JSON.stringify(overrides) !== JSON.stringify(liveRoomOverrides(group, existing.id))
      if (changes && userId && String(post.get('user_id')) !== String(userId) && !(await isModerator(userId, group))) {
        throw new GraphQLError('Only the host of a room, or a steward or moderator of its group, can change its settings')
      }
      if (changes) await saveRoomOverrides(existing.group_id, existing.id, overrides, { transacting })
    }
    await query.where('id', existing.id).update({ name, ...roomOptions(params, existing), updated_at: new Date() })
    return existing.id
  }
  const groupIds = params.group_ids?.length
    ? params.group_ids
    : await bookshelf.knex('groups_posts').where('post_id', post.id).orderBy('id', 'asc').pluck('group_id').modify(q => { if (transacting) q.transacting(transacting) })
  if (userId) await assertCanCreateLiveRoomPost(userId, { ...params, type: LIVE_ROOM_POST_TYPE, group_ids: groupIds })
  const group = await roomGroupFor(await Group.find(groupIds[0]))
  const [row] = await query
    .insert({ group_id: group.id, post_id: post.id, name, ...roomOptions(params), created_by_id: post.get('user_id') })
    .returning('id')
  const roomId = row.id || row
  if (overrides && Object.keys(overrides).length) await saveRoomOverrides(group.id, roomId, overrides, { transacting })
  await addLiveRoomsViewOnce(groupIds[0], { transacting })
  return roomId
}

// "Live rooms" joins the menu of the place a first room is posted in, so people can find it. Once:
// a steward who takes it out of the menu does not get it back with the next room. Counted by where
// rooms were posted, not by the room's group: a space's rooms are its parent's, but a space's first
// room still puts the view in the space's menu, and the parent's first own room in the parent's.
async function addLiveRoomsViewOnce (postedInGroupId, { transacting } = {}) {
  const inTrx = q => { if (transacting) q.transacting(transacting) }
  const [{ count }] = await bookshelf.knex('live_rooms')
    .join('groups_posts', 'groups_posts.post_id', 'live_rooms.post_id')
    .where('groups_posts.group_id', postedInGroupId)
    .countDistinct('live_rooms.id as count')
    .modify(inTrx)
  if (Number(count) !== 1) return
  const type = GroupView.Type.LIVE_ROOMS
  const views = await bookshelf.knex('group_views').where({ group_id: postedInGroupId }).whereNotNull('order').pluck('type').modify(inTrx)
  // A menu with nothing in it is left alone: the first view in a menu is the group's home
  if (views.length === 0 || views.includes(type)) return
  await GroupView.appendToMenu({ group_id: postedInGroupId, type }, { transacting })
}

async function presentRooms (group, userId) {
  const features = await liveRoomFeatures(group)
  const hasRooms = features.liveAudioVideo
  const settings = liveRoomSettings(group)
  const canManage = await isSteward(userId, group)
  const rows = hasRooms && settings.enabled
    ? await bookshelf.knex('live_rooms')
      .join('posts', 'posts.id', 'live_rooms.post_id')
      .where({ 'live_rooms.group_id': group.id, 'live_rooms.active': true, 'posts.active': true, 'posts.type': LIVE_ROOM_POST_TYPE })
      .whereNull('live_rooms.ended_at')
      .whereNotNull('live_rooms.provider_meeting_id')
      .select('live_rooms.*')
    : []
  const counts = await Promise.all(rows.map(liveCountFor))
  return {
    // Which of live rooms' Pro features the group's plan has, so the settings can say what each needs
    features,
    configured: isLiveRoomProviderConfigured(),
    settings,
    canManage,
    canOpen: hasRooms && settings.enabled && (canManage || settings.starters === 'members'),
    modes: LIVE_ROOM_MODES,
    // How many people are in the group's rooms now
    liveCount: counts.reduce((sum, count) => sum + count, 0)
  }
}

/**
 * A group's rooms, for its members: { features, configured, settings, canManage, canOpen, modes, liveCount }.
 * The rooms themselves are posts and are listed like posts. Works without Hylo Pro, so the
 * settings can show what Pro would add.
 */
export async function groupLiveRooms ({ userId, groupId }) {
  const group = await requireMember(userId, groupId)
  return presentRooms(group, userId)
}

/**
 * Saves a group's room settings: { enabled, starters, captions, recording, keepTranscripts,
 * micOnJoin, cameraPrompt, screenShare }.
 * Stewards only; fields left out keep their value. Turning recording or keepTranscripts on
 * needs that feature in the group's Hylo Pro plan; turning anything off never does.
 * Returns the same shape as groupLiveRooms.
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
  if (input.micOnJoin !== undefined && !LIVE_ROOM_MIC_ON_JOIN.includes(input.micOnJoin)) throw new GraphQLError(`Invalid room settings: micOnJoin must be one of ${LIVE_ROOM_MIC_ON_JOIN.join(', ')}`)
  if (input.cameraPrompt !== undefined && typeof input.cameraPrompt !== 'boolean') throw new GraphQLError('Invalid room settings: cameraPrompt must be true or false')
  if (input.screenShare !== undefined && !LIVE_ROOM_SCREEN_SHARE.includes(input.screenShare)) throw new GraphQLError(`Invalid room settings: screenShare must be one of ${LIVE_ROOM_SCREEN_SHARE.join(', ')}`)
  if (input.chat !== undefined && !LIVE_ROOM_CHAT.includes(input.chat)) throw new GraphQLError(`Invalid room settings: chat must be one of ${LIVE_ROOM_CHAT.join(', ')}`)
  if (input.askToSpeak !== undefined && !isBoolean(input.askToSpeak)) throw new GraphQLError('Invalid room settings: askToSpeak must be true or false')
  if (input.knock !== undefined && !isBoolean(input.knock)) throw new GraphQLError('Invalid room settings: knock must be true or false')

  if (input.recording === true) await requireLiveRoomFeature(group, 'recording')
  if (input.keepTranscripts === true) await requireLiveRoomFeature(group, 'transcriptions')

  const before = liveRoomSettings(group)
  const next = { ...before }
  for (const key of ['enabled', 'starters', 'captions', 'recording', 'keepTranscripts', 'micOnJoin', 'cameraPrompt', 'screenShare', 'chat', 'askToSpeak', 'knock']) {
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

// The room, its post and its group, for someone who can see the post. Anything else is "not found",
// so nobody learns that a room exists from being refused.
async function roomForViewer (userId, roomId) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!/^[1-9][0-9]{0,18}$/.test(String(roomId))) throw new GraphQLError('Room not found')
  const row = await bookshelf.knex('live_rooms').where({ id: roomId, active: true }).whereNotNull('post_id').first()
  const post = row ? await Post.find(row.post_id) : null
  if (!post || !post.get('active') || post.get('type') !== LIVE_ROOM_POST_TYPE || !(await Post.isVisibleToUser(post.id, userId))) {
    throw new GraphQLError('Room not found')
  }
  const group = await Group.find(row.group_id)
  if (!group) throw new GraphQLError('Room not found')
  return { row, post, group }
}

/**
 * Of these rows, each about one room, those whose room's post this person can see (`postIdOf` picks
 * the post's id from a row). A room posted in a space is its parent group's, so the parent's members
 * are its group's members, but what was said and shown in it (its recordings and transcripts) is
 * only for those who can see the room itself. A row whose room has no post is kept.
 */
export async function onlyRoomsSeenBy (userId, rows, postIdOf = row => row.post_id) {
  const seen = new Map()
  const kept = []
  for (const row of rows) {
    const postId = postIdOf(row)
    if (postId && !seen.has(String(postId))) seen.set(String(postId), await Post.isVisibleToUser(postId, userId))
    if (!postId || seen.get(String(postId))) kept.push(row)
  }
  return kept
}

// A room's hosts are whoever made the post and the stewards and moderators of its group
const hostsRoom = async (userId, { post, group }) =>
  String(post.get('user_id')) === String(userId) || isModerator(userId, group)

/**
 * Ends a room for good: nobody new can come in, and it shows as past. For the room's hosts.
 * People still in it are sent out by the host's browser, which asked for this.
 */
export async function endLiveRoom ({ userId, roomId }) {
  const found = await roomForViewer(userId, roomId)
  if (!(await hostsRoom(userId, found))) throw new GraphQLError('Only the hosts of a room can end it')
  if (!found.row.ended_at) await bookshelf.knex('live_rooms').where('id', found.row.id).update({ ended_at: new Date(), updated_at: new Date() })
  return { success: true }
}

// A look is counted as going on for a little longer than it is allowed to last, to cover the
// time the provider takes to notice someone has gone
const PREVIEW_GRACE_SECONDS = 20

/**
 * A short, muted look into a live video room, for its card: { authToken, seconds }. The token
 * joins the provider's meeting as a viewer, who is not shown to the people in the room and
 * cannot be seen or heard. Only while someone is in the room, so a look never opens a room or
 * keeps one going; for anyone who can see the post; and its minutes count like anyone's.
 */
export async function previewLiveRoom ({ userId, roomId }, deps = {}) {
  const { row, post, group } = await roomForViewer(userId, roomId)
  await requireLiveRoomFeature(group, 'liveAudioVideo')
  requireEnabled(group)
  if (!(deps.isConfigured || isLiveRoomProviderConfigured)()) throw new GraphQLError('Live rooms are not set up on this server')
  if (row.mode !== 'video') throw new GraphQLError('Only a video room can be looked into')
  if ((await statusOf(row, post)).status !== 'live') throw new GraphQLError('Nobody is in this room')
  await requireAllowance(group.id, METER_FOR_MODE.video)

  // Not again straight away, so a card that is left open does not watch for hours
  const now = (deps.now || Date.now)()
  const last = await bookshelf.knex('live_room_previews').where({ room_id: row.id, user_id: userId }).first('started_at')
  if (last && now - new Date(last.started_at).getTime() < PREVIEW_AGAIN_SECONDS * 1000) {
    throw new GraphQLError('You have just looked into this room. Open the post to come in.', { extensions: { code: 'LIVE_ROOM_PREVIEW_USED' } })
  }
  let viewer
  try {
    viewer = await (deps.addViewer || addProviderViewer)({ meetingId: row.provider_meeting_id, userId })
  } catch (err) {
    sails.log.error(`previewLiveRoom failed for room ${row.id}: ${err.message}`)
    throw new GraphQLError(`The room could not be shown: ${err.message}`)
  }
  await bookshelf.knex.raw(
    `insert into live_room_previews (room_id, user_id, started_at, expires_at) values (?, ?, ?, ?)
     on conflict (room_id, user_id) do update set started_at = excluded.started_at, expires_at = excluded.expires_at`,
    [row.id, userId, new Date(now), new Date(now + (PREVIEW_SECONDS + PREVIEW_GRACE_SECONDS) * 1000)]
  )
  return { authToken: viewer.token, seconds: PREVIEW_SECONDS }
}

/** The caller's look into a room is over (their card stopped it), so it is no longer taken off the room's count. */
export async function endLiveRoomPreview ({ userId, roomId }) {
  if (!userId || !/^[1-9][0-9]{0,18}$/.test(String(roomId))) return { success: true }
  await bookshelf.knex('live_room_previews').where({ room_id: roomId, user_id: userId }).where('expires_at', '>', new Date()).update({ expires_at: new Date() })
  return { success: true }
}

/**
 * Lets the caller into a room. Returns { room, authToken, role, me, … }: the token is for
 * their browser to join the provider's meeting with, as a host if they made the post or are
 * a steward or moderator of the room's group. Anyone who can see the post may come in.
 */
export async function joinLiveRoom ({ userId, roomId }, deps = {}) {
  const found = await roomForViewer(userId, roomId)
  const { post, group } = found
  let { row } = found
  await requireLiveRoomFeature(group, 'liveAudioVideo')
  requireEnabled(group)
  if (!(deps.isConfigured || isLiveRoomProviderConfigured)()) throw new GraphQLError('Live rooms are not set up on this server')
  if ((await statusOf(row, post)).status === 'ended') throw new GraphQLError('This room has ended')
  // Nobody new comes in once the group's minutes are used up; people already in a room stay
  await requireAllowance(group.id, METER_FOR_MODE[row.mode] || METER_FOR_MODE.video)
  // The group's settings, with whatever this room sets for itself
  const settings = roomSettingsFor(group, row.id)
  const user = await bookshelf.knex('users').where('id', userId).first('name', 'avatar_url')
  // Someone from outside the group, in a room on a public post: only with a member there, or in a timed room's window
  const member = await GroupMembership.hasActiveMembership(userId, group)
  if (!member && post.get('is_public')) {
    const presence = await guestsIn(row, { fresh: true })
    const policy = guestPolicy({ startTime: post.get('start_time'), endTime: post.get('end_time'), ...presence })
    if (!policy.open) {
      throw new GraphQLError(policy.timed
        ? 'This room is open to guests from 15 minutes before it starts until 15 minutes after it ends, or while a member of its group is in it.'
        : 'This room is open to guests only while a member of its group is in it.', { extensions: { code: 'LIVE_ROOM_NEEDS_MEMBER', timed: policy.timed } })
    }
    // Where guests knock, no token until a member has let them in during this session
    if (settings.knock) {
      const answer = await knockAnswerFor(row.id, presence.sessionId, userId)
      if (answer === 'denied') throw new GraphQLError('You were not let into this room this time', { extensions: { code: 'LIVE_ROOM_KNOCK_DENIED' } })
      if (answer !== 'admitted') {
        await knock(row.id, { id: userId, name: user?.name, avatarUrl: /^https:\/\//.test(user?.avatar_url || '') ? user.avatar_url : null })
        throw new GraphQLError('Waiting for someone to let you in', { extensions: { code: 'LIVE_ROOM_KNOCKING' } })
      }
      await RedisClient.create().hdel(knocksKey(row.id), String(userId))
    }
  }

  if (!row.provider_meeting_id) {
    // The meeting at the provider is made when the first person comes in, so a room scheduled
    // for next month asks nothing of the provider until then
    let meetingId
    try {
      // The provider is given the room's name only, not the group's
      meetingId = await (deps.createMeeting || createProviderMeeting)({ title: row.name })
    } catch (err) {
      sails.log.error(`joinLiveRoom could not make a meeting for room ${row.id}: ${err.message}`)
      throw new GraphQLError(`The room could not be opened: ${err.message}`)
    }
    // Two people arriving at once: the first to save wins, and both use that meeting
    await bookshelf.knex('live_rooms').where('id', row.id).whereNull('provider_meeting_id').update({ provider_meeting_id: meetingId, updated_at: new Date() })
    row = await bookshelf.knex('live_rooms').where('id', row.id).first()
  }

  const mode = row.mode === 'audio' ? 'audio' : 'video'
  const stage = mode === 'audio' && row.speakers === 'stage'
  const steward = await isSteward(userId, group)
  // Hosts may mute people, stop anyone's screen share and end the room
  const hosts = await hostsRoom(userId, found)
  // On a stage, everyone who is not a host listens until a host lets them up
  const role = hosts ? 'host' : stage ? 'listener' : 'participant'
  // Where only hosts share their screens, anyone else asks a host first; where people ask before
  // speaking (video rooms), anyone else raises a hand and a host lets them speak
  const share = hosts || settings.screenShare === 'everyone'
  const askToSpeak = mode === 'video' && settings.askToSpeak
  const speak = hosts || !askToSpeak
  // Captions stop when the group's caption time is used up; the room itself carries on
  const captions = liveRoomSettings(group).captions && (await canUse(group.id, 'caption_seconds')).allowed
  const features = await liveRoomFeatures(group)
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
      stage,
      share,
      speak
    })
  } catch (err) {
    sails.log.error(`joinLiveRoom failed for room ${row.id}: ${err.message}`)
    throw new GraphQLError(`You could not be let into the room: ${err.message}`)
  }
  // Someone who was looking in from the card is in the room now, and counts
  await endLiveRoomPreview({ userId, roomId: row.id })
  return {
    room: presentRoom(row),
    authToken: participant.token,
    // When the token stops being good for joining: after that, a browser that loses its connection asks for a new one
    authTokenExpiresAt: participant.expiresAt || null,
    role,
    captions,
    // Whether what is said will be kept afterwards, so the room can say so to everyone in it
    transcriptKept: captions && features.transcriptions && liveRoomSettings(group).keepTranscripts,
    // Whether this person is offered the record button: recording is for stewards, in groups whose plan has it.
    // The server checks again when they press it
    canRecord: steward && features.recording && liveRoomSettings(group).recording,
    // A video room's picture is kept for its post: everyone coming in is told, and a host's browser takes it
    stillKept: mode === 'video',
    // A room on a public post can have guests from outside the group, so everyone's browser
    // checks on them (checkLiveRoomGuests) and shows the warning when they are about to be put out
    guarded: !!post.get('is_public'),
    member,
    takesStill: mode === 'video' && hosts,
    // How this person comes in, as the group's stewards chose: their microphone 'muted', 'unmuted',
    // or as they left it last time ('choice'); whether a video room asks them to turn their camera on;
    // and whether they may share their screen now, or have to ask a host first
    micOnJoin: settings.micOnJoin,
    cameraPrompt: mode === 'video' && settings.cameraPrompt,
    canShareScreen: mode === 'video' && share,
    screenShare: settings.screenShare,
    askToSpeak,
    canSpeak: speak,
    // Who may write in the room's chat (its post's comments): 'on', 'off' or 'hosts'
    chat: settings.chat,
    canChat: settings.chat === 'on' || (settings.chat === 'hosts' && hosts),
    me: { id: String(userId), name: user?.name || '' }
  }
}
