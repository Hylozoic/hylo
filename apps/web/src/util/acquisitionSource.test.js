import isWebView from 'util/webView'
import {
  ACQUISITION_SOURCE_KEY,
  captureAcquisitionSource,
  clearAcquisitionSource,
  getAcquisitionSource,
  markSandboxSignup
} from './acquisitionSource'

// Mocked for every test in config/jest
jest.mock('util/cookieConsent', () => jest.requireActual('util/cookieConsent'))

const visit = (path, referrer = '') => {
  const url = new URL(path, 'https://www.hylo.com')
  captureAcquisitionSource({ location: url, referrer })
}
const stored = () => JSON.parse(window.localStorage.getItem(ACQUISITION_SOURCE_KEY))
const setConsent = analytics => {
  document.cookie = `hylo_cookie_consent=${encodeURIComponent(JSON.stringify({ analytics }))}; path=/`
}

beforeEach(() => {
  window.localStorage.clear()
  document.cookie = 'hylo_cookie_consent=; path=/; max-age=0'
})

afterEach(() => jest.restoreAllMocks())

describe('captureAcquisitionSource', () => {
  it('stores the referrer host and the utm tags of the first visit', () => {
    visit('/signup?utm_source=newsletter&utm_medium=email&utm_campaign=spring&token=secret', 'https://news.example.org/story?id=5')
    expect(stored()).toEqual({ referrer: 'news.example.org', utm_source: 'newsletter', utm_medium: 'email', utm_campaign: 'spring' })
  })

  it('ignores later visits', () => {
    visit('/?utm_source=first')
    visit('/?utm_source=second&utm_campaign=other', 'https://elsewhere.example')
    expect(stored()).toEqual({ utm_source: 'first' })
  })

  it('waits for the first visit that has something to store', () => {
    visit('/signup')
    expect(stored()).toBeNull()
    visit('/signup', 'https://news.example.org/')
    expect(stored()).toEqual({ referrer: 'news.example.org' })
  })

  it("does not count Hylo's own hosts", () => {
    visit('/signup', 'https://www.hylo.com/groups/a')
    visit('/signup', 'https://hylo.com/')
    captureAcquisitionSource({ location: new URL('http://localhost:3000/signup'), referrer: 'http://localhost:3000/login' })
    expect(stored()).toBeNull()
  })

  it('cuts long tags', () => {
    visit(`/?utm_source=${'a'.repeat(500)}`)
    expect(stored().utm_source).toHaveLength(64)
  })

  it.each([
    '/groups/garden/join/secretcode', '/invite/secretcode', '/view/secretcode',
    '/h/use-invitation?token=secretcode&email=a%40b.c', '/h/invitation?token=secretcode'
  ])('stores only the channel for the invitation link %s', path => {
    visit(path)
    expect(window.localStorage.getItem(ACQUISITION_SOURCE_KEY)).toBe('{"channel":"invite"}')
  })

  it.each(['/groups/garden', '/groups/garden/about', '/groups/join', '/my/invitations', '/post/5'])('stores no channel for %s', path => {
    visit(path)
    expect(stored()).toBeNull()
  })

  it('adds a channel later without touching the first source', () => {
    visit('/?utm_source=first')
    visit('/invite/secretcode?utm_source=second')
    expect(stored()).toEqual({ utm_source: 'first', channel: 'invite' })
    markSandboxSignup()
    expect(stored().channel).toBe('invite')
  })

  it('does nothing inside the mobile app', () => {
    isWebView.mockReturnValueOnce(true)
    visit('/?utm_source=first')
    expect(stored()).toBeNull()
  })
})

it('markSandboxSignup stores the demo as the channel', () => {
  markSandboxSignup()
  expect(stored()).toEqual({ channel: 'sandbox_demo' })
})

describe('when analytics is rejected', () => {
  it('stores and sends nothing', () => {
    setConsent(false)
    visit('/invite/x?utm_source=first')
    markSandboxSignup()
    expect(stored()).toBeNull()
  })

  it('does not send a source stored earlier', () => {
    visit('/?utm_source=first')
    expect(getAcquisitionSource()).toEqual({ utm_source: 'first' })
    setConsent(false)
    expect(getAcquisitionSource()).toBeNull()
  })

  it('stores when analytics is accepted', () => {
    setConsent(true)
    visit('/?utm_source=first')
    expect(stored()).toEqual({ utm_source: 'first' })
  })
})

it('drops a stored value that is not usable', () => {
  for (const value of ['not json', '[]', '{"utm_source":{"a":1}}']) {
    window.localStorage.setItem(ACQUISITION_SOURCE_KEY, value)
    expect(getAcquisitionSource()).toBeNull()
  }
})

it('never throws when storage is blocked', () => {
  const blocked = jest.fn(() => { throw new Error('SecurityError') })
  const spy = jest.spyOn(window, 'localStorage', 'get').mockImplementation(blocked)
  expect(() => {
    visit('/invite/x?utm_source=first')
    markSandboxSignup()
    clearAcquisitionSource()
  }).not.toThrow()
  expect(getAcquisitionSource()).toBeNull()
  expect(blocked).toHaveBeenCalled()
  spy.mockRestore()
})
