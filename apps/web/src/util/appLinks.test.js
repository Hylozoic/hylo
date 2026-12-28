import { androidIntentUrl, appPageUrl, isAndroidBrowser } from './appLinks'

const INTENT_END = '#Intent;scheme=https;package=com.hylo.hyloandroid;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.hylo.hyloandroid;end'

describe('androidIntentUrl', () => {
  it.each([
    ['https://www.hylo.com/groups/garden/all?t=event', 'intent://www.hylo.com/groups/garden/all?t=event'],
    ['https://staging.hylo.com/post/1', 'intent://staging.hylo.com/post/1'],
    ['https://hylo.com/post/1#comments', 'intent://www.hylo.com/post/1'],
    ['https://www.hylo.com//example.com/x', 'intent://www.hylo.com//example.com/x'],
    ['https://www.hylo.com/a#Intent;package=com.example;end', 'intent://www.hylo.com/a'],
    ['https://www.hylo.com/a%23Intent;package=com.example;end', 'intent://www.hylo.com/a%23Intent;package=com.example;end']
  ])('opens %s in the Hylo app', (href, start) => {
    expect(androidIntentUrl(href)).toBe(start + INTENT_END)
  })

  it.each([
    'http://localhost:3000/all', 'https://hylo-web.herokuapp.com/all', 'https://www.hylo.com.example.com/all',
    'https://www.hylo.com:8443/all', 'https://www.hylo.com@example.com/all', 'about:blank', 'nonsense', undefined
  ])('has no link for %s', href => {
    expect(androidIntentUrl(href)).toBe(null)
  })
})

describe('appPageUrl', () => {
  it('keeps what chooses the page content and drops the rest of the query', () => {
    const url = appPageUrl('www.hylo.com', '/all/all?s=updated&t=event&token=a&accessCode=b&returnToUrl=%2Fjoin%2Fc&email=d%40e.org&unknown=f')
    expect(url.href).toBe('https://www.hylo.com/all/all?s=updated&t=event')
  })

  it('never takes a host from the path', () => {
    expect(appPageUrl('www.hylo.com', 'http://example.com/x').href).toBe('https://www.hylo.com/')
    expect(appPageUrl('www.hylo.com', '//example.com/x').host).toBe('www.hylo.com')
    expect(appPageUrl('www.hylo.com', '@example.com/x').host).toBe('www.hylo.com')
  })
})

describe('isAndroidBrowser', () => {
  it('is true for browsers, not for WebViews or other systems', () => {
    expect(isAndroidBrowser('Mozilla/5.0 (Android 14; Mobile; rv:126.0) Gecko/126.0 Firefox/126.0')).toBe(true)
    expect(isAndroidBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) Chrome/126.0 Mobile')).toBe(false)
    expect(isAndroidBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe(false)
    expect(isAndroidBrowser(undefined)).toBe(false)
  })
})
