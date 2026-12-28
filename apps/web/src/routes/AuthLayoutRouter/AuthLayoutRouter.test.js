import React from 'react'
import { useParams, useLocation } from 'react-router-dom'
import { graphql, HttpResponse } from 'msw'
import mixpanel from 'mixpanel-browser'
import orm from 'store/models'
import { getCookieConsent } from 'util/cookieConsent'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { AllTheProviders, render, screen, waitForElementToBeRemoved, waitFor } from 'util/testing/reactTestingLibraryExtended'
import AuthLayoutRouter from './AuthLayoutRouter'

// A Mixpanel token, so the consent checks (not a missing token) decide what is sent
jest.mock('config/index', () => {
  const actual = jest.requireActual('config/index')
  return { __esModule: true, ...actual, default: { ...actual.default, mixpanel: { token: 'test-token' } } }
})

const mockIntercomProviderProps = []
jest.mock('react-use-intercom', () => ({
  IntercomProvider: props => {
    mockIntercomProviderProps.push(props)
    return props.children
  },
  useIntercom: () => ({ show: () => {}, boot: () => {}, shutdown: () => {} })
}))

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: jest.fn().mockReturnValue({ context: 'groups', groupSlug: 'test-group' }),
  useLocation: jest.fn().mockReturnValue({ pathname: '/groups/test-group', search: '' })
}))

jest.mock('routes/JoinGroup', () => () => <div>JoinGroup route</div>)

const useParamsMocked = jest.mocked(useParams)
const useLocationMocked = jest.mocked(useLocation)

const defaultGraphqlHandlers = () => [
  graphql.query('MessageThreadsQuery', () => HttpResponse.json({ data: { me: null } })),
  graphql.query('MyPendingJoinRequestsQuery', () => HttpResponse.json({ data: { joinRequests: null } })),
  graphql.query('NotificationsQuery', () => HttpResponse.json({ data: { notifications: null } })),
  graphql.query('FetchPlatformAgreements', () => HttpResponse.json({ data: { platformAgreements: null } })),
  graphql.query('GroupWelcomeQuery', () => HttpResponse.json({ data: { group: null } })),
  graphql.query('PostsQuery', () => HttpResponse.json({ data: { group: null } })),
  graphql.query('GroupPostsQuery', () => HttpResponse.json({ data: { group: null } })),
  graphql.query('FetchGroupViews', () => HttpResponse.json({ data: { group: null } })),
  graphql.query('FetchGroupSpaces', () => HttpResponse.json({ data: { group: null } })),
  graphql.operation(() => HttpResponse.json({ data: {} }))
]

const testWrapper = (providedState, initialEntries = [], seed) => ({ children }) => {
  const ormSession = orm.mutableSession(orm.getEmptyState())
  if (seed) seed(ormSession)
  const reduxState = { orm: ormSession.state, ...providedState }

  const AllTheProvidersComponent = AllTheProviders(reduxState, initialEntries)
  return <AllTheProvidersComponent>{children}</AllTheProvidersComponent>
}

it('shows group if the group exists, and saves the browser time zone', async () => {
  const savedTimezones = []
  const group = {
    id: '1',
    slug: 'test-group',
    name: 'Test Group'
  }
  const membership = {
    id: '1',
    person: { id: '1' },
    group,
    settings: {
      showJoinForm: false,
      joinQuestionsAnsweredAt: '2020-01-01T00:00:00.000Z'
    }
  }
  const me = {
    id: '1',
    name: 'Test User',
    hasRegistered: true,
    emailValidated: true,
    settings: {
      signupInProgress: false,
      alreadySeenTour: true
    },
    memberships: [membership]
  }

  useParamsMocked.mockReturnValue({ context: 'groups', groupSlug: 'test-group' })
  useLocationMocked.mockReturnValue({ pathname: '/groups/test-group', search: '' })

  mockGraphqlServer.use(
    graphql.query('MeQuery', () => HttpResponse.json({ data: { me } })),
    graphql.query('FetchForGroup', () => HttpResponse.json({ data: { group } })),
    graphql.query('GroupDetailsQuery', () => HttpResponse.json({ data: { group } })),
    // Returning nothing passes the request on to the default handlers
    graphql.operation(({ variables }) => {
      if (variables?.changes?.settings?.timezone) savedTimezones.push(variables.changes.settings.timezone)
    }),
    ...defaultGraphqlHandlers()
  )

  render(
    <AuthLayoutRouter />,
    { wrapper: testWrapper({}, ['/groups/test-group']) }
  )

  await waitForElementToBeRemoved(screen.queryByTestId('loading-screen'))

  await waitFor(() => {
    expect(screen.getByText('Test Group')).toBeInTheDocument()
  })
  await waitFor(() => {
    expect(savedTimezones).toEqual([Intl.DateTimeFormat().resolvedOptions().timeZone])
  })
})

it('shows retained paid access in the former member About surface', async () => {
  const group = {
    id: '1',
    slug: 'test-group',
    name: 'Test Group',
    paywall: true,
    hasValidScope: true,
    currentUserMembershipActive: false,
    accessibility: 1,
    visibility: 1,
    memberCount: 4,
    stewards: [],
    members: [],
    agreements: []
  }
  const me = {
    id: '1',
    name: 'Test User',
    hasRegistered: true,
    emailValidated: true,
    settings: { signupInProgress: false, alreadySeenTour: true },
    memberships: []
  }

  useParamsMocked.mockReturnValue({ context: 'groups', groupSlug: 'test-group' })
  useLocationMocked.mockReturnValue({ pathname: '/groups/test-group/about', search: '' })
  mockGraphqlServer.use(
    graphql.query('MeQuery', () => HttpResponse.json({ data: { me } })),
    graphql.query('FetchForGroup', () => HttpResponse.json({ data: { group } })),
    graphql.query('GroupDetailsQuery', () => HttpResponse.json({ data: { group } })),
    ...defaultGraphqlHandlers()
  )

  render(
    <AuthLayoutRouter />,
    { wrapper: testWrapper({}, ['/groups/test-group/about']) }
  )

  await waitForElementToBeRemoved(screen.queryByTestId('loading-screen'))
  expect(await screen.findByText('You are not currently a member of Test Group, but your access is still valid. Rejoin to participate again.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Rejoin Test Group' })).toBeInTheDocument()
})

it('shows NotFound if the group does not exist', async () => {
  const me = {
    id: '1',
    name: 'Test User',
    hasRegistered: true,
    emailValidated: true,
    settings: {
      signupInProgress: false,
      alreadySeenTour: true
    },
    memberships: [{ id: '3', person: { id: '3' } }]
  }

  useParamsMocked.mockReturnValue({ context: 'groups', groupSlug: 'no-group' })
  useLocationMocked.mockReturnValue({ pathname: '/groups/no-group', search: '' })

  mockGraphqlServer.use(
    graphql.query('MeQuery', () => HttpResponse.json({ data: { me } })),
    graphql.query('FetchForGroup', () => HttpResponse.json({ data: { group: null } })),
    graphql.query('GroupDetailsQuery', () => HttpResponse.json({ data: { group: null } })),
    ...defaultGraphqlHandlers()
  )

  render(
    <AuthLayoutRouter />,
    { wrapper: testWrapper({}, ['/groups/no-group']) }
  )

  await waitForElementToBeRemoved(screen.queryByTestId('loading-screen'))

  await waitFor(() => {
    expect(screen.getByText('Oops, there\'s nothing to see here.')).toBeInTheDocument()
  })
})

it.each([
  ['/h/use-invitation', '?token=steward-token'],
  ['/h/invitation', '?token=member-token']
])('opens the invitation link %s with JoinGroup', async (pathname, search) => {
  const me = {
    id: '1',
    name: 'Test User',
    hasRegistered: true,
    emailValidated: true,
    settings: {
      signupInProgress: false,
      alreadySeenTour: true
    },
    memberships: []
  }

  useParamsMocked.mockReturnValue({})
  useLocationMocked.mockReturnValue({ pathname, search })

  mockGraphqlServer.use(
    graphql.query('MeQuery', () => HttpResponse.json({ data: { me } })),
    ...defaultGraphqlHandlers()
  )

  render(
    <AuthLayoutRouter />,
    { wrapper: testWrapper({}, [pathname + search]) }
  )

  expect(await screen.findByText('JoinGroup route')).toBeInTheDocument()
})

describe('cookie consent', () => {
  const group = { id: '1', slug: 'test-group', name: 'Test Group' }
  const me = {
    id: '1',
    name: 'Test User',
    email: 'test@example.com',
    hasRegistered: true,
    emailValidated: true,
    settings: { signupInProgress: false, alreadySeenTour: true },
    memberships: [{
      id: '1',
      person: { id: '1' },
      group,
      settings: { showJoinForm: false, joinQuestionsAnsweredAt: '2020-01-01T00:00:00.000Z' }
    }],
    // What MeQuery returns when the account has no saved choice
    cookieConsentPreferences: null
  }

  // Me as CheckLogin leaves it, before MeQuery has loaded the account's choice
  const seedCheckLoginMe = session => {
    const { id, name, email, hasRegistered, emailValidated, settings } = me
    session.Me.create({ id, name, email, hasRegistered, emailValidated, settings })
  }

  const renderGroupPage = async ({ meQueryResult = me, seed } = {}) => {
    useParamsMocked.mockReturnValue({ context: 'groups', groupSlug: 'test-group' })
    useLocationMocked.mockReturnValue({ pathname: '/groups/test-group', search: '' })
    mockGraphqlServer.use(
      graphql.query('MeQuery', () => HttpResponse.json({ data: { me: meQueryResult } })),
      graphql.query('FetchForGroup', () => HttpResponse.json({ data: { group } })),
      graphql.query('GroupDetailsQuery', () => HttpResponse.json({ data: { group } })),
      ...defaultGraphqlHandlers()
    )
    render(<AuthLayoutRouter />, { wrapper: testWrapper({}, ['/groups/test-group'], seed) })
    await waitForElementToBeRemoved(screen.queryByTestId('loading-screen'))
    await waitFor(() => expect(screen.getByText('Test Group')).toBeInTheDocument())
  }

  const lastIntercomProps = () => mockIntercomProviderProps[mockIntercomProviderProps.length - 1]

  beforeEach(() => {
    mixpanel.identify.mockClear()
    mixpanel.people.set.mockClear()
    mixpanel.set_group.mockClear()
    mixpanel.get_group.mockClear()
    mockIntercomProviderProps.length = 0
  })

  afterEach(() => {
    getCookieConsent.mockReturnValue(null)
  })

  it('sends the Mixpanel profile and boots Intercom for people who have not answered', async () => {
    await renderGroupPage()

    await waitFor(() => expect(mixpanel.people.set).toHaveBeenCalled())
    expect(lastIntercomProps().autoBoot).toBe(true)
  })

  it('sends nothing to Mixpanel and does not boot Intercom after Reject Non-Essential', async () => {
    getCookieConsent.mockReturnValue({ analytics: false, support: false })

    await renderGroupPage()

    expect(mixpanel.identify).not.toHaveBeenCalled()
    expect(mixpanel.people.set).not.toHaveBeenCalled()
    expect(mixpanel.set_group).not.toHaveBeenCalled()
    expect(lastIntercomProps().autoBoot).toBe(false)
    expect(lastIntercomProps().shouldInitialize).toBe(false)
  })

  it('sends nothing to Mixpanel when the rejection is saved only on the account', async () => {
    const cookieConsentPreferences = {
      id: '8f7c2c7e-4a4b-4c1e-9a53-3f0c6a1f2b10',
      settings: { analytics: false, support: false },
      version: '1.0',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }

    await renderGroupPage({ meQueryResult: { ...me, cookieConsentPreferences }, seed: seedCheckLoginMe })

    expect(mixpanel.identify).not.toHaveBeenCalled()
    expect(mixpanel.people.set).not.toHaveBeenCalled()
    expect(mixpanel.set_group).not.toHaveBeenCalled()
    expect(mixpanel.get_group).not.toHaveBeenCalled()
  })

  it('sends the Mixpanel profile once MeQuery shows the account has no saved choice', async () => {
    await renderGroupPage({ seed: seedCheckLoginMe })

    await waitFor(() => expect(mixpanel.people.set).toHaveBeenCalled())
    expect(mixpanel.people.set).toHaveBeenCalledWith(expect.objectContaining({ $email: 'test@example.com' }))
  })
})

describe('landing page and /my', () => {
  const { useLocation: useActualLocation, useParams: useActualParams, useNavigationType } = jest.requireActual('react-router-dom')
  const group = (id, extra = {}) => ({ id, slug: `group-${id}`, name: `Group ${id}`, ...extra })
  const membership = (id, lastViewedAt, groupExtra) => ({ id, person: { id: '1' }, lastViewedAt, group: group(id, groupExtra) })
  const twoGroups = [membership('1', '2026-01-01T00:00:00.000Z'), membership('2', '2026-02-01T00:00:00.000Z')]
  const space = membership('9', '2025-01-01T00:00:00.000Z', { type: 'space', parentId: '1' })

  let visited
  function LocationProbe () {
    const { pathname, search } = useActualLocation()
    visited.push({ path: pathname + search, type: useNavigationType() })
    return null
  }

  async function open (path, { memberships, settings, state }) {
    mockGraphqlServer.use(
      graphql.query('MeQuery', () => HttpResponse.json({
        data: {
          me: {
            id: '1',
            name: 'Test User',
            hasRegistered: true,
            emailValidated: true,
            settings: { signupInProgress: false, alreadySeenTour: true, ...settings },
            memberships
          }
        }
      })),
      ...defaultGraphqlHandlers()
    )
    render(<><AuthLayoutRouter /><LocationProbe /></>, { wrapper: testWrapper(state, [path]) })
    await waitForElementToBeRemoved(screen.queryByTestId('loading-screen'))
  }
  const currentPath = () => visited[visited.length - 1].path

  beforeEach(() => {
    visited = []
    useParamsMocked.mockImplementation(useActualParams)
    useLocationMocked.mockImplementation(useActualLocation)
  })

  it.each([
    ['no groups', [], '/public/groups'],
    ['1 group', [twoGroups[0]], '/groups/group-1'],
    ['2 groups and a space', [...twoGroups, space], '/groups/group-2'],
    ['3 groups', [...twoGroups, membership('3', null)], '/all/all']
  ])('opens the right page for someone in %s', async (_, memberships, expected) => {
    await open('/', { memberships })
    await waitFor(() => expect(currentPath()).toMatch(new RegExp(`^${expected}`)))
    // The redirect replaces "/", so Back doesn't return to it and redirect again
    expect(visited.filter(v => v.path !== '/').every(v => v.type === 'REPLACE')).toBe(true)
  })

  it('leaves a link to a specific page alone', async () => {
    await open('/my/posts?s=updated', { memberships: [...twoGroups, membership('3', null)] })
    expect(new Set(visited.map(v => v.path))).toEqual(new Set(['/my/posts?s=updated']))
  })

  it('goes to the saved return path, not the landing page, after sign-in', async () => {
    await open('/', { memberships: [...twoGroups, membership('3', null)], state: { returnToPath: '/my/saved-posts' } })
    await waitFor(() => expect(currentPath()).toBe('/my/saved-posts'))
    expect(visited.map(v => v.path)).not.toContain('/all/all')
  })

  it('sends /my to All My Groups for a member', async () => {
    await open('/my', { memberships: [twoGroups[0]] })
    await waitFor(() => expect(currentPath()).toBe('/all/all'))
  })

  it('sends /my to their own profile for someone in no groups', async () => {
    await open('/my', { memberships: [] })
    await waitFor(() => expect(currentPath()).toBe('/all/members/1'))
  })

  it('keeps the card grid at /my for the card menu layout', async () => {
    await open('/my', { memberships: [], settings: { groupNavStyle: 'one-column' } })
    expect(currentPath()).toBe('/my')
  })
})
