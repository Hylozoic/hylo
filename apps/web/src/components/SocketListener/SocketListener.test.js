import React from 'react'
import { Provider } from 'react-redux'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { act, generateStore, render, AllTheProviders } from 'util/testing/reactTestingLibraryExtended'
import orm from 'store/models'
import errorReporter from 'client/errorReporter'
import SocketListener from './SocketListener'
import { getSocket, setSocket } from 'client/websockets'
import { refreshBadgeCounts } from 'util/badgeRefresh'

jest.mock('util/badgeRefresh', () => ({
  refreshBadgeCounts: jest.fn()
}))

jest.mock('client/errorReporter', () => ({
  __esModule: true,
  default: { error: jest.fn(), configure: jest.fn() },
  addBreadcrumb: jest.fn(),
  SENTRY_DEBUG: false
}))

jest.mock('sonner', () => ({ ...jest.requireActual('sonner'), toast: jest.fn() }))

let realSocket, mockSocket, listens

beforeEach(() => {
  realSocket = getSocket()
  listens = []
  mockSocket = {
    post: jest.fn(),
    listens: [],
    on: jest.fn(function () {
      listens.push(Array.prototype.slice.call(arguments))
    }),
    off: jest.fn()
  }
  setSocket(mockSocket)
  errorReporter.error.mockClear()
})

afterEach(() => {
  setSocket(realSocket)
})

it.skip('sets up event handlers and subscribes', () => {
  const mockHandlers = {
    receiveComment: jest.fn(),
    receiveMessage: jest.fn(),
    receiveNotification: jest.fn(),
    receivePost: jest.fn(),
    receiveThread: jest.fn(),
    addUserTyping: jest.fn(),
    clearUserTyping: jest.fn()
  }

  render(<SocketListener {...mockHandlers} />)

  // Check if all event handlers are set up
  const expectedHandlers = [
    'commentAdded',
    'messageAdded',
    'newNotification',
    'newPost',
    'newThread',
    'userTyping'
  ]

  expectedHandlers.forEach(handlerName => {
    const listen = listens.find(x => x[0] === handlerName)
    expect(listen).toBeTruthy()
    expect(typeof listen[1]).toEqual('function')
  })

  // Check if the component subscribes to the socket
  expect(mockSocket.post).toHaveBeenCalledWith(
    `${process.env.VITE_SOCKET_HOST}/noo/user/subscribe`,
    expect.any(Function)
  )
})

it.skip('unsubscribes and removes event handlers on unmount', () => {
  const { unmount } = render(<SocketListener />)

  unmount()

  expect(mockSocket.post).toHaveBeenCalledWith(
    `${process.env.VITE_SOCKET_HOST}/noo/user/unsubscribe`
  )

  // Check if all event handlers are removed
  const expectedHandlers = [
    'commentAdded',
    'messageAdded',
    'newNotification',
    'newPost',
    'newThread',
    'userTyping'
  ]

  expectedHandlers.forEach(handlerName => {
    expect(mockSocket.off).toHaveBeenCalledWith(handlerName, expect.any(Function))
  })
})

const subscribeUrl = `${process.env.VITE_SOCKET_HOST}/noo/user/subscribe`
const unsubscribeUrl = `${process.env.VITE_SOCKET_HOST}/noo/user/unsubscribe`
const postsTo = url => mockSocket.post.mock.calls.filter(([u]) => u === url)

const loggedIn = () => {
  const session = orm.mutableSession(orm.getEmptyState())
  session.Me.create({ id: '1', name: 'Me' })
  return AllTheProviders({ orm: session.state })
}

it('does not subscribe a logged-out visitor to the user room', () => {
  const { unmount } = render(<SocketListener />)
  unmount()
  expect(postsTo(subscribeUrl)).toHaveLength(0)
  expect(postsTo(unsubscribeUrl)).toHaveLength(0)
  expect(listens.find(([event]) => event === 'connect')).toBeUndefined()
})

it('subscribes a logged-in user and re-subscribes on connect', () => {
  const { unmount } = render(<SocketListener />, {}, loggedIn())
  expect(postsTo(subscribeUrl)).toHaveLength(1)
  expect(listens.find(([event]) => event === 'connect')).toBeTruthy()
  unmount()
  expect(postsTo(unsubscribeUrl)).toHaveLength(1)
})

it('reports only unexpected subscribe failures', () => {
  render(<SocketListener />, {}, loggedIn())
  const respond = postsTo(subscribeUrl)[0][1]
  respond(new Error('The socket disconnected before the request completed.'), { body: null, statusCode: 0, headers: {} })
  expect(errorReporter.error).not.toHaveBeenCalled()
  respond('Unauthorized', { statusCode: 401 })
  expect(errorReporter.error).toHaveBeenCalledWith(
    'Failed to connect SocketListener: Unauthorized (status 401)',
    { statusCode: 401, body: 'Unauthorized' }
  )
})

describe('on socket reconnect', () => {
  let handlersByEvent

  beforeEach(() => {
    handlersByEvent = {}
    setSocket({
      post: jest.fn(),
      on: jest.fn((event, handler) => { handlersByEvent[event] = handler }),
      off: jest.fn()
    })
    refreshBadgeCounts.mockClear()
  })

  it('refetches the badge counts that pushes would have updated', () => {
    render(<SocketListener />, {}, loggedIn())

    handlersByEvent.reconnect()

    expect(refreshBadgeCounts).toHaveBeenCalledTimes(1)
    expect(getSocket().post).toHaveBeenCalledWith(expect.stringContaining('/noo/user/subscribe'), expect.any(Function))
  })

  it('does not refetch on the first connect', () => {
    render(<SocketListener />, {}, loggedIn())

    handlersByEvent.connect()

    expect(refreshBadgeCounts).not.toHaveBeenCalled()
  })
})

describe('toasts', () => {
  let socketHandlers

  const ormState = () => {
    const session = orm.mutableSession(orm.getEmptyState())
    session.Me.create({ id: '1', newNotificationCount: 0, unseenThreadCount: 0 })
    session.Person.create({ id: '3', name: 'Sam', avatarUrl: 'https://example.com/sam.png' })
    session.MessageThread.create({ id: '9', isMuted: true })
    return { orm: session.state }
  }

  // useLocation is mocked for every test (config/jest/beforeTestEnvSetup.js)
  const renderAt = pathname => {
    useLocation.mockReturnValue({ pathname, search: '' })
    return render(<SocketListener />, {}, AllTheProviders(ormState()))
  }

  const receive = (event, data) => act(() => { socketHandlers[event](data) })

  const notification = (action, activity = {}) => ({
    id: '99',
    activity: {
      id: '12',
      action,
      actor: { id: '3', name: 'Sam', avatarUrl: null },
      comment: { id: '8', text: '<p>Count me in</p>' },
      group: { id: '2', name: 'Garden', slug: 'garden' },
      meta: { reasons: [action] },
      post: { id: '5', title: 'Garden day', details: '', topics: [], type: 'discussion' },
      ...activity
    }
  })

  const message = (attrs = {}) => ({
    id: '40',
    createdAt: new Date().toString(),
    creator: '3',
    messageThread: '7',
    text: '<p>Are you coming?</p>',
    attachments: [],
    isMuted: false,
    ...attrs
  })

  const titleHTML = () => toast.mock.calls[0][0].props.dangerouslySetInnerHTML.__html

  beforeEach(() => {
    socketHandlers = {}
    toast.mockClear()
    setSocket({
      post: jest.fn(),
      on: jest.fn((event, handler) => { socketHandlers[event] = handler }),
      off: jest.fn()
    })
  })

  afterEach(() => {
    delete window.electron
    useLocation.mockReturnValue({ pathname: '', search: '' })
  })

  it.each([
    ['a mention in a post', notification('mention'), '<strong>Sam</strong> mentioned you'],
    ['a mention in a comment', notification('commentMention'), '<strong>Sam</strong> mentioned you in a comment on <strong>Garden day</strong>'],
    ['a reply to the member', notification('newComment', { replyToYou: true }), 'New comment on "<strong>Garden day</strong>" in Garden'],
    ['an approved join request', notification('approvedJoinRequest'), 'Join Request Approved']
  ])('shows one for %s', (_, data, title) => {
    renderAt('/my/posts')
    receive('newNotification', data)
    expect(toast).toHaveBeenCalledTimes(1)
    expect(titleHTML()).toBe(title)
    expect(toast.mock.calls[0][1].action.label).toBe('View')
  })

  it.each(['newPost', 'chat', 'newComment', 'announcement'])('shows none for %s', action => {
    renderAt('/my/posts')
    receive('newNotification', notification(action))
    expect(toast).not.toHaveBeenCalled()
  })

  it.each([
    ['post', '/groups/garden/stream/post/5', notification('mention')],
    ['post in another view', '/all/post/5', notification('newComment', { replyToYou: true })],
    ['group', '/groups/garden', notification('approvedJoinRequest')],
    ['chat room', '/groups/garden/chat', notification('mention', { post: { id: '5', type: 'chat', topics: [] } })],
    ["space's chat room", '/groups/garden/spaces/tools/chat', notification('mention', {
      group: { id: '4', name: 'Tools', slug: 'garden-tools', type: 'space', parentId: '2', parentGroup: { id: '2', slug: 'garden' } },
      post: { id: '5', type: 'chat', topics: [] }
    })]
  ])('shows none on the %s it points to', (_, pathname, data) => {
    renderAt(pathname)
    receive('newNotification', data)
    expect(toast).not.toHaveBeenCalled()
  })

  it('escapes names, which are user input', () => {
    renderAt('/my/posts')
    receive('newNotification', notification('mention', { actor: { id: '3', name: '<img src=x>' } }))
    expect(titleHTML()).toBe('<strong>&lt;img src=x&gt;</strong> mentioned you')
  })

  it('shows one for a direct message', () => {
    renderAt('/my/posts')
    receive('messageAdded', message())
    expect(toast).toHaveBeenCalledWith('Sam sent you a message', expect.objectContaining({ description: 'Are you coming?' }))
  })

  it('shows one for the first message of a new thread', () => {
    renderAt('/my/posts')
    const now = new Date().toString()
    receive('newThread', {
      id: '11',
      createdAt: now,
      updatedAt: now,
      participants: [{ id: '1', name: 'Me' }, { id: '6', name: 'Ada' }],
      messages: [message({ creator: '6', messageThread: '11' })]
    })
    expect(toast).toHaveBeenCalledWith('Ada sent you a message', expect.anything())
  })

  it('shows none for a message in the open thread or a muted one', () => {
    renderAt('/messages/7')
    receive('messageAdded', message())
    receive('messageAdded', message({ messageThread: '8', isMuted: true }))
    receive('messageAdded', message({ messageThread: '9' }))
    expect(toast).not.toHaveBeenCalled()
  })

  it('shows only messages in the desktop app, which has system notifications for the rest', () => {
    window.electron = { setBadgeCount: jest.fn(), showNotification: jest.fn() }
    renderAt('/my/posts')
    receive('newNotification', notification('mention'))
    expect(toast).not.toHaveBeenCalled()
    receive('messageAdded', message())
    expect(toast).toHaveBeenCalledTimes(1)
  })

  it('uses the new language after a change, without subscribing to the socket again', () => {
    const useTranslation = jest.spyOn(require('react-i18next'), 'useTranslation')
    // AllTheProviders makes a new store on every render, which would reconnect the socket
    const store = generateStore(ormState())
    const wrapper = ({ children }) => <Provider store={store}><MemoryRouter>{children}</MemoryRouter></Provider>
    useLocation.mockReturnValue({ pathname: '/my/posts', search: '' })
    try {
      const { rerender } = render(<SocketListener />, { wrapper })
      const socket = getSocket()
      const subscriptions = socket.post.mock.calls.length

      const t = key => `de: ${key}`
      useTranslation.mockReturnValue({ t })
      rerender(<SocketListener />)
      receive('messageAdded', message())

      expect(toast).toHaveBeenCalledWith('de: {{name}} sent you a message', expect.anything())
      expect(socket.off).not.toHaveBeenCalled()
      expect(socket.post).toHaveBeenCalledTimes(subscriptions)
    } finally {
      useTranslation.mockRestore()
    }
  })
})
