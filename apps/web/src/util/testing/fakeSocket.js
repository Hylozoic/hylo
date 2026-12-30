import { getSocket, setSocket } from 'client/websockets.js'

/**
 * A stand-in for the sails.io socket (client/websockets.js) that records its
 * listeners, so a test can send server events through it:
 *
 *   const socket = fakeSocket()
 *   socket.emit('aiJobUpdated', { id: 'job-1', status: 'done', result })
 *
 * Pass it where code takes a socket, or call withFakeSocket() in a describe
 * block to make it the app's socket for each test.
 */
export default function fakeSocket () {
  const handlers = {}
  return {
    on: (event, handler) => { handlers[event] = [...(handlers[event] || []), handler] },
    off: (event, handler) => { handlers[event] = (handlers[event] || []).filter(h => h !== handler) },
    get: () => {},
    post: () => {},
    emit: (event, data) => (handlers[event] || []).forEach(h => h(data)),
    listenerCount: event => event
      ? (handlers[event] || []).length
      : Object.values(handlers).reduce((count, list) => count + list.length, 0)
  }
}

/** Makes a fresh fakeSocket the app's socket for each test; returns a getter for it. */
export function withFakeSocket () {
  let realSocket, socket
  beforeEach(() => {
    realSocket = getSocket()
    socket = fakeSocket()
    setSocket(socket)
  })
  afterEach(() => setSocket(realSocket))
  return () => socket
}
