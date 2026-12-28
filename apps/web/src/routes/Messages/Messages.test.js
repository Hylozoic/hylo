import React from 'react'
import { useNavigate } from 'react-router-dom'
import { render, AllTheProviders, act, waitFor, screen, fireEvent } from 'util/testing/reactTestingLibraryExtended'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { graphql, HttpResponse } from 'msw'
import { toast } from 'sonner'
import orm from 'store/models'
import Messages from './Messages'

let mockMessageThreadId = '1'
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => ({ messageThreadId: mockMessageThreadId })
}))

jest.mock('util/mobile', () => ({
  ...jest.requireActual('util/mobile'),
  isPhoneDevice: () => false,
  isMobileDevice: () => false
}))

describe('Messages component', () => {
  let threadQueryCount

  beforeEach(() => {
    mockMessageThreadId = '1'
    threadQueryCount = 0
    mockGraphqlServer.use(
      graphql.query('MessageThreadsQuery', () => {
        return HttpResponse.json({
          data: {
            me: {
              id: '1',
              messageThreads: {
                items: [{
                  id: '1',
                  unreadCount: 0,
                  lastReadAt: null,
                  createdAt: null,
                  updatedAt: null,
                  participants: [],
                  messages: { items: [] }
                }]
              }
            }
          }
        })
      }),
      graphql.query('MessageThreadQuery', () => {
        threadQueryCount += 1
        return HttpResponse.json({
          data: {
            messageThread: {
              id: '1',
              unreadCount: 0,
              lastReadAt: null,
              createdAt: null,
              updatedAt: null,
              participants: [],
              messages: { items: [] }
            }
          }
        })
      }),
      graphql.query('PeopleQuery', () => {
        return HttpResponse.json({
          data: {
            groups: {
              items: [{
                id: '1',
                members: { items: [{ id: '1', name: 'John Doe', avatarUrl: 'https://example.com/avatar.jpg' }] }
              }]
            }
          }
        })
      })
    )
  })

  it('renders without crashing', async () => {
    const ormSession = orm.mutableSession(orm.getEmptyState())
    ormSession.Me.create({ id: '1', name: 'Test User' })

    const { container } = render(
      <Messages />,
      null,
      AllTheProviders({ orm: ormSession.state })
    )

    expect(container.querySelector('#root') || container).toBeTruthy()
    // let the thread fetch settle so it isn't counted by a later test
    await waitFor(() => expect(threadQueryCount).toBe(1))
  })

  describe('when a conversation has no one else in it', () => {
    const me = { id: '1', name: 'Test User', avatarUrl: null }
    const ana = { id: '2', name: 'Ana', avatarUrl: null }
    let participants

    beforeEach(() => {
      jest.spyOn(toast, 'error').mockImplementation(() => {})
      mockGraphqlServer.use(
        graphql.query('MessageThreadQuery', () => HttpResponse.json({
          data: { messageThread: { id: '1', unreadCount: 0, participants, messages: { items: [] } } }
        }))
      )
    })
    afterEach(() => jest.restoreAllMocks())

    function renderThread () {
      const ormSession = orm.mutableSession(orm.getEmptyState())
      ormSession.Me.create({ id: '1', name: 'Test User' })
      return render(<Messages />, null, AllTheProviders({ orm: ormSession.state }, ['/messages/1']))
    }

    it('shows a notice with a new message link instead of the composer', async () => {
      participants = [me]
      const { container } = renderThread()
      expect(await screen.findByTestId('conversation-ended-notice')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Start a new message' })).toHaveAttribute('href', '/messages/new')
      expect(container.querySelector('textarea')).toBeNull()
    })

    it('reports a failed send, then shows the notice if everyone has left', async () => {
      participants = [me, ana]
      mockGraphqlServer.use(
        graphql.mutation('CreateMessageMutation', () => HttpResponse.json({
          data: { createMessage: null },
          errors: [{ message: 'cannot send a message to this thread' }]
        }))
      )
      const { container } = renderThread()
      await screen.findAllByText('Ana')
      expect(screen.queryByTestId('conversation-ended-notice')).not.toBeInTheDocument()

      participants = [me]
      const textarea = container.querySelector('textarea')
      fireEvent.change(textarea, { target: { value: 'Are you there?' } })
      fireEvent.submit(textarea.closest('form'))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Your message could not be sent. Please try again.'))
      expect(await screen.findByTestId('conversation-ended-notice')).toBeInTheDocument()
    })
  })

  describe('starting a new thread', () => {
    let createMessageCalls

    beforeEach(() => {
      mockMessageThreadId = 'new'
      createMessageCalls = 0
      mockGraphqlServer.use(
        graphql.mutation('FindOrCreateThreadMutation', () => HttpResponse.json({
          data: { findOrCreateThread: null },
          errors: [{
            message: "You can't start a conversation with some of these people",
            path: ['findOrCreateThread'],
            extensions: { code: 'CANNOT_MESSAGE_PARTICIPANTS', participantIds: ['2'] }
          }]
        })),
        graphql.mutation('CreateMessageMutation', () => {
          createMessageCalls += 1
          return HttpResponse.json({ data: { createMessage: null } })
        })
      )
    })

    it('explains a rejected recipient and keeps the recipients and text', async () => {
      const ormSession = orm.mutableSession(orm.getEmptyState())
      ormSession.Me.create({ id: '1', name: 'Test User' })
      ormSession.Person.create({ id: '2', name: 'Bo Stranger' })
      ormSession.Group.create({ id: 'g1', name: 'My Group', members: ['2'] })
      ormSession.Membership.create({ id: 'm1', person: '1', group: 'g1' })
      const { container } = render(
        <Messages />,
        null,
        AllTheProviders({ orm: ormSession.state }, ['/messages/new'])
      )

      fireEvent.change(await screen.findByPlaceholderText('Send a new message to...'), { target: { value: 'Bo' } })
      fireEvent.click(await screen.findByText('Bo Stranger'))
      const textarea = container.querySelector('textarea')
      fireEvent.change(textarea, { target: { value: 'Hello there' } })
      fireEvent.submit(textarea.closest('form'))

      const alert = await screen.findByTestId('new-thread-error')
      expect(alert.textContent).toMatch(/You can't start a conversation with/)
      expect(alert.textContent).toMatch(/Bo Stranger/)
      expect(textarea.value).toBe('Hello there')
      expect(screen.getByText('Bo Stranger')).toBeInTheDocument()
      expect(createMessageCalls).toBe(0)
    })

    it('searches my groups and my connections for the typed name', async () => {
      const peopleSearches = []
      const connectionSearches = []
      mockGraphqlServer.use(
        graphql.query('PeopleQuery', ({ variables }) => {
          peopleSearches.push(variables)
          return HttpResponse.json({ data: { groups: { items: [] } } })
        }),
        graphql.query('RecentContactsQuery', ({ variables }) => {
          connectionSearches.push(variables)
          return HttpResponse.json({ data: { connections: { items: [] } } })
        })
      )
      const ormSession = orm.mutableSession(orm.getEmptyState())
      ormSession.Me.create({ id: '1', name: 'Test User' })
      ormSession.Group.create({ id: 'g1', name: 'My Group' })
      ormSession.Membership.create({ id: 'm1', person: '1', group: 'g1' })
      render(
        <Messages />,
        null,
        AllTheProviders({ orm: ormSession.state }, ['/messages/new'])
      )

      fireEvent.change(await screen.findByPlaceholderText('Send a new message to...'), { target: { value: 'Bo' } })

      await waitFor(() => expect(peopleSearches.some(v => v.autocomplete === 'Bo')).toBe(true))
      expect(peopleSearches.find(v => v.autocomplete === 'Bo').groupIds).toEqual(['g1'])
      await waitFor(() => expect(connectionSearches.some(v => v.autocomplete === 'Bo')).toBe(true))
    })
  })

  describe('refreshing the open thread', () => {
    // Move the clock past the refresh throttle without faking timers (msw needs real ones)
    let clockOffset
    beforeEach(() => {
      clockOffset = 0
      const realNow = Date.now.bind(Date)
      jest.spyOn(Date, 'now').mockImplementation(() => realNow() + clockOffset)
    })
    afterEach(() => {
      jest.restoreAllMocks()
      delete document.visibilityState
    })
    const pastThrottle = () => { clockOffset += 5000 }
    const returnToApp = () => act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
    })

    function renderMessages (path, extra = null) {
      const ormSession = orm.mutableSession(orm.getEmptyState())
      ormSession.Me.create({ id: '1', name: 'Test User' })
      return render(
        <><Messages />{extra}</>,
        null,
        AllTheProviders({ orm: ormSession.state }, [path])
      )
    }

    it('refetches the thread once when the app returns to the foreground', async () => {
      renderMessages('/messages/1')
      await waitFor(() => expect(threadQueryCount).toBe(1))

      pastThrottle()
      returnToApp()
      await waitFor(() => expect(threadQueryCount).toBe(2))
      // visibilitychange + focus from the same return must not fetch twice
      await act(() => new Promise(resolve => setTimeout(resolve, 50)))
      expect(threadQueryCount).toBe(2)
    })

    it('refetches the thread when navigating to the thread that is already open', async () => {
      let navigate
      const GrabNavigate = () => { navigate = useNavigate(); return null }
      renderMessages('/messages/1', <GrabNavigate />)
      await waitFor(() => expect(threadQueryCount).toBe(1))

      pastThrottle()
      act(() => navigate('/messages/1'))
      await waitFor(() => expect(threadQueryCount).toBe(2))
    })

    it('does not fetch a thread for the new-message composer', async () => {
      mockMessageThreadId = 'new'
      renderMessages('/messages/new')
      pastThrottle()
      returnToApp()
      // give any (unexpected) request time to land
      await act(() => new Promise(resolve => setTimeout(resolve, 50)))
      expect(threadQueryCount).toBe(0)
    })
  })
})
