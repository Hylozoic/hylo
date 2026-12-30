import { renderHook, act } from '@testing-library/react'
import useGuestCheck, { GUEST_CHECK_SECONDS } from './useGuestCheck'

const mockDispatch = jest.fn()
jest.mock('react-redux', () => ({
  ...jest.requireActual('react-redux'),
  useDispatch: () => mockDispatch
}))

const answer = result => ({ payload: { data: { checkLiveRoomGuests: result } } })
// Lets the dispatched check's promise settle
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

describe('useGuestCheck', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-12-18T12:00:00Z'))
    mockDispatch.mockReset()
  })
  afterEach(() => jest.useRealTimers())

  it('asks nothing for a room on a post only members can see', async () => {
    renderHook(() => useGuestCheck('5', false))
    await settle()
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it('counts down to the moment the server gave, then asks again, which puts the guests out', async () => {
    const onClosed = jest.fn()
    const onWarning = jest.fn()
    mockDispatch.mockResolvedValue(answer({ guarded: true, memberPresent: true, closesAt: null, closed: false }))
    const { result } = renderHook(() => useGuestCheck('5', true, { isGuest: true, onClosed, onWarning }))
    await settle()
    expect(mockDispatch).toHaveBeenCalledTimes(1)
    expect(mockDispatch.mock.calls[0][0].graphql.variables).toEqual({ roomId: '5' })
    expect(result.current.secondsLeft).toBe(null)

    // The last member left: a minute to go
    mockDispatch.mockResolvedValue(answer({ guarded: true, memberPresent: false, closesAt: '2026-12-18T12:01:15Z', closed: false }))
    await act(async () => { jest.advanceTimersByTime(GUEST_CHECK_SECONDS * 1000) })
    await settle()
    expect(result.current.secondsLeft).toBe(60)
    expect(onWarning).toHaveBeenLastCalledWith(true)
    await act(async () => { jest.advanceTimersByTime(10000) })
    expect(result.current.secondsLeft).toBe(50)

    // When it runs out the server is asked again at once, and this guest is told they are out
    mockDispatch.mockResolvedValue(answer({ guarded: true, memberPresent: false, closesAt: '2026-12-18T12:01:15Z', closed: true }))
    const asked = mockDispatch.mock.calls.length
    await act(async () => { jest.advanceTimersByTime(50500) })
    await settle()
    expect(mockDispatch.mock.calls.length).toBeGreaterThan(asked)
    expect(onClosed).toHaveBeenCalled()
  })

  it('gives a member who is waiting to be let in, where guests knock, and asks more often', async () => {
    mockDispatch.mockResolvedValue(answer({ guarded: true, memberPresent: true, closesAt: null, closed: false, knock: true, knocks: [{ userId: '9', name: 'Gus Guest' }] }))
    const { result } = renderHook(() => useGuestCheck('5', true, { isGuest: false }))
    await settle()
    expect(result.current.knocks).toEqual([{ userId: '9', name: 'Gus Guest' }])
    const asked = mockDispatch.mock.calls.length
    await act(async () => { jest.advanceTimersByTime(5000) })
    await settle()
    expect(mockDispatch.mock.calls.length).toBeGreaterThan(asked)
  })

  it('stops the countdown when a member comes back', async () => {
    mockDispatch.mockResolvedValue(answer({ guarded: true, memberPresent: false, closesAt: '2026-12-18T12:00:40Z', closed: false }))
    const { result } = renderHook(() => useGuestCheck('5', true, { isGuest: false }))
    await settle()
    expect(result.current.secondsLeft).toBe(40)
    mockDispatch.mockResolvedValue(answer({ guarded: true, memberPresent: true, closesAt: null, closed: false }))
    await act(async () => { jest.advanceTimersByTime(GUEST_CHECK_SECONDS * 1000) })
    await settle()
    expect(result.current.secondsLeft).toBe(null)
  })
})
