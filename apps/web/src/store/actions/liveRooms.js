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
export function createLiveRoom (groupId, { name, mode, topic }) {
  return {
    type: CREATE_LIVE_ROOM,
    graphql: {
      query: `mutation CreateLiveRoom ($groupId: ID!, $name: String!, $mode: String, $topic: String) {
        createLiveRoom(groupId: $groupId, name: $name, mode: $mode, topic: $topic)
      }`,
      variables: { groupId, name, mode, topic }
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
