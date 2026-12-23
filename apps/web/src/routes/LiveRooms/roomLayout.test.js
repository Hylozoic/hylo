import { micOnWhenJoining, pickMainPerson, resolveRoomLayout, saveMicOn, savedRoomLayout, saveRoomLayout } from './roomLayout'

describe('roomLayout', () => {
  beforeEach(() => window.localStorage.clear())

  describe('the layout each person picks', () => {
    it('is automatic until they pick one, and then remembered', () => {
      expect(savedRoomLayout()).toBe('auto')
      saveRoomLayout('sidebar')
      expect(savedRoomLayout()).toBe('sidebar')
      // Something that is not a layout is not kept
      saveRoomLayout('cinema')
      expect(savedRoomLayout()).toBe('sidebar')
      window.localStorage.setItem('hylo-live-room-layout', 'cinema')
      expect(savedRoomLayout()).toBe('auto')
    })

    it('draws automatic as a spotlight while a screen is shared or on a phone, and as a grid otherwise', () => {
      expect(resolveRoomLayout('auto', { sharing: false, narrow: false })).toBe('grid')
      expect(resolveRoomLayout('auto', { sharing: true, narrow: false })).toBe('spotlight')
      expect(resolveRoomLayout('auto', { sharing: false, narrow: true })).toBe('spotlight')
    })

    it('keeps a picked layout, except side by side on a phone, which has no room for a column', () => {
      expect(resolveRoomLayout('grid', { sharing: true, narrow: false })).toBe('grid')
      expect(resolveRoomLayout('sidebar', { sharing: true, narrow: false })).toBe('sidebar')
      expect(resolveRoomLayout('sidebar', { sharing: false, narrow: true })).toBe('spotlight')
      expect(resolveRoomLayout('grid', { sharing: false, narrow: true })).toBe('grid')
    })
  })

  describe('the main view', () => {
    const self = { id: 'me' }
    const ana = { id: 'ana' }
    const ben = { id: 'ben' }

    it('shows whoever this person picked, else whoever is speaking, else whoever spoke last, else the first other person', () => {
      const people = [self, ana, ben]
      expect(pickMainPerson(people, { pinnedId: 'ben', speakerId: 'ana' })).toBe(ben)
      expect(pickMainPerson(people, { speakerId: 'ben' })).toBe(ben)
      expect(pickMainPerson(people, { speakerId: 'gone', lastSpeakerId: 'ben' })).toBe(ben)
      expect(pickMainPerson(people, {})).toBe(ana)
    })

    it('shows this person when nobody else is in the room', () => {
      expect(pickMainPerson([self], { pinnedId: 'ana' })).toBe(self)
      expect(pickMainPerson([])).toBe(null)
    })
  })

  describe('the microphone when someone joins', () => {
    it('follows the group: muted, unmuted, or as the person last left it', () => {
      expect(micOnWhenJoining('muted', 'participant')).toBe(false)
      expect(micOnWhenJoining('unmuted', 'participant')).toBe(true)
      expect(micOnWhenJoining(undefined, 'host')).toBe(false)

      expect(micOnWhenJoining('choice', 'participant')).toBe(false)
      saveMicOn(true)
      expect(micOnWhenJoining('choice', 'participant')).toBe(true)
      saveMicOn(false)
      expect(micOnWhenJoining('choice', 'participant')).toBe(false)
    })

    it('is off for a listener on a stage, who has to be let up first', () => {
      saveMicOn(true)
      expect(micOnWhenJoining('unmuted', 'listener')).toBe(false)
      expect(micOnWhenJoining('choice', 'listener')).toBe(false)
    })
  })
})
