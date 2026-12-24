/* global bookshelf, Group, GroupMembership, Responsibility, sails */
import { GraphQLError } from 'graphql'
import { getProviderTranscript, isLiveRoomProviderConfigured, listProviderSessions } from '../../../lib/liveRoomProvider'
import { liveRoomFeatures, liveRoomSettings, onlyRoomsSeenBy, requireLiveRoomFeature } from './live_rooms'

/**
 * Saved transcripts of live rooms (Hylo Pro).
 *
 * - Saved transcripts are the `transcriptions` Hylo Pro feature: they are kept,
 *   listed and read only while the group's plan has it. A steward can still
 *   delete one without it.
 * - Kept only for a group whose stewards turned "Keep transcripts" on, and
 *   only for a room session that began after they did. The room says so to
 *   everyone in it. Turning it off stops keeping new ones; it does not remove
 *   the ones already kept, which a steward deletes one by one.
 * - For members of the group only: every call checks the caller is one now.
 * - What is kept is what the provider's captions heard, with its mistakes.
 */

const LOOK_BACK_HOURS = 72
const MAX_SNIPPET = 160

async function requireMember (userId, groupId) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  const group = groupId ? await Group.find(groupId) : null
  if (!group) throw new GraphQLError('Group not found')
  if (!(await GroupMembership.hasActiveMembership(userId, group))) throw new GraphQLError('Only members of this group can read its transcripts')
  return group
}

const isSteward = (userId, group) => GroupMembership.hasResponsibility(userId, group, Responsibility.constants.RESP_ADMINISTRATION)

const transcriptsQuery = () => bookshelf.knex('live_room_transcripts')
  .join('live_rooms', 'live_rooms.id', 'live_room_transcripts.room_id')

const summaryColumns = [
  'live_room_transcripts.id', 'live_room_transcripts.room_id', 'live_room_transcripts.started_at',
  'live_room_transcripts.ended_at', 'live_room_transcripts.line_count', 'live_rooms.name as room_name', 'live_rooms.post_id as room_post_id'
]

const presentSummary = row => ({
  id: String(row.id),
  roomId: String(row.room_id),
  roomName: row.room_name || '',
  startedAt: new Date(row.started_at).toISOString(),
  endedAt: row.ended_at ? new Date(row.ended_at).toISOString() : null,
  lineCount: row.line_count
})

/**
 * Keeps the transcripts of finished room sessions for groups that keep them.
 * Safe to run at any time: a session is kept once. Returns how many were kept.
 * With groupId it looks only at that group's rooms.
 */
export async function syncLiveRoomTranscripts ({ groupId, since = new Date(Date.now() - LOOK_BACK_HOURS * 3600 * 1000) } = {}, deps = {}) {
  if (!(deps.isConfigured || isLiveRoomProviderConfigured)()) return 0
  const sessions = (await (deps.listSessions || listProviderSessions)({ since }))
    .filter(session => session.status === 'ENDED' && session.captionSeconds > 0)
  if (sessions.length === 0) return 0

  const rooms = await bookshelf.knex('live_rooms')
    .whereIn('provider_meeting_id', [...new Set(sessions.map(session => session.meetingId))])
    .modify(q => { if (groupId) q.where('group_id', groupId) })
    .select('id', 'group_id', 'provider_meeting_id')
  if (rooms.length === 0) return 0
  const roomFor = Object.fromEntries(rooms.map(room => [room.provider_meeting_id, room]))
  const already = new Set(await bookshelf.knex('live_room_transcripts').whereIn('provider_session_id', sessions.map(session => session.id)).pluck('provider_session_id'))
  const groups = {}
  const keeps = {}

  let kept = 0
  for (const session of sessions) {
    const room = roomFor[session.meetingId]
    if (!room || already.has(session.id)) continue
    groups[room.group_id] = groups[room.group_id] || await Group.find(room.group_id)
    const group = groups[room.group_id]
    const settings = group ? liveRoomSettings(group) : null
    // Only sessions that began after the stewards chose to keep transcripts, and so after the room said so
    if (!settings?.keepTranscripts || !settings.keepTranscriptsSince || new Date(session.startedAt) < new Date(settings.keepTranscriptsSince)) continue
    // Only while the group's plan has transcriptions (asked once per group)
    if (keeps[room.group_id] === undefined) keeps[room.group_id] = await group.hasProFeature('transcriptions')
    if (!keeps[room.group_id]) continue

    try {
      const lines = await (deps.getTranscript || getProviderTranscript)({ sessionId: session.id })
      if (lines.length === 0) continue
      await bookshelf.knex.raw(
        `insert into live_room_transcripts (room_id, group_id, provider_session_id, started_at, ended_at, lines, line_count, text)
         values (?, ?, ?, ?, ?, ?::jsonb, ?, ?)
         on conflict (provider_session_id) do nothing`,
        [room.id, room.group_id, session.id, new Date(session.startedAt), session.endedAt ? new Date(session.endedAt) : null, JSON.stringify(lines), lines.length, lines.map(line => line.text).join('\n').toLowerCase()]
      )
      kept++
    } catch (err) {
      sails.log.error(`Keeping the transcript of session ${session.id} failed: ${err.message}`)
    }
  }
  return kept
}

/** syncLiveRoomTranscripts for the scheduler: never throws. */
export async function syncLiveRoomTranscriptsSafely () {
  try {
    return await syncLiveRoomTranscripts()
  } catch (err) {
    sails.log.error(`Room transcripts sync failed: ${err.message}`)
    return 0
  }
}

// The words around the first place a search matches, for the list
function snippetFor (lines, search) {
  const needle = search.toLowerCase()
  const line = (lines || []).find(item => item.text.toLowerCase().includes(needle))
  if (!line) return null
  const at = line.text.toLowerCase().indexOf(needle)
  const start = Math.max(0, at - 60)
  return { name: line.name, text: `${start > 0 ? '…' : ''}${line.text.slice(start, start + MAX_SNIPPET)}${line.text.length > start + MAX_SNIPPET ? '…' : ''}` }
}

/**
 * A group's saved transcripts, newest first, for its members:
 * { canManage, kept, transcripts: [{ id, roomId, roomName, startedAt, endedAt, lineCount, snippet }] }.
 * None while the group's plan doesn't have transcriptions.
 * With `search`, only those where the words were said, each with the first place they were.
 * Looking at the list also keeps any that are waiting to be kept.
 */
export async function groupLiveRoomTranscripts ({ userId, groupId, search }, deps = {}) {
  const group = await requireMember(userId, groupId)
  const { transcriptions: hasTranscripts } = await liveRoomFeatures(group)
  const settings = liveRoomSettings(group)
  if (hasTranscripts && settings.keepTranscripts) {
    try {
      await syncLiveRoomTranscripts({ groupId: group.id }, deps)
    } catch (err) {
      sails.log.error(`Room transcripts sync failed for group ${group.id}: ${err.message}`)
    }
  }
  const words = typeof search === 'string' ? search.trim().slice(0, 100) : ''
  const rows = hasTranscripts
    ? await transcriptsQuery()
      .where('live_room_transcripts.group_id', group.id)
      .modify(q => {
        // Matched as plain text: the characters that mean "anything" in a pattern are escaped
        if (words) q.whereRaw("live_room_transcripts.text like ? escape '\\'", [`%${words.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`])
      })
      .orderBy('live_room_transcripts.started_at', 'desc')
      .limit(100)
      .select([...summaryColumns, ...(words ? ['live_room_transcripts.lines'] : [])])
    : []
  return {
    canManage: await isSteward(userId, group),
    kept: hasTranscripts && settings.keepTranscripts,
    // A room in a space is the parent group's, but what was said in it is only for those who can see it
    transcripts: (await onlyRoomsSeenBy(userId, rows, row => row.room_post_id)).map(row => ({ ...presentSummary(row), snippet: words ? snippetFor(row.lines, words) : null }))
  }
}

/** One saved transcript with everything that was said, for a member of its group whose plan has transcriptions. */
export async function liveRoomTranscript ({ userId, transcriptId }) {
  const row = /^[1-9][0-9]{0,18}$/.test(String(transcriptId))
    ? await transcriptsQuery().where('live_room_transcripts.id', transcriptId).select([...summaryColumns, 'live_room_transcripts.group_id', 'live_room_transcripts.lines']).first()
    : null
  if (!row) throw new GraphQLError('Transcript not found')
  const group = await requireMember(userId, row.group_id)
  if ((await onlyRoomsSeenBy(userId, [row], found => found.room_post_id)).length === 0) throw new GraphQLError('Transcript not found')
  await requireLiveRoomFeature(group, 'transcriptions')
  return { ...presentSummary(row), canManage: await isSteward(userId, group), lines: Array.isArray(row.lines) ? row.lines : [] }
}

/** Deletes a saved transcript for good. Stewards only. */
export async function deleteLiveRoomTranscript ({ userId, transcriptId }) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  const row = /^[1-9][0-9]{0,18}$/.test(String(transcriptId)) ? await bookshelf.knex('live_room_transcripts').where('id', transcriptId).first('id', 'group_id') : null
  if (!row) throw new GraphQLError('Transcript not found')
  const group = await Group.find(row.group_id)
  if (!group || !(await isSteward(userId, group))) throw new GraphQLError('Only stewards of this group can delete a transcript')
  await bookshelf.knex('live_room_transcripts').where('id', row.id).del()
  return { success: true }
}
