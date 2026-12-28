/* eslint-env jest */
import React from 'react'
import { graphql, HttpResponse } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { AllTheProviders, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import orm from 'store/models'
import ViewContent, { CALENDAR_POST_TYPES, MENTION_POST_TYPES } from './ViewContent'

function providers ({ withMembership, settings = {} }) {
  const ormSession = orm.mutableSession(orm.getEmptyState())
  ormSession.Me.create({ id: '1', name: 'Test User', settings })
  if (withMembership) {
    ormSession.Group.create({ id: '1', name: 'Test Group', slug: 'test-group' })
    ormSession.Membership.create({ id: '1', group: '1', person: '1' })
  }
  return AllTheProviders({ orm: ormSession.state })
}

describe('ViewContent empty stream', () => {
  beforeEach(() => {
    mockGraphqlServer.use(
      graphql.query('PostsQuery', () => HttpResponse.json({
        data: { posts: { hasMore: false, total: 0, items: [] } }
      }))
    )
  })

  it('points someone who is in no groups to exploring or creating one', async () => {
    render(<ViewContent context='all' view='stream' />, { wrapper: providers({ withMembership: false }) })

    expect(await screen.findByText('You\'re not in any groups yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Explore Groups' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create a group' })).toBeInTheDocument()
  })

  it('keeps the usual empty message for group members', async () => {
    render(<ViewContent context='all' view='stream' />, { wrapper: providers({ withMembership: true }) })

    expect(await screen.findByText('Nothing here yet')).toBeInTheDocument()
    expect(screen.queryByText('You\'re not in any groups yet')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Explore Groups' })).not.toBeInTheDocument()
  })
})

describe('ViewContent calendar', () => {
  let requests

  beforeEach(() => {
    requests = []
    mockGraphqlServer.use(
      graphql.query('PostsQuery', ({ variables }) => {
        requests.push(variables)
        return HttpResponse.json({ data: { posts: { hasMore: false, total: 0, items: [] } } })
      })
    )
    require('react-router-dom').useLocation.mockImplementation(() => ({ pathname: '/all/stream', search: '?v=calendar' }))
  })

  afterEach(() => {
    require('react-router-dom').useLocation.mockImplementation(() => ({ pathname: '', search: '' }))
  })

  it('asks for every type of post with a date in All Activity, tasks included, not only events', async () => {
    render(<ViewContent context='all' view='stream' />, { wrapper: providers({ withMembership: true }) })
    await waitFor(() => expect(requests.length).toBeGreaterThan(0))
    const { filter, types, afterTime, beforeTime } = requests[requests.length - 1]
    expect(filter).not.toBe('event')
    expect(types).toEqual(CALENDAR_POST_TYPES)
    expect(types).toEqual(expect.arrayContaining(['discussion', 'event', 'project', 'proposal', 'task']))
    expect(afterTime).toBeTruthy()
    expect(beforeTime).toBeTruthy()
  })
})

describe('ViewContent mentions', () => {
  it('asks for every type of post, chats and tasks included, ignoring the saved stream filters', async () => {
    const requests = []
    mockGraphqlServer.use(
      graphql.query('PostsQuery', ({ variables }) => {
        requests.push(variables)
        return HttpResponse.json({ data: { posts: { hasMore: false, total: 0, items: [] } } })
      })
    )
    const settings = { streamPostType: 'event', activePostsOnly: true }
    render(<ViewContent context='my' view='mentions' />, { wrapper: providers({ withMembership: true, settings }) })
    await waitFor(() => expect(requests.length).toBeGreaterThan(0))
    const { activePostsOnly, filter, mentionsOf, types } = requests[requests.length - 1]
    expect(mentionsOf).toEqual(['1'])
    expect(types).toEqual(MENTION_POST_TYPES)
    expect(types).toEqual(expect.arrayContaining(['chat', 'discussion', 'event', 'task']))
    expect(filter).toBeUndefined()
    expect(activePostsOnly).toBe(false)
  })
})

describe('ViewContent "New since your last visit" divider', () => {
  const divider = () => screen.queryByTestId('new-since-divider')
  const post = (id, createdAt) => ({
    id, title: `Post ${id}`, type: 'discussion', createdAt, updatedAt: createdAt, creator: { id: '2', name: 'Someone' }, groups: [{ id: '1', name: 'Group 1', slug: 'group-1' }]
  })

  function inGroups (count) {
    const ormSession = orm.mutableSession(orm.getEmptyState())
    ormSession.Me.create({ id: '1', name: 'Test User', settings: {} })
    for (let i = 1; i <= count; i++) {
      ormSession.Group.create({ id: `${i}`, name: `Group ${i}`, slug: `group-${i}` })
      ormSession.Membership.create({ id: `${i}`, group: `${i}`, person: '1' })
    }
    return AllTheProviders({ orm: ormSession.state })
  }

  async function open ({ groups = 3, search = '', ...props } = {}) {
    require('react-router-dom').useLocation.mockImplementation(() => ({ pathname: '/all/all', search }))
    render(<ViewContent context='all' view='all' {...props} />, { wrapper: inGroups(groups) })
    await screen.findAllByText('Post 20')
  }

  beforeEach(() => {
    window.sessionStorage.clear()
    window.localStorage.setItem('hylo-last-seen:1', String(Date.UTC(2026, 0, 10)))
    mockGraphqlServer.use(
      graphql.query('PostsQuery', () => HttpResponse.json({
        data: { posts: { hasMore: false, total: 2, items: [post('20', '2026-01-12T00:00:00.000Z'), post('10', '2026-01-08T00:00:00.000Z')] } }
      }))
    )
  })

  afterEach(() => {
    window.localStorage.clear()
    require('react-router-dom').useLocation.mockImplementation(() => ({ pathname: '', search: '' }))
  })

  it.each([['cards', ''], ['list', '?v=list'], ['updated sort', '?s=updated']])('shows between new and older posts (%s)', async (_, search) => {
    await open({ search })
    expect(divider()).toBeInTheDocument()
    const isBefore = (a, b) => Boolean(a.compareDocumentPosition(b) & window.Node.DOCUMENT_POSITION_FOLLOWING)
    expect(isBefore(screen.getAllByText('Post 20')[0], divider())).toBe(true)
    expect(isBefore(divider(), screen.getAllByText('Post 10')[0])).toBe(true)
  })

  it.each([
    ['a search is active', { search: '?search=post' }],
    ['posts are in a grid', { search: '?v=grid' }],
    ['the sort is not by time', { search: '?s=reactions' }],
    ['the person is in 2 groups', { groups: 2 }],
    ['the stream is not All My Groups', { context: 'public' }],
    ['it is a topic stream', { view: undefined }]
  ])('does not show when %s', async (_, options) => {
    await open(options)
    expect(divider()).not.toBeInTheDocument()
  })
})
