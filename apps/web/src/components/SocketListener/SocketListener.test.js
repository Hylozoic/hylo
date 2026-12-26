import React from 'react'
import { render, AllTheProviders } from 'util/testing/reactTestingLibraryExtended'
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
