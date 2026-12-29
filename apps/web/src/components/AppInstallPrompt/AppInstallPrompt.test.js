import React from 'react'
import { useLocation } from 'react-router-dom'
import orm from 'store/models'
import { AuthSessionStatus } from 'store/reducers/authSession'
import { getCookieConsent, shouldSkipCookieConsent } from 'util/cookieConsent'
import { AllTheProviders, fireEvent, render, screen } from 'util/testing/reactTestingLibraryExtended'
import isWebView from 'util/webView'
import AppInstallPrompt, { HIDDEN_UNTIL_STORAGE_KEY } from './AppInstallPrompt'

const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36'
const ANDROID_WEBVIEW = 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const DAY_MS = 24 * 60 * 60 * 1000
const PAGE_URL = 'https://www.hylo.com/groups/garden/all'

function renderPrompt ({ userAgent = ANDROID_CHROME, path = '/groups/garden/all', signupInProgress = false, memberships = 1, pageUrl = PAGE_URL, accountAgeDays = 365 } = {}) {
  jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  const [pathname, search] = path.split('?')
  jest.mocked(useLocation).mockReturnValue({ pathname, search: search ? `?${search}` : '' })

  const session = orm.mutableSession(orm.getEmptyState())
  session.Me.create({ id: '1', name: 'Member', createdAt: new Date(Date.now() - accountAgeDays * DAY_MS).toISOString(), cookieConsentPreferences: null })
  session.Group.create({ id: '9', slug: 'garden', name: 'Garden' })
  if (memberships > 0) session.Membership.create({ id: '5', person: '1', group: '9' })
  const state = {
    orm: session.state,
    authSession: { status: AuthSessionStatus.Authenticated, emailValidated: true, hasRegistered: true, signupInProgress }
  }
  return render(<AppInstallPrompt pageUrl={pageUrl} />, { wrapper: AllTheProviders(state) })
}

const prompt = () => screen.queryByTestId('app-install-prompt')

beforeEach(() => {
  window.localStorage.removeItem(HIDDEN_UNTIL_STORAGE_KEY)
})

afterEach(() => {
  jest.restoreAllMocks()
  jest.mocked(isWebView).mockReturnValue(false)
  jest.mocked(shouldSkipCookieConsent).mockReturnValue(true)
  jest.mocked(getCookieConsent).mockReturnValue(null)
})

describe('when it shows', () => {
  it.each([
    '/groups/garden/all', '/groups/garden/chat', '/all/all', '/groups/welcome/all', '/groups/join', '/post/1'
  ])('shows on %s in an Android browser', path => {
    renderPrompt({ path })
    expect(prompt()).toBeInTheDocument()
  })

  it.each([
    '/signup/finish', '/welcome/upload-photo', '/groups/garden/welcome', '/groups/garden/spaces/shed/welcome',
    '/groups/garden/join/code', '/invite/code', '/view/code', '/h/use-invitation?token=abc', '/h/invitation',
    '/groups/garden/about?accessCode=abc', '/groups/garden/about?token=abc', '/messages', '/messages/12'
  ])('stays away from %s', path => {
    renderPrompt({ path })
    expect(prompt()).not.toBeInTheDocument()
  })

  it.each([['an iPhone', IPHONE], ['a WebView in another app', ANDROID_WEBVIEW]])('does not show in %s', (_, userAgent) => {
    renderPrompt({ userAgent })
    expect(prompt()).not.toBeInTheDocument()
  })

  it('does not show inside the Hylo app', () => {
    jest.mocked(isWebView).mockReturnValue(true)
    renderPrompt()
    expect(prompt()).not.toBeInTheDocument()
  })

  it('does not show before signup is finished, or to someone in no groups', () => {
    renderPrompt({ signupInProgress: true })
    renderPrompt({ memberships: 0 })
    expect(prompt()).not.toBeInTheDocument()
  })

  it('waits until the cookie banner is answered', () => {
    jest.mocked(shouldSkipCookieConsent).mockReturnValue(false)
    renderPrompt()
    expect(prompt()).not.toBeInTheDocument()
  })
})

describe('actions', () => {
  it('links to this page in the app and to the Play Store', () => {
    renderPrompt()
    expect(screen.getByRole('link', { name: 'Open in app' }).getAttribute('href'))
      .toMatch(/^intent:\/\/www\.hylo\.com\/groups\/garden\/all#Intent;scheme=https;package=com\.hylo\.hyloandroid;/)
    expect(screen.getByRole('link', { name: 'Install' }))
      .toHaveAttribute('href', 'https://play.google.com/store/apps/details?id=com.hylo.hyloandroid')
  })

  it('only offers Install on a host the app does not handle', () => {
    renderPrompt({ pageUrl: 'http://localhost:3000/groups/garden/all' })
    expect(screen.queryByRole('link', { name: 'Open in app' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Install' })).toBeInTheDocument()
  })

  it.each([['link', 'Open in app'], ['link', 'Install'], ['button', 'Dismiss']])('closes and stays closed on the %s "%s"', (role, name) => {
    const { unmount } = renderPrompt()
    const control = screen.getByRole(role, { name })
    control.addEventListener('click', e => e.preventDefault()) // jsdom can't navigate
    fireEvent.click(control)
    expect(prompt()).not.toBeInTheDocument()

    unmount()
    renderPrompt()
    expect(prompt()).not.toBeInTheDocument()
  })

  it.each([['reading and writing', ['getItem', 'setItem']], ['writing', ['setItem']]])('closes for the visit when %s storage is refused', (_, methods) => {
    const refused = methods.map(method =>
      jest.spyOn(window.Storage.prototype, method).mockImplementation(() => { throw new Error('refused') }))
    renderPrompt()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(refused[0]).toHaveBeenCalled()
    expect(prompt()).not.toBeInTheDocument()
  })
})

describe('when it comes back', () => {
  const start = Date.parse('2026-06-01T12:00:00.000Z')
  let now

  beforeEach(() => {
    now = start
    jest.spyOn(Date, 'now').mockImplementation(() => now)
  })

  // Opens Hylo this many days after the start, with an account this old at the start
  const visit = (day, accountAgeAtStart) => {
    now = start + day * DAY_MS
    return renderPrompt({ accountAgeDays: accountAgeAtStart + day })
  }

  const expectShown = (day, accountAgeAtStart, shown) => {
    const { unmount } = visit(day, accountAgeAtStart)
    expect(!!prompt()).toBe(shown)
    unmount()
  }

  const dismiss = (day, accountAgeAtStart) => {
    const { unmount } = visit(day, accountAgeAtStart)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    unmount()
  }

  it('returns to a new account after 7 days, then every 90 days', () => {
    dismiss(0, 1)
    expectShown(6.9, 1, false)
    dismiss(7.1, 1) // still a new account, but not the first time
    expectShown(97, 1, false)
    dismiss(97.2, 1)
    expectShown(187.1, 1, false)
    expectShown(187.3, 1, true)
  })

  it('returns to an older account after 90 days', () => {
    dismiss(0, 31)
    expectShown(7.1, 31, false)
    expectShown(89.9, 31, false)
    expectShown(90.1, 31, true)
  })

  it('shows when the saved date is unreadable', () => {
    window.localStorage.setItem(HIDDEN_UNTIL_STORAGE_KEY, 'nonsense')
    expectShown(0, 31, true)
  })
})
