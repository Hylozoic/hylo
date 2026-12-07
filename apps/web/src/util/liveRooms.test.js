import { groupHasLiveRooms } from './liveRooms'

describe('groupHasLiveRooms', () => {
  const group = proFeatures => ({ proState: 'active', proFeatures })

  it('offers live rooms where the group has the liveAudioVideo Pro feature', () => {
    expect(groupHasLiveRooms(group({ liveAudioVideo: true }))).toBe(true)
    expect(groupHasLiveRooms(group({ liveAudioVideo: false, recording: true }))).toBe(false)
    expect(groupHasLiveRooms({ proState: 'lapsed', proFeatures: { liveAudioVideo: true } })).toBe(false)
    expect(groupHasLiveRooms(null)).toBe(false)
  })
})
