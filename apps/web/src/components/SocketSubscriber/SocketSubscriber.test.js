import React from 'react'
import { render, AllTheProviders } from 'util/testing/reactTestingLibraryExtended'
import orm from 'store/models'
import errorReporter from 'client/errorReporter'
import { getSocket, setSocket } from 'client/websockets'
import SocketSubscriber from './SocketSubscriber'

jest.mock('client/errorReporter', () => ({
  __esModule: true,
  default: { error: jest.fn(), configure: jest.fn() },
  addBreadcrumb: jest.fn(),
  SENTRY_DEBUG: false
}))

let realSocket, mockSocket

beforeEach(() => {
  realSocket = getSocket()
  mockSocket = { post: jest.fn(), on: jest.fn(), off: jest.fn() }
  setSocket(mockSocket)
  errorReporter.error.mockClear()
})

afterEach(() => {
  setSocket(realSocket)
})

const loggedIn = () => {
  const session = orm.mutableSession(orm.getEmptyState())
  session.Me.create({ id: '1', name: 'Me' })
  return AllTheProviders({ orm: session.state })
}

const subscribeUrl = `${process.env.VITE_SOCKET_HOST}/noo/group/5/subscribe`
const subscribeCalls = () => mockSocket.post.mock.calls.filter(([url]) => url === subscribeUrl)

it('does not subscribe a logged-out visitor', () => {
  const { unmount } = render(<SocketSubscriber type='group' id='5' />)
  unmount()
  expect(mockSocket.post).not.toHaveBeenCalled()
  expect(mockSocket.on).not.toHaveBeenCalled()
})

it('subscribes a logged-in user and re-subscribes on connect', () => {
  render(<SocketSubscriber type='group' id='5' />, {}, loggedIn())
  expect(subscribeCalls()).toHaveLength(1)
  expect(mockSocket.on).toHaveBeenCalledWith('connect', expect.any(Function))
})

it('does not report a disconnect during subscribe', () => {
  render(<SocketSubscriber type='group' id='5' />, {}, loggedIn())
  const respond = subscribeCalls()[0][1]
  respond(new Error('The socket disconnected before the request completed.'), { body: null, statusCode: 0, headers: {} })
  expect(errorReporter.error).not.toHaveBeenCalled()
})

it('reports an unexpected subscribe failure with its status', () => {
  render(<SocketSubscriber type='group' id='5' />, {}, loggedIn())
  const respond = subscribeCalls()[0][1]
  respond('Forbidden', { statusCode: 403 })
  expect(errorReporter.error).toHaveBeenCalledWith(
    'Failed to connect SocketSubscriber(group): Forbidden (status 403)',
    { statusCode: 403, body: 'Forbidden' }
  )
})
