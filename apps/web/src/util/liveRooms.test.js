import { groupHasLiveRooms } from './liveRooms'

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
