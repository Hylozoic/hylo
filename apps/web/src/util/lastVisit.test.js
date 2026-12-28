import { renderHook } from '@testing-library/react'
import { getLastVisit, markSeen, useLastVisitTracker } from './lastVisit'

const LAST_SEEN = 'hylo-last-seen:1'

describe('lastVisit', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  afterEach(() => jest.restoreAllMocks())

  it('has no last visit the first time, also after being marked as seen', () => {
    expect(getLastVisit('1')).toBeNull()
    markSeen('1')
    expect(getLastVisit('1')).toBeNull()
  })

  it('keeps the last visit for the whole tab session and uses the newer time in the next tab', () => {
    window.localStorage.setItem(LAST_SEEN, '1000')
    jest.spyOn(Date, 'now').mockReturnValue(5000)
    markSeen('1')
    expect(getLastVisit('1')).toBe(1000)

    window.sessionStorage.clear()
    expect(getLastVisit('1')).toBe(5000)
  })

  it('is kept per person', () => {
    window.localStorage.setItem(LAST_SEEN, '1000')
    expect(getLastVisit('2')).toBeNull()
    expect(getLastVisit(undefined)).toBeNull()
  })

  it('is null and does not throw when storage is not available', () => {
    jest.spyOn(window.Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    const setItem = jest.spyOn(window.Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    expect(() => markSeen('1')).not.toThrow()
    expect(setItem).toHaveBeenCalled()
    expect(getLastVisit('1')).toBeNull()
  })

  it('records the time at the start and when the tab is hidden', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000)
    const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    renderHook(() => useLastVisitTracker('1'))
    expect(window.localStorage.getItem(LAST_SEEN)).toBe('1000')

    now.mockReturnValue(2000)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(window.localStorage.getItem(LAST_SEEN)).toBe('1000')

    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(window.localStorage.getItem(LAST_SEEN)).toBe('2000')
  })
})
