import { isHiddenForPublicPosts, isInCommons, publicPostBlocker } from './CommonsHelpers'

const commons = { id: '1', allowInPublic: true, visibility: 2 }
const closed = { id: '2', allowInPublic: false, visibility: 1 }
const hidden = { id: '3', allowInPublic: true, visibility: 0 }
const space = (parent, attrs = {}) => ({ id: `s${parent.id}`, type: 'space', allowInPublic: false, visibility: 1, parentId: parent.id, ...attrs })
const groupsById = { 1: commons, 2: closed, 3: hidden }
const parentOf = g => groupsById[g.parentId]

describe('CommonsHelpers', () => {
  describe('isInCommons', () => {
    it('is true for a group with allowInPublic', () => {
      expect(isInCommons(commons)).toBe(true)
      expect(isInCommons(closed)).toBe(false)
    })

    it('a space is in the Commons when its parent group is', () => {
      expect(isInCommons(space(commons), commons)).toBe(true)
      expect(isInCommons(space(closed), closed)).toBe(false)
      expect(isInCommons(space(commons))).toBe(false)
    })
  })

  describe('isHiddenForPublicPosts', () => {
    it('is true for a hidden group or space, or a space of a hidden group', () => {
      expect(isHiddenForPublicPosts(hidden)).toBe(true)
      expect(isHiddenForPublicPosts(space(commons, { visibility: 0 }), commons)).toBe(true)
      expect(isHiddenForPublicPosts(space(hidden), hidden)).toBe(true)
      expect(isHiddenForPublicPosts(space(commons), commons)).toBe(false)
      expect(isHiddenForPublicPosts(commons)).toBe(false)
    })
  })

  describe('publicPostBlocker', () => {
    it('allows a post with a group in the Commons and no hidden group', () => {
      expect(publicPostBlocker([commons], parentOf)).toBe(null)
      expect(publicPostBlocker([closed, space(commons)], parentOf)).toBe(null)
    })

    it('needs a group in the Commons', () => {
      expect(publicPostBlocker([closed, space(closed)], parentOf)).toBe('notInCommons')
      expect(publicPostBlocker([], parentOf)).toBe('notInCommons')
    })

    it('is blocked by any hidden group, even alongside a group in the Commons', () => {
      expect(publicPostBlocker([commons, hidden], parentOf)).toBe('hidden')
      expect(publicPostBlocker([commons, space(hidden)], parentOf)).toBe('hidden')
    })
  })
})
