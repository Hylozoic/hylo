import { renderHook, waitFor } from '@testing-library/react'
import { AnalyticsEvents } from '@hylo/shared'
import useFinishInviteSignup from './useFinishInviteSignup'

const mockDispatch = jest.fn()
jest.mock('react-redux', () => ({ ...jest.requireActual('react-redux'), useDispatch: () => mockDispatch }))
jest.mock('store/actions/trackAnalyticsEvent', () => eventName => ({ type: 'TRACK', eventName }))
jest.mock('store/actions/updateUserSettings', () => changes => ({ type: 'UPDATE_SETTINGS', changes }))

const invited = { signupInProgress: true, returnToPath: '/groups/garden/about?token=abc', ready: true }

const serverAnswers = answer => mockDispatch.mockImplementation(action => action.type === 'UPDATE_SETTINGS' ? answer() : action)
const tracked = () => mockDispatch.mock.calls.map(([action]) => action).filter(action => action.type === 'TRACK')

describe('useFinishInviteSignup', () => {
  beforeEach(() => mockDispatch.mockReset())

  it('completes signup once, and waits for the server to confirm', async () => {
    let confirm
    serverAnswers(() => new Promise(resolve => { confirm = resolve }))
    const { result, rerender } = renderHook(() => useFinishInviteSignup(invited))
    expect(result.current).toEqual({ finishing: true, finished: false })
    rerender()
    confirm({})
    await waitFor(() => expect(result.current).toEqual({ finishing: false, finished: true }))
    expect(mockDispatch.mock.calls[0][0].changes).toEqual({ settings: { signupInProgress: false, profileNudge: 'pending' } })
    expect(mockDispatch.mock.calls.filter(([action]) => action.type === 'UPDATE_SETTINGS')).toHaveLength(1)
    expect(tracked()).toEqual([{ type: 'TRACK', eventName: AnalyticsEvents.SIGNUP_COMPLETE }])
  })

  it.each([
    ['is rejected', () => Promise.reject(new Error('offline'))],
    ['returns an error', () => Promise.resolve({ error: true, payload: new Error('no') })]
  ])('leaves the person to the usual welcome steps when the update %s', async (_, answer) => {
    serverAnswers(answer)
    const { result } = renderHook(() => useFinishInviteSignup(invited))
    await waitFor(() => expect(result.current).toEqual({ finishing: false, finished: false }))
    expect(tracked()).toEqual([])
  })

  it.each([
    ['a signup without an invitation', { ...invited, returnToPath: '/groups/garden/about' }],
    ['someone who has already signed up', { ...invited, signupInProgress: false }]
  ])('does nothing for %s', (_, state) => {
    const { result } = renderHook(() => useFinishInviteSignup(state))
    expect(result.current).toEqual({ finishing: false, finished: false })
    expect(mockDispatch).not.toHaveBeenCalled()
  })
})
