import { BLOCK_USER, CHECK_LOGIN, RESET_STORE, UNBLOCK_USER } from '../constants'
import userBlockingMiddleware from './userBlockingMiddleware'

describe('userBlockingMiddleware', () => {
  function run (action) {
    const store = { dispatch: jest.fn(() => Promise.resolve()) }
    const next = jest.fn(a => a)
    expect(userBlockingMiddleware(store)(next)(action)).toBe(action)
    return store.dispatch.mock.calls.map(([dispatched]) => dispatched.type)
  }

  it('empties the store and checks the session again after blocking or unblocking someone', () => {
    expect(run({ type: BLOCK_USER, payload: {} })).toEqual([RESET_STORE, CHECK_LOGIN])
    expect(run({ type: UNBLOCK_USER, payload: {} })).toEqual([RESET_STORE, CHECK_LOGIN])
  })

  it('keeps the store when blocking failed', () => {
    expect(run({ type: BLOCK_USER, error: true, payload: new Error('nope') })).toEqual([])
  })
})
