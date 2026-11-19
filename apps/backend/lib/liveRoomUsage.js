/* global bookshelf, sails */
import { isLiveRoomProviderConfigured, listProviderSessionParticipants, listProviderSessions } from './liveRoomProvider'
import { recordUsage } from './metering'

/**
 * Brings each group's room time into the usage ledger (lib/metering.js).
 *
 * The provider is the record of who was in a room and for how long, so this
 * asks it, on a schedule (cron.js, every ten minutes), and records what is
 * new. Nothing is taken from the browser: a person cannot under-report their
 * own time, and a closed tab is still counted to the moment it dropped.
 *
 * Safe to run as often as you like, and again over the same period:
 * - only time that has finished is counted (the person has left), and
 * - what is recorded for a person in a session is the difference between the
 *   provider's total for them and what Hylo has already recorded, so coming
 *   back into the same session later adds only the new time.
 */

const LOOK_BACK_HOURS = 72
const FEATURE = 'live_rooms'

// Kept in seconds so many short visits are not rounded away
const meterFor = participant => participant.audioOnly ? 'room_audio_seconds' : 'room_video_seconds'

const alreadyRecorded = async prefix => {
  const [row] = await bookshelf.knex('usage_events').where('reference', 'like', `${prefix}:%`).sum({ total: 'quantity' })
  return Number(row?.total || 0)
}

/**
 * Records room time since `since`. Returns { sessions, recorded, seconds,
 * captionSeconds }: how many of the provider's sessions belonged to a Hylo
 * room, how many people's time was added and how much, and how much caption time.
 */
export async function syncLiveRoomUsage ({ since = new Date(Date.now() - LOOK_BACK_HOURS * 3600 * 1000) } = {}, deps = {}) {
  const sessions = await (deps.listSessions || listProviderSessions)({ since })
  if (sessions.length === 0) return { sessions: 0, recorded: 0, seconds: 0, captionSeconds: 0 }

  // Closed rooms included: time spent in a room still counts after it is closed
  const rooms = await bookshelf.knex('live_rooms')
    .whereIn('provider_meeting_id', [...new Set(sessions.map(session => session.meetingId))])
    .select('id', 'group_id', 'provider_meeting_id', 'mode')
  const roomFor = Object.fromEntries(rooms.map(room => [room.provider_meeting_id, room]))

  const result = { sessions: 0, recorded: 0, seconds: 0, captionSeconds: 0 }
  for (const session of sessions) {
    const room = roomFor[session.meetingId]
    // A meeting Hylo did not make a room for (another app on the same account) is not ours to count
    if (!room) continue
    result.sessions++

    // Captions are counted for the session as a whole, as the provider reports them
    const captionPrefix = `rtk-cc:${session.id}`
    const newCaptionSeconds = (session.captionSeconds || 0) - await alreadyRecorded(captionPrefix)
    if (newCaptionSeconds > 0) {
      await recordUsage({
        groupId: room.group_id,
        meter: 'caption_seconds',
        quantity: newCaptionSeconds,
        feature: FEATURE,
        reference: `${captionPrefix}:${session.captionSeconds}`,
        detail: { roomId: String(room.id), sessionId: session.id }
      })
      result.captionSeconds += newCaptionSeconds
    }

    const participants = await (deps.listParticipants || listProviderSessionParticipants)({ sessionId: session.id })
    for (const participant of participants) {
      if (!participant.leftAt || participant.seconds <= 0) continue
      const prefix = `rtk:${session.id}:${participant.id}`
      const meter = meterFor(participant)
      const added = participant.seconds - await alreadyRecorded(prefix)
      if (added <= 0) continue
      const recorded = await recordUsage({
        groupId: room.group_id,
        meter,
        quantity: added,
        feature: FEATURE,
        userId: participant.userId,
        // The provider's running total for this person, so the same total is never recorded twice
        reference: `${prefix}:${participant.seconds}`,
        detail: { roomId: String(room.id), roomMode: room.mode, sessionId: session.id, joinedAt: participant.joinedAt, leftAt: participant.leftAt },
        at: new Date(participant.leftAt)
      })
      if (recorded.recorded) {
        result.recorded++
        result.seconds += added
      }
    }
  }
  return result
}

/** syncLiveRoomUsage for the scheduler: does nothing when rooms are not set up, and never throws. */
export async function syncLiveRoomUsageSafely () {
  if (!isLiveRoomProviderConfigured()) return null
  try {
    const result = await syncLiveRoomUsage()
    sails.log.debug(`Live room usage: ${result.recorded} people, ${result.seconds} seconds, across ${result.sessions} sessions`)
    return result
  } catch (err) {
    sails.log.error(`Live room usage sync failed: ${err.message}`)
    return null
  }
}
