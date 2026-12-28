import { BLOCK_USER, RESET_STORE, UNBLOCK_USER } from '../constants'
import userBlockingMiddleware from './userBlockingMiddleware'

describe('userBlockingMiddleware', () => {
  function run (action) {
    const store = { dispatch: jest.fn() }
    const next = jest.fn(a => a)
    expect(userBlockingMiddleware(store)(next)(action)).toBe(action)
    return store.dispatch.mock.calls.map(([dispatched]) => dispatched.type)
  }

  it('reloads the store after blocking or unblocking someone', () => {
    expect(run({ type: BLOCK_USER, payload: {} })).toContain(RESET_STORE)
    expect(run({ type: UNBLOCK_USER, payload: {} })).toContain(RESET_STORE)
  })

  it('keeps the store when blocking failed', () => {
    expect(run({ type: BLOCK_USER, error: true, payload: new Error('nope') })).toEqual([])
  })
})
