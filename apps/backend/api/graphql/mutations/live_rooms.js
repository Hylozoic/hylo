/* global bookshelf, Group, GroupMembership, Responsibility, sails */
import { GraphQLError } from 'graphql'
import { addProviderParticipant, createProviderMeeting, isLiveRoomProviderConfigured } from '../../../lib/liveRoomProvider'
import { requireAllowance } from '../../../lib/metering'

/**
 * Live rooms (Hylo Pro): audio and video rooms in a group. See
 * lib/liveRoomProvider.js for the media provider behind them.
 *
 * The rules that hold here, in code:
 * - Members only. Every call checks the caller is an active member of the
 *   room's group now, so someone who has left cannot list or join its rooms.
 * - Hylo Pro, per group, to open a room or to join one.
 * - Stewards open and close rooms. (Letting any member open one is a group
 *   setting still to come.)
 * - A join token is asked for on each join, for the person joining, with the
 *   host role only if they are a steward. The browser never sees the
 *   provider's API token.
 */

export const HYLO_PRO_REQUIRED_FOR_ROOMS = 'Live rooms are part of Hylo Pro. This group needs Hylo Pro to use them.'
export const LIVE_ROOM_MODES = ['video', 'audio']
const MAX_ROOMS_PER_GROUP = 20
const MAX_NAME_LENGTH = 80
const MAX_TOPIC_LENGTH = 200

const METER_FOR_MODE = { video: 'room_video_minutes', audio: 'room_audio_minutes' }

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

const presentRoom = row => ({
  id: String(row.id),
  groupId: String(row.group_id),
  name: row.name,
  mode: row.mode,
  topic: row.topic || '',
  createdAt: new Date(row.created_at).toISOString()
})

const roomsOf = groupId => bookshelf.knex('live_rooms').where({ group_id: groupId, active: true }).orderBy('id', 'asc')

/**
 * A group's rooms, for its members: { hasPro, configured, canManage, rooms }.
 * Works without Hylo Pro, so the menu can show what Pro would add; it lists no rooms then.
 */
export async function groupLiveRooms ({ userId, groupId }) {
  const group = await requireMember(userId, groupId)
  const hasPro = await group.hasPro()
  return {
    hasPro,
    configured: isLiveRoomProviderConfigured(),
    canManage: await isSteward(userId, group),
    modes: LIVE_ROOM_MODES,
    rooms: hasPro ? (await roomsOf(group.id)).map(presentRoom) : []
  }
}

/** Opens a room in a group. Stewards only, and the group needs Hylo Pro. Returns the room. */
export async function createLiveRoom ({ userId, groupId, name, mode = 'video', topic = '' }, deps = {}) {
  const group = await requireMember(userId, groupId)
  if (!(await isSteward(userId, group))) throw new GraphQLError('Only stewards of this group can open a room')
  await requirePro(group)
  if (!(deps.isConfigured || isLiveRoomProviderConfigured)()) throw new GraphQLError('Live rooms are not set up on this server')

  const cleanName = typeof name === 'string' ? name.trim() : ''
  const cleanTopic = typeof topic === 'string' ? topic.trim() : ''
  if (!cleanName) throw new GraphQLError('Give the room a name')
  if (cleanName.length > MAX_NAME_LENGTH) throw new GraphQLError(`A room name can be up to ${MAX_NAME_LENGTH} characters`)
  if (cleanTopic.length > MAX_TOPIC_LENGTH) throw new GraphQLError(`A room topic can be up to ${MAX_TOPIC_LENGTH} characters`)
  if (!LIVE_ROOM_MODES.includes(mode)) throw new GraphQLError('A room is either video or audio')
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
    .insert({ group_id: group.id, name: cleanName, mode, topic: cleanTopic, provider_meeting_id: meetingId, created_by_id: userId })
    .returning('*')
  return presentRoom(row)
}

/** Closes a room: it leaves the menu and can no longer be joined. Stewards only. */
export async function closeLiveRoom ({ userId, roomId }) {
  const row = roomId ? await bookshelf.knex('live_rooms').where({ id: roomId, active: true }).first() : null
  if (!row) throw new GraphQLError('Room not found')
  const group = await requireMember(userId, row.group_id)
  if (!(await isSteward(userId, group))) throw new GraphQLError('Only stewards of this group can close a room')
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
  if (!(deps.isConfigured || isLiveRoomProviderConfigured)()) throw new GraphQLError('Live rooms are not set up on this server')
  if (!row.provider_meeting_id) throw new GraphQLError('This room is not ready yet')
  // Nobody new comes in once the group's minutes are used up; people already in a room stay
  await requireAllowance(group.id, METER_FOR_MODE[row.mode] || METER_FOR_MODE.video)

  const user = await bookshelf.knex('users').where('id', userId).first('name', 'avatar_url')
  const role = (await isSteward(userId, group)) ? 'host' : 'participant'
  let participant
  try {
    participant = await (deps.addParticipant || addProviderParticipant)({
      meetingId: row.provider_meeting_id,
      userId,
      name: user?.name || '',
      picture: /^https:\/\//.test(user?.avatar_url || '') ? user.avatar_url : null,
      role
    })
  } catch (err) {
    sails.log.error(`joinLiveRoom failed for room ${row.id}: ${err.message}`)
    throw new GraphQLError(`You could not be let into the room: ${err.message}`)
  }
  return { room: presentRoom(row), authToken: participant.token, role, me: { id: String(userId), name: user?.name || '' } }
}
