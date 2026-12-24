/* global bookshelf, Group, GroupMembership, Responsibility, sails */
import { GraphQLError } from 'graphql'
import { Readable } from 'stream'
import { getProviderRecording, isLiveRoomProviderConfigured, startProviderRecording, stopProviderRecording } from '../../../lib/liveRoomProvider'
import { recordUsage, requireAllowance } from '../../../lib/metering'
import { deleteFromS3, signedPrivateUrl, uploadPrivateStream } from '../../../lib/uploader/storage'
import { liveRoomFeatures, liveRoomSettings, onlyRoomsSeenBy, requireLiveRoomFeature } from './live_rooms'

/**
 * Recordings of live rooms (Hylo Pro).
 *
 * - Recording is the `recording` Hylo Pro feature: starting a recording and
 *   watching one need it in the group's plan. Stopping or deleting one never does.
 * - Only a steward starts or stops a recording, and only if the group has
 *   turned recording on. Everyone in the room is shown that it is being
 *   recorded (the room screen reads that from the provider, not from here).
 * - The provider makes the file and keeps it for a few days. Hylo copies it
 *   into its own storage as a private file. It is never public: a member asks
 *   for a link, the API checks they are in the group, and the link works for
 *   an hour.
 * - Recording time and the stored file's size go into the group's usage.
 */

const PENDING = ['recording', 'processing']
const LINK_SECONDS = 3600
const COPY_TIMEOUT_MS = 30 * 60 * 1000

async function requireMember (userId, groupId) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  const group = groupId ? await Group.find(groupId) : null
  if (!group) throw new GraphQLError('Group not found')
  if (!(await GroupMembership.hasActiveMembership(userId, group))) throw new GraphQLError('Only members of this group can see its recordings')
  return group
}

const isSteward = (userId, group) => GroupMembership.hasResponsibility(userId, group, Responsibility.constants.RESP_ADMINISTRATION)

async function requireStewardOfRoom (userId, roomId) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  const room = /^[1-9][0-9]{0,18}$/.test(String(roomId)) ? await bookshelf.knex('live_rooms').where({ id: roomId, active: true }).first() : null
  if (!room) throw new GraphQLError('Room not found')
  const group = await Group.find(room.group_id)
  if (!group || !(await isSteward(userId, group))) throw new GraphQLError('Only stewards of this group can record a room')
  return { room, group }
}

const presentRecording = row => ({
  id: String(row.id),
  roomId: String(row.room_id),
  roomName: row.room_name || '',
  status: row.status,
  startedAt: new Date(row.started_at).toISOString(),
  stoppedAt: row.stopped_at ? new Date(row.stopped_at).toISOString() : null,
  durationSeconds: row.duration_seconds || null,
  fileSize: row.file_size === null || row.file_size === undefined ? null : Number(row.file_size),
  startedBy: row.started_by_name || ''
})

const recordingsQuery = () => bookshelf.knex('live_room_recordings')
  .join('live_rooms', 'live_rooms.id', 'live_room_recordings.room_id')
  .leftJoin('users', 'users.id', 'live_room_recordings.started_by_id')
  .select('live_room_recordings.*', 'live_rooms.name as room_name', 'live_rooms.post_id as room_post_id', 'users.name as started_by_name')

const storageKeyFor = row => `${process.env.UPLOADER_PATH_PREFIX || 'uploads'}/private/group/${row.group_id}/room-recordings/${row.id}_${Date.now()}.mp4`

const setStatus = (id, change) => bookshelf.knex('live_room_recordings').where('id', id).update({ ...change, updated_at: new Date() })

/**
 * Fetches a finished recording from the provider into Hylo's storage and
 * counts it in the group's usage. Only one copy runs for a recording: the row
 * is claimed first, and a copy that died is picked up again after a while.
 */
async function copyRecording (row, provider, deps = {}) {
  const claimed = await bookshelf.knex('live_room_recordings')
    .where('id', row.id)
    .where(q => q.whereIn('status', PENDING).orWhere(q2 => q2.where('status', 'copying').where('updated_at', '<', new Date(Date.now() - COPY_TIMEOUT_MS))))
    .update({ status: 'copying', updated_at: new Date() })
  if (claimed === 0) return

  try {
    const key = storageKeyFor(row)
    if (deps.copyFile) {
      await deps.copyFile({ url: provider.downloadUrl, key })
    } else {
      const response = await fetch(provider.downloadUrl)
      if (!response.ok || !response.body) throw new Error(`The recording could not be fetched (HTTP ${response.status})`)
      await uploadPrivateStream(key, Readable.fromWeb(response.body), { contentType: 'video/mp4' })
    }
    await setStatus(row.id, {
      status: 'ready',
      storage_key: key,
      mimetype: 'video/mp4',
      file_size: provider.fileSize,
      duration_seconds: provider.durationSeconds,
      stopped_at: provider.stoppedAt ? new Date(provider.stoppedAt) : row.stopped_at || new Date(),
      error: null
    })
    if (provider.durationSeconds) {
      await recordUsage({ groupId: row.group_id, meter: 'recording_seconds', quantity: provider.durationSeconds, feature: 'live_rooms', userId: row.started_by_id, reference: `rtk-rec:${row.provider_recording_id}`, detail: { roomId: String(row.room_id), recordingId: String(row.id) } })
    }
    if (provider.fileSize) {
      await recordUsage({ groupId: row.group_id, meter: 'storage_bytes', quantity: provider.fileSize, feature: 'live_rooms', userId: row.started_by_id, reference: `rtk-rec:${row.provider_recording_id}`, detail: { roomId: String(row.room_id), recordingId: String(row.id) } })
    }
  } catch (err) {
    sails.log.error(`Copying room recording ${row.id} failed: ${err.message}`)
    // Left as 'processing' so the next check tries again while the provider still has the file
    await setStatus(row.id, { status: 'processing', error: String(err.message).slice(0, 500) })
  }
}

/**
 * Asks the provider about recordings that are not finished and moves each
 * along: stopped ones are fetched into Hylo's storage, failed ones marked so.
 * `wait` makes it wait for the copies (the scheduler and tests); otherwise
 * they carry on after this returns.
 */
export async function refreshLiveRoomRecordings ({ groupId, wait = false } = {}, deps = {}) {
  if (!(deps.isConfigured || isLiveRoomProviderConfigured)()) return 0
  const pending = await bookshelf.knex('live_room_recordings')
    .whereIn('status', [...PENDING, 'copying'])
    .modify(q => { if (groupId) q.where('group_id', groupId) })
    .limit(50)
  const copies = []
  for (const row of pending) {
    try {
      const provider = await (deps.getRecording || getProviderRecording)({ recordingId: row.provider_recording_id })
      if (provider.status === 'ERRORED') {
        await setStatus(row.id, { status: 'failed', error: 'The recording failed at the provider' })
      } else if (provider.status === 'UPLOADED' && provider.downloadUrl) {
        copies.push(copyRecording(row, provider, deps))
      } else if (row.status === 'recording' && ['UPLOADING', 'UPLOADED'].includes(provider.status)) {
        // It stopped by itself: everyone left, or it reached its longest length
        await setStatus(row.id, { status: 'processing', stopped_at: provider.stoppedAt ? new Date(provider.stoppedAt) : new Date() })
      }
    } catch (err) {
      sails.log.error(`Checking room recording ${row.id} failed: ${err.message}`)
    }
  }
  if (wait) await Promise.all(copies)
  return pending.length
}

/** refreshLiveRoomRecordings for the scheduler: waits for the copies and never throws. */
export async function refreshLiveRoomRecordingsSafely () {
  try {
    return await refreshLiveRoomRecordings({ wait: true })
  } catch (err) {
    sails.log.error(`Room recordings check failed: ${err.message}`)
    return 0
  }
}

/**
 * Starts recording a room people are in. Stewards only, and only if the group
 * has recording turned on and has recording time and storage left.
 */
export async function startLiveRoomRecording ({ userId, roomId }, deps = {}) {
  const { room, group } = await requireStewardOfRoom(userId, roomId)
  await requireLiveRoomFeature(group, 'liveAudioVideo')
  await requireLiveRoomFeature(group, 'recording')
  const settings = liveRoomSettings(group)
  if (!settings.enabled) throw new GraphQLError('Live rooms are turned off for this group')
  if (!settings.recording) throw new GraphQLError('Recording is turned off for this group. A steward can turn it on in Group Settings.')
  if (!(deps.isConfigured || isLiveRoomProviderConfigured)()) throw new GraphQLError('Live rooms are not set up on this server')
  await requireAllowance(group.id, 'recording_seconds')
  await requireAllowance(group.id, 'storage_bytes')

  const already = await bookshelf.knex('live_room_recordings').where({ room_id: room.id, status: 'recording' }).first('id')
  if (already) throw new GraphQLError('This room is already being recorded')

  let provider
  try {
    provider = await (deps.startRecording || startProviderRecording)({ meetingId: room.provider_meeting_id })
  } catch (err) {
    sails.log.error(`startLiveRoomRecording failed for room ${room.id}: ${err.message}`)
    throw new GraphQLError(`The recording could not be started: ${err.message}`)
  }
  const [row] = await bookshelf.knex('live_room_recordings')
    .insert({ room_id: room.id, group_id: group.id, provider_recording_id: provider.id, status: 'recording', started_by_id: userId })
    .returning('id')
  return presentRecording(await recordingsQuery().where('live_room_recordings.id', row.id || row).first())
}

/** Stops the recording of a room. Stewards only. The file is ready a little later. */
export async function stopLiveRoomRecording ({ userId, roomId }, deps = {}) {
  const { room } = await requireStewardOfRoom(userId, roomId)
  const row = await bookshelf.knex('live_room_recordings').where({ room_id: room.id, status: 'recording' }).orderBy('id', 'desc').first()
  if (!row) throw new GraphQLError('This room is not being recorded')
  try {
    await (deps.stopRecording || stopProviderRecording)({ recordingId: row.provider_recording_id })
  } catch (err) {
    sails.log.error(`stopLiveRoomRecording failed for room ${room.id}: ${err.message}`)
    throw new GraphQLError(`The recording could not be stopped: ${err.message}`)
  }
  await setStatus(row.id, { status: 'processing', stopped_at: new Date() })
  return presentRecording(await recordingsQuery().where('live_room_recordings.id', row.id).first())
}

/**
 * A group's recordings, newest first, for its members: { canRecord, canManage, recordings }.
 * None while the group's plan doesn't have recording. Looking at the list also moves along
 * any recording that is not finished.
 */
export async function groupLiveRoomRecordings ({ userId, groupId }, deps = {}) {
  const group = await requireMember(userId, groupId)
  const { recording: hasRecording } = await liveRoomFeatures(group)
  if (hasRecording) await refreshLiveRoomRecordings({ groupId: group.id, wait: !!deps.wait }, deps)
  const rows = hasRecording
    ? await recordingsQuery().where('live_room_recordings.group_id', group.id).whereNot('live_room_recordings.status', 'failed').orderBy('live_room_recordings.id', 'desc').limit(100)
    : []
  // A room in a space is the parent group's, but its recordings are only for those who can see it
  const seen = await onlyRoomsSeenBy(userId, rows, row => row.room_post_id)
  const steward = await isSteward(userId, group)
  return {
    canRecord: hasRecording && liveRoomSettings(group).recording && steward,
    // Stewards may delete a recording
    canManage: steward,
    recordings: seen.map(presentRecording)
  }
}

/**
 * Deletes a finished recording for good: the file, and its place in the list.
 * Stewards only. The storage it took is given back to the group; the
 * recording time it used is not, since that was spent making it.
 */
export async function deleteLiveRoomRecording ({ userId, recordingId }, deps = {}) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  const row = /^[1-9][0-9]{0,18}$/.test(String(recordingId)) ? await bookshelf.knex('live_room_recordings').where('id', recordingId).first() : null
  if (!row) throw new GraphQLError('Recording not found')
  const group = await Group.find(row.group_id)
  if (!group || !(await isSteward(userId, group))) throw new GraphQLError('Only stewards of this group can delete a recording')
  if (row.status !== 'ready') throw new GraphQLError('This recording is not finished yet')

  if (row.storage_key) {
    try {
      await (deps.deleteFile || deleteFromS3)(row.storage_key)
    } catch (err) {
      sails.log.error(`Deleting the file of room recording ${row.id} failed: ${err.message}`)
      throw new GraphQLError('The recording could not be deleted. Please try again.')
    }
  }
  await bookshelf.knex('live_room_recordings').where('id', row.id).del()
  if (row.file_size) {
    await recordUsage({ groupId: row.group_id, meter: 'storage_bytes', quantity: -Number(row.file_size), feature: 'live_rooms', userId, reference: `rtk-rec-deleted:${row.provider_recording_id}`, detail: { roomId: String(row.room_id), recordingId: String(row.id) } })
  }
  return { success: true }
}

/**
 * A link to one recording, for a member of its group whose plan has recording. It works for an hour.
 * Returns { url, expiresInSeconds }.
 */
export async function liveRoomRecordingUrl ({ userId, recordingId }, deps = {}) {
  const row = /^[1-9][0-9]{0,18}$/.test(String(recordingId)) ? await recordingsQuery().where('live_room_recordings.id', recordingId).first() : null
  if (!row) throw new GraphQLError('Recording not found')
  const group = await requireMember(userId, row.group_id)
  if ((await onlyRoomsSeenBy(userId, [row], found => found.room_post_id)).length === 0) throw new GraphQLError('Recording not found')
  await requireLiveRoomFeature(group, 'recording')
  if (row.status !== 'ready' || !row.storage_key) throw new GraphQLError('This recording is not ready yet')
  const filename = `${row.room_name || 'room'}-${new Date(row.started_at).toISOString().slice(0, 10)}.mp4`
  const url = await (deps.signUrl || signedPrivateUrl)(row.storage_key, { seconds: LINK_SECONDS, filename })
  return { url, expiresInSeconds: LINK_SECONDS }
}
