/**
 * Live rooms (Hylo Pro): audio and video rooms in a group. The server refuses
 * every request from someone who is not an active member of the group.
 */
export const FETCH_GROUP_LIVE_ROOMS = 'FETCH_GROUP_LIVE_ROOMS'
export const CREATE_LIVE_ROOM = 'CREATE_LIVE_ROOM'
export const CLOSE_LIVE_ROOM = 'CLOSE_LIVE_ROOM'
export const JOIN_LIVE_ROOM = 'JOIN_LIVE_ROOM'

/**
 * payload.data.groupLiveRooms: { hasPro, configured, settings: { enabled, starters }, canManage, canOpen, modes,
 *   rooms: [{ id, groupId, name, mode, topic, createdById }] }
 */
export function fetchGroupLiveRooms (groupId) {
  return {
    type: FETCH_GROUP_LIVE_ROOMS,
    graphql: {
      query: `query GroupLiveRooms ($groupId: ID!) {
        groupLiveRooms(groupId: $groupId)
      }`,
      variables: { groupId }
    },
    meta: { groupId }
  }
}

export const UPDATE_LIVE_ROOM_SETTINGS = 'UPDATE_LIVE_ROOM_SETTINGS'
export const START_LIVE_ROOM_RECORDING = 'START_LIVE_ROOM_RECORDING'
export const STOP_LIVE_ROOM_RECORDING = 'STOP_LIVE_ROOM_RECORDING'
export const FETCH_GROUP_LIVE_ROOM_RECORDINGS = 'FETCH_GROUP_LIVE_ROOM_RECORDINGS'
export const FETCH_LIVE_ROOM_RECORDING_URL = 'FETCH_LIVE_ROOM_RECORDING_URL'

/** Starts recording a room (stewards). payload.data.startLiveRoomRecording is the recording. */
export function startLiveRoomRecording (roomId) {
  return {
    type: START_LIVE_ROOM_RECORDING,
    graphql: {
      query: `mutation StartLiveRoomRecording ($roomId: ID!) {
        startLiveRoomRecording(roomId: $roomId)
      }`,
      variables: { roomId }
    },
    meta: { roomId }
  }
}

/** Stops recording a room (stewards). */
export function stopLiveRoomRecording (roomId) {
  return {
    type: STOP_LIVE_ROOM_RECORDING,
    graphql: {
      query: `mutation StopLiveRoomRecording ($roomId: ID!) {
        stopLiveRoomRecording(roomId: $roomId)
      }`,
      variables: { roomId }
    },
    meta: { roomId }
  }
}

/**
 * payload.data.groupLiveRoomRecordings: { canRecord,
 *   recordings: [{ id, roomId, roomName, status, startedAt, durationSeconds, fileSize, startedBy }] }
 */
export function fetchGroupLiveRoomRecordings (groupId) {
  return {
    type: FETCH_GROUP_LIVE_ROOM_RECORDINGS,
    graphql: {
      query: `query GroupLiveRoomRecordings ($groupId: ID!) {
        groupLiveRoomRecordings(groupId: $groupId)
      }`,
      variables: { groupId }
    },
    meta: { groupId }
  }
}

export const FETCH_GROUP_LIVE_ROOM_TRANSCRIPTS = 'FETCH_GROUP_LIVE_ROOM_TRANSCRIPTS'
export const FETCH_LIVE_ROOM_TRANSCRIPT = 'FETCH_LIVE_ROOM_TRANSCRIPT'
export const DELETE_LIVE_ROOM_TRANSCRIPT = 'DELETE_LIVE_ROOM_TRANSCRIPT'

/**
 * A group's saved transcripts; with `search`, only those where the words were said.
 * payload.data.groupLiveRoomTranscripts: { canManage, kept,
 *   transcripts: [{ id, roomId, roomName, startedAt, endedAt, lineCount, snippet: { name, text } }] }
 */
export function fetchGroupLiveRoomTranscripts (groupId, search) {
  return {
    type: FETCH_GROUP_LIVE_ROOM_TRANSCRIPTS,
    graphql: {
      query: `query GroupLiveRoomTranscripts ($groupId: ID!, $search: String) {
        groupLiveRoomTranscripts(groupId: $groupId, search: $search)
      }`,
      variables: { groupId, search: search || null }
    },
    meta: { groupId }
  }
}

/** One saved transcript. payload.data.liveRoomTranscript: { id, roomName, startedAt, canManage, lines: [{ at, userId, name, text }] } */
export function fetchLiveRoomTranscript (transcriptId) {
  return {
    type: FETCH_LIVE_ROOM_TRANSCRIPT,
    graphql: {
      query: `query LiveRoomTranscript ($transcriptId: ID!) {
        liveRoomTranscript(transcriptId: $transcriptId)
      }`,
      variables: { transcriptId }
    },
    meta: { transcriptId }
  }
}

/** Deletes a saved transcript for good (stewards). */
export function deleteLiveRoomTranscript (transcriptId) {
  return {
    type: DELETE_LIVE_ROOM_TRANSCRIPT,
    graphql: {
      query: `mutation DeleteLiveRoomTranscript ($transcriptId: ID!) {
        deleteLiveRoomTranscript(transcriptId: $transcriptId)
      }`,
      variables: { transcriptId }
    },
    meta: { transcriptId }
  }
}

export const DELETE_LIVE_ROOM_RECORDING = 'DELETE_LIVE_ROOM_RECORDING'

/** Deletes a finished recording and its file for good (stewards). */
export function deleteLiveRoomRecording (recordingId) {
  return {
    type: DELETE_LIVE_ROOM_RECORDING,
    graphql: {
      query: `mutation DeleteLiveRoomRecording ($recordingId: ID!) {
        deleteLiveRoomRecording(recordingId: $recordingId)
      }`,
      variables: { recordingId }
    },
    meta: { recordingId }
  }
}

/** A link to a recording that works for an hour. payload.data.liveRoomRecordingUrl: { url, expiresInSeconds } */
export function fetchLiveRoomRecordingUrl (recordingId) {
  return {
    type: FETCH_LIVE_ROOM_RECORDING_URL,
    graphql: {
      query: `query LiveRoomRecordingUrl ($recordingId: ID!) {
        liveRoomRecordingUrl(recordingId: $recordingId)
      }`,
      variables: { recordingId }
    },
    meta: { recordingId }
  }
}

/**
 * Saves some or all of a group's room settings ({ enabled, starters }); stewards only.
 * payload.data.updateLiveRoomSettings has the same shape as groupLiveRooms.
 */
export function updateLiveRoomSettings (groupId, settings) {
  return {
    type: UPDATE_LIVE_ROOM_SETTINGS,
    graphql: {
      query: `mutation UpdateLiveRoomSettings ($groupId: ID!, $settings: JSON!) {
        updateLiveRoomSettings(groupId: $groupId, settings: $settings)
      }`,
      variables: { groupId, settings }
    },
    meta: { groupId }
  }
}

/** Opens a room. payload.data.createLiveRoom is the room. */
export function createLiveRoom (groupId, { name, mode, topic, speakers }) {
  return {
    type: CREATE_LIVE_ROOM,
    graphql: {
      query: `mutation CreateLiveRoom ($groupId: ID!, $name: String!, $mode: String, $topic: String, $speakers: String) {
        createLiveRoom(groupId: $groupId, name: $name, mode: $mode, topic: $topic, speakers: $speakers)
      }`,
      variables: { groupId, name, mode, topic, speakers: mode === 'audio' && speakers === 'stage' ? 'stage' : 'open' }
    },
    meta: { groupId }
  }
}

/** Closes a room (stewards). */
export function closeLiveRoom (roomId) {
  return {
    type: CLOSE_LIVE_ROOM,
    graphql: {
      query: `mutation CloseLiveRoom ($roomId: ID!) {
        closeLiveRoom(roomId: $roomId)
      }`,
      variables: { roomId }
    },
    meta: { roomId }
  }
}

/**
 * Asks to be let into a room.
 * payload.data.joinLiveRoom: { room, authToken, role, me }. The token is used once, to join, and is not kept.
 */
export function joinLiveRoom (roomId) {
  return {
    type: JOIN_LIVE_ROOM,
    graphql: {
      query: `mutation JoinLiveRoom ($roomId: ID!) {
        joinLiveRoom(roomId: $roomId)
      }`,
      variables: { roomId }
    },
    meta: { roomId }
  }
}
