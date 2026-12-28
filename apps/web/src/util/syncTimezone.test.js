import syncTimezone from './syncTimezone'

describe('syncTimezone', () => {
  const me = timezone => ({ id: '1', settings: { timezone } })
  const accept = action => Promise.resolve({
    payload: { data: { updateMe: { id: '1', settings: action.graphql.variables.changes.settings } } }
  })

  beforeEach(() => {
    window.localStorage.clear()
    jest.spyOn(Intl, 'DateTimeFormat').mockReturnValue({ resolvedOptions: () => ({ timeZone: 'Asia/Kolkata' }) })
  })

  afterEach(() => jest.restoreAllMocks())

  it('saves only the time zone when none is saved or it changed', async () => {
    const dispatch = jest.fn(accept)
    await syncTimezone(dispatch, me(null))
    await syncTimezone(dispatch, me('Europe/Berlin'))
    expect(dispatch).toHaveBeenCalledTimes(2)
    expect(dispatch.mock.calls[0][0].graphql.variables).toEqual({ changes: { settings: { timezone: 'Asia/Kolkata' } } })
  })

  it('does nothing when the time zone is already saved, unknown, or nobody is logged in', async () => {
    const dispatch = jest.fn(accept)
    await syncTimezone(dispatch, me('Asia/Kolkata'))
    await syncTimezone(dispatch, null)
    Intl.DateTimeFormat.mockReturnValue({ resolvedOptions: () => ({ timeZone: undefined }) })
    await syncTimezone(dispatch, me(null))
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('does not send a value the server ignored again', async () => {
    const dispatch = jest.fn(() => Promise.resolve({ payload: { data: { updateMe: me(null) } } }))
    await syncTimezone(dispatch, me(null))
    await syncTimezone(dispatch, me(null))
    expect(dispatch).toHaveBeenCalledTimes(1)
  })

  it('tries again on the next load after a failed save', async () => {
    const dispatch = jest.fn(() => Promise.reject(new Error('offline')))
    await syncTimezone(dispatch, me(null))
    await syncTimezone(dispatch, me(null))
    expect(dispatch).toHaveBeenCalledTimes(2)
  })
})
