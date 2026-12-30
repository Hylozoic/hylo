import orm from 'store/models'
import { getIsInManyGroups, getLandingPath, getMyHomePath } from './getLandingPath'

/** State for person 1, in `groups` groups (the last one viewed most recently) and `spaces` spaces. */
function stateWith ({ groups = 0, spaces = 0 }) {
  const session = orm.session(orm.getEmptyState())
  session.Me.create({ id: '1' })
  // Someone else's membership must not count
  session.Group.create({ id: '99', slug: 'other', name: 'Other' })
  session.Membership.create({ id: 'm99', group: '99', person: '2', lastViewedAt: '2027-01-01T00:00:00.000Z' })
  for (let i = 1; i <= groups; i++) {
    session.Group.create({ id: `${i}`, slug: `group-${i}`, name: `Group ${i}` })
    session.Membership.create({ id: `m${i}`, group: `${i}`, person: '1', lastViewedAt: `2026-01-0${i}T00:00:00.000Z` })
  }
  for (let i = 1; i <= spaces; i++) {
    session.Group.create({ id: `s${i}`, slug: `group-1-space-${i}`, name: `Space ${i}`, type: 'space', parentId: '1' })
    session.Membership.create({ id: `ms${i}`, group: `s${i}`, person: '1', lastViewedAt: '2020-01-01T00:00:00.000Z' })
  }
  return { orm: session.state }
}

describe('getLandingPath', () => {
  it.each([
    [{ groups: 0 }, '/public/groups'],
    [{ groups: 1 }, '/groups/group-1'],
    [{ groups: 2 }, '/groups/group-2'],
    [{ groups: 2, spaces: 3 }, '/groups/group-2'],
    [{ groups: 3 }, '/all/all']
  ])('for %j is %s', (memberships, expected) => {
    expect(getLandingPath(stateWith(memberships))).toBe(expected)
  })

  it('uses another group once the person has left the one they viewed last', () => {
    const session = orm.session(stateWith({ groups: 2 }).orm)
    session.Membership.withId('m2').delete()
    expect(getLandingPath({ orm: session.state })).toBe('/groups/group-1')
  })
})

describe('getIsInManyGroups', () => {
  it('starts at 3 groups, not counting spaces', () => {
    expect(getIsInManyGroups(stateWith({ groups: 2, spaces: 2 }))).toBe(false)
    expect(getIsInManyGroups(stateWith({ groups: 3 }))).toBe(true)
  })
})

describe('getMyHomePath', () => {
  it('is All My Groups for a member and their own profile for someone in no groups', () => {
    expect(getMyHomePath(stateWith({ groups: 1 }))).toBe('/all/all')
    expect(getMyHomePath(stateWith({ groups: 0 }))).toBe('/all/members/1')
  })
})
