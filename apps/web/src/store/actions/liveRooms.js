/**
 * Live rooms (Hylo Pro): audio and video rooms. A room belongs to a post of type
 * 'live_room' and is made and edited with it; these are the things only a room does.
 * The server lets in whoever can see the post.
 */
export const FETCH_GROUP_LIVE_ROOMS = 'FETCH_GROUP_LIVE_ROOMS'
export const END_LIVE_ROOM = 'END_LIVE_ROOM'
export const JOIN_LIVE_ROOM = 'JOIN_LIVE_ROOM'

/**
 * payload.data.groupLiveRooms: { features: { liveAudioVideo, recording, transcriptions }, configured,
 *   settings: { enabled, starters, … }, canManage, canOpen, modes, liveCount }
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

/** Ends a room for good (its hosts). roomId is the live room post's liveRoom.id. */
export function endLiveRoom (roomId) {
  return {
    type: END_LIVE_ROOM,
    graphql: {
      query: `mutation EndLiveRoom ($roomId: ID!) {
        endLiveRoom(roomId: $roomId)
      }`,
      variables: { roomId }
    },
    meta: { roomId }
  }
}

export const PREVIEW_LIVE_ROOM = 'PREVIEW_LIVE_ROOM'

/**
 * Asks for a short, muted look into a live video room, for its card.
 * payload.data.previewLiveRoom: { authToken, seconds }. Refused when nobody is in the room,
 * and for a while after a look at the same room.
 */
export function previewLiveRoom (roomId) {
  return {
    type: PREVIEW_LIVE_ROOM,
    graphql: {
      query: `mutation PreviewLiveRoom ($roomId: ID!) {
        previewLiveRoom(roomId: $roomId)
      }`,
      variables: { roomId }
    },
    meta: { roomId }
  }
}

export const END_LIVE_ROOM_PREVIEW = 'END_LIVE_ROOM_PREVIEW'

/** Says this person's look into a room is over, so it stops being left out of the room's count. */
export function endLiveRoomPreview (roomId) {
  return {
    type: END_LIVE_ROOM_PREVIEW,
    graphql: {
      query: `mutation EndLiveRoomPreview ($roomId: ID!) {
        endLiveRoomPreview(roomId: $roomId)
      }`,
      variables: { roomId }
    },
    meta: { roomId }
  }
}

export const SAVE_LIVE_ROOM_STILL = 'SAVE_LIVE_ROOM_STILL'

/** Sends a picture of a video room (a JPEG data URL) for its post to show later. For the room's hosts. */
export function saveLiveRoomStill (roomId, image) {
  return {
    type: SAVE_LIVE_ROOM_STILL,
    graphql: {
      query: `mutation SaveLiveRoomStill ($roomId: ID!, $image: String!) {
        saveLiveRoomStill(roomId: $roomId, image: $image)
      }`,
      variables: { roomId, image }
    },
    meta: { roomId }
  }
}

/**
 * Asks to be let into a room.
 * payload.data.joinLiveRoom: { room, authToken, authTokenExpiresAt, role, me }. The token is used to join,
 * and is good for a few minutes (authTokenExpiresAt): after that, a dropped connection is a new join.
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

export const CHECK_LIVE_ROOM_GUESTS = 'CHECK_LIVE_ROOM_GUESTS'

/**
 * For a room on a public post, every few seconds while in it. payload.data.checkLiveRoomGuests:
 * { guarded, memberPresent, guests, closesAt, closed }. closesAt is when people from outside the
 * group will be put out because no member of it is in the room.
 */
export function checkLiveRoomGuests (roomId) {
  return {
    type: CHECK_LIVE_ROOM_GUESTS,
    graphql: {
      query: `mutation CheckLiveRoomGuests ($roomId: ID!) {
        checkLiveRoomGuests(roomId: $roomId)
      }`,
      variables: { roomId }
    },
    meta: { roomId }
  }
}

export const ANSWER_LIVE_ROOM_KNOCK = 'ANSWER_LIVE_ROOM_KNOCK'

/** A member in a room lets someone who is knocking in (admit), or turns them away. payload.data.answerLiveRoomKnock: { success }. */
export function answerLiveRoomKnock (roomId, guestId, admit) {
  return {
    type: ANSWER_LIVE_ROOM_KNOCK,
    graphql: {
      query: `mutation AnswerLiveRoomKnock ($roomId: ID!, $guestId: ID!, $admit: Boolean!) {
        answerLiveRoomKnock(roomId: $roomId, guestId: $guestId, admit: $admit)
      }`,
      variables: { roomId, guestId, admit }
    },
    meta: { roomId, guestId }
  }
}
