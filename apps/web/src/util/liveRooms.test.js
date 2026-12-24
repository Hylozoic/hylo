import { groupHasLiveRooms, liveRoomsGroupFor } from './liveRooms'

describe('groupHasLiveRooms', () => {
  const group = proFeatures => ({ proState: 'active', proFeatures })

  it('offers live rooms where the group has the liveAudioVideo Pro feature', () => {
    expect(groupHasLiveRooms(group({ liveAudioVideo: true }))).toBe(true)
    expect(groupHasLiveRooms(group({ liveAudioVideo: false, recording: true }))).toBe(false)
    expect(groupHasLiveRooms({ proState: 'lapsed', proFeatures: { liveAudioVideo: true } })).toBe(false)
    expect(groupHasLiveRooms(null)).toBe(false)
  })

  it('needs no feature flag: the group\'s Pro feature alone decides', () => {
    const saved = process.env.VITE_FEATURE_FLAG_LIVE_ROOMS
    process.env.VITE_FEATURE_FLAG_LIVE_ROOMS = 'off'
    try {
      expect(groupHasLiveRooms(group({ liveAudioVideo: true }))).toBe(true)
    } finally {
      if (saved === undefined) delete process.env.VITE_FEATURE_FLAG_LIVE_ROOMS
      else process.env.VITE_FEATURE_FLAG_LIVE_ROOMS = saved
    }
  })
})

describe('liveRoomsGroupFor', () => {
  const parent = { id: '1', type: null, proState: 'active', proFeatures: { liveAudioVideo: true } }
  const space = { id: '2', type: 'space', parentId: '1', proState: 'none', proFeatures: { liveAudioVideo: false } }

  it('is the parent group for a space, whose plan decides whether the space has rooms', () => {
    expect(liveRoomsGroupFor(space, parent)).toBe(parent)
    expect(groupHasLiveRooms(liveRoomsGroupFor(space, parent))).toBe(true)
    // The space's own (empty) plan never decides
    expect(groupHasLiveRooms(space)).toBe(false)
  })

  it('is nothing for a space whose parent is not loaded yet, so no room is offered', () => {
    expect(liveRoomsGroupFor(space, null)).toBe(null)
    expect(groupHasLiveRooms(liveRoomsGroupFor(space, null))).toBe(false)
  })

  it('is the group itself for any other group', () => {
    expect(liveRoomsGroupFor(parent, null)).toBe(parent)
    expect(liveRoomsGroupFor(null, parent)).toBe(null)
  })
})
