import React from 'react'
import { graphql, HttpResponse } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { act, render, screen } from 'util/testing/reactTestingLibraryExtended'
import TaskActivityCard from './TaskActivityCard'

// Rerenders the card in place (rerender() would make a new store, and so a new dispatch)
let rerenderCard
function Host () {
  const [, setCount] = React.useState(0)
  rerenderCard = () => act(() => setCount(c => c + 1))
  return <TaskActivityCard groupId='5' routeParams={{ groupSlug: 'garden' }} />
}

const ana = { id: '1', name: 'Ana', avatarUrl: '' }
const created = (id, title) => ({ id: `e${id}`, type: 'created', createdAt: new Date().toISOString(), meta: {}, actor: ana, post: { id, title } })

describe('TaskActivityCard', () => {
  let events, requests

  beforeEach(() => {
    requests = 0
    events = [created('100', 'Weed the beds')]
    mockGraphqlServer.use(
      graphql.query('FetchTaskEvents', () => {
        requests++
        return HttpResponse.json({ data: { group: { id: '5', taskEvents: events } } })
      })
    )
  })

  afterEach(() => {
    require('react-router-dom').useLocation.mockImplementation(() => ({ pathname: '', search: '' }))
  })

  it('loads again when a post has just been saved over the stream, to show a new task', async () => {
    const router = require('react-router-dom')
    router.useLocation.mockImplementation(() => ({ pathname: '/groups/garden/stream', search: '', key: 'a' }))
    render(<Host />)
    expect(await screen.findByText('Weed the beds')).toBeInTheDocument()
    expect(requests).toBe(1)

    // The post editor closes after saving a task
    events = [created('100', 'Weed the beds'), created('101', 'Water the roses')]
    router.useLocation.mockImplementation(() => ({ pathname: '/groups/garden/stream', search: '', key: 'b', state: { postSaved: true } }))
    rerenderCard()
    expect(await screen.findByText('Water the roses')).toBeInTheDocument()
    expect(requests).toBe(2)
  })

  it('does not load again when the editor is closed without saving', async () => {
    const router = require('react-router-dom')
    router.useLocation.mockImplementation(() => ({ pathname: '/groups/garden/stream', search: '', key: 'a' }))
    render(<Host />)
    await screen.findByText('Weed the beds')
    router.useLocation.mockImplementation(() => ({ pathname: '/groups/garden/stream', search: '', key: 'b' }))
    rerenderCard()
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(requests).toBe(1)
  })
})
