import React from 'react'
import { useViewHeader } from 'contexts/ViewHeaderContext'
import orm from 'store/models'
import { fireEvent, render, screen, AllTheProviders } from 'util/testing/reactTestingLibraryExtended'
import Members from './Members'

let mockSearch = ''
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useLocation: () => ({ pathname: '', search: mockSearch })
}))

let mockGroupSlug
jest.mock('contexts/SpaceGroupContext', () => ({
  ...jest.requireActual('contexts/SpaceGroupContext'),
  useEffectiveGroupSlug: () => mockGroupSlug
}))

function testProviders () {
  const ormSession = orm.mutableSession(orm.getEmptyState())
  ormSession.Me.create({
    id: '1',
    name: 'You',
    memberships: [ormSession.Membership.create({
      id: '1',
      group: '1'
    })]
  })
  ormSession.Group.create({
    id: '1',
    slug: 'goteam',
    name: 'Go Team',
    memberCount: 3,
    members: [
      { id: '1', name: 'You', groupRoles: { items: [] } },
      { id: '2', name: 'Me', groupRoles: { items: [] } },
      { id: '3', name: 'Everyone', groupRoles: { items: [] } }
    ]
  })

  const reduxState = { orm: ormSession.state, pending: {} }

  return AllTheProviders(reduxState)
}

describe('Members', () => {
  it('renders without crashing', () => {
    const { container } = render(
      <Members
        group={{ id: '1', slug: 'goteam', name: 'Go Team' }}
        members={[]}
        fetchMembers={jest.fn(() => Promise.resolve({ payload: { data: {} } }))}
        fetchMemberSuggestions={jest.fn(() => Promise.resolve({ payload: { data: {} } }))}
        canModerate
      />,
      null,
      testProviders()
    )

    expect(container.querySelector('#root') || container).toBeTruthy()
  })
})

describe('Members header Invite pill', () => {
  function HeaderActions () {
    const { headerDetails } = useViewHeader()
    return headerDetails.headerActions || null
  }

  function providers ({ myInviteAccess, roles = [] }) {
    const ormSession = orm.mutableSession(orm.getEmptyState())
    ormSession.Group.create({ id: '1', slug: 'goteam', name: 'Go Team', memberCount: 3, myInviteAccess })
    ormSession.Me.create({
      id: '1',
      name: 'You',
      groupRoles: { items: roles },
      memberships: [ormSession.Membership.create({ id: '1', group: '1' })]
    })
    return AllTheProviders({ orm: ormSession.state, pending: {} })
  }

  function renderMembers (options) {
    return render(<><Members /><HeaderActions /></>, null, providers(options))
  }

  beforeEach(() => { mockGroupSlug = 'goteam' })
  afterEach(() => { mockGroupSlug = undefined })

  it('is hidden when the member cannot add members', () => {
    renderMembers({ myInviteAccess: 'limited' })

    expect(screen.queryByRole('button', { name: 'Invite Members' })).not.toBeInTheDocument()
  })

  it('shows for someone who can add members', () => {
    const host = { id: '5', groupId: '1', name: 'Host', responsibilities: { items: [{ id: '2', title: 'Add Members' }] } }
    renderMembers({ myInviteAccess: 'full', roles: [host] })

    expect(screen.getByRole('button', { name: 'Invite Members' })).toBeInTheDocument()
  })

  it('is hidden for a member when only stewards can invite', () => {
    renderMembers({ myInviteAccess: null })

    expect(screen.queryByRole('button', { name: 'Invite Members' })).not.toBeInTheDocument()
  })
})

describe('Members sort menu', () => {
  const oakland = { id: '7', center: { lat: 37.8, lng: -122.27 } }

  function renderMembers ({ location, search = '' }) {
    mockSearch = search
    const ormSession = orm.mutableSession(orm.getEmptyState())
    ormSession.Group.create({ id: '1', slug: 'goteam', name: 'Go Team', memberCount: 3 })
    if (location) ormSession.Location.create(location)
    ormSession.Me.create({
      id: '1',
      name: 'You',
      location: 'Oakland',
      locationObject: location?.id,
      memberships: [ormSession.Membership.create({ id: '1', group: '1' })]
    })
    render(<Members />, null, AllTheProviders({ orm: ormSession.state, pending: {} }))
  }

  const sortButton = () => screen.getByText('Sort by').closest('span')

  beforeEach(() => { mockGroupSlug = 'goteam' })
  afterEach(() => {
    mockGroupSlug = undefined
    mockSearch = ''
  })

  it('offers Distance to a viewer with a location', () => {
    renderMembers({ location: oakland, search: '?s=location' })

    expect(sortButton()).toHaveTextContent('Sort by Distance')
    fireEvent.click(sortButton())
    expect(screen.getAllByText('Distance')).toHaveLength(2)
  })

  it.each([
    ['only location text', undefined],
    ['a location without coordinates', { id: '7', center: null }]
  ])('hides Distance and falls back to Name for a viewer with %s', (_, location) => {
    renderMembers({ location, search: '?s=location' })

    expect(sortButton()).toHaveTextContent('Sort by Name')
    fireEvent.click(sortButton())
    expect(screen.getByText('Join Date')).toBeInTheDocument()
    expect(screen.queryByText('Distance')).not.toBeInTheDocument()
  })
})
