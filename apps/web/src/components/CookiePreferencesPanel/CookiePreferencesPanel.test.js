import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import CookiePreferencesPanel from './CookiePreferencesPanel'
import { useCookieConsent } from 'contexts/CookieConsentContext'
import { getCookieConsent } from 'util/cookieConsent'

jest.mock('contexts/CookieConsentContext', () => ({
  useCookieConsent: jest.fn()
}))

jest.mock('util/cookieConsent', () => ({
  getCookieConsent: jest.fn()
}))

function renderPanel () {
  const updateCookieConsent = jest.fn().mockResolvedValue(true)
  const hidePreferences = jest.fn()
  useCookieConsent.mockReturnValue({
    showPreferencesPanel: true,
    hidePreferences,
    updateCookieConsent
  })
  render(<CookiePreferencesPanel />)
  return { updateCookieConsent, hidePreferences }
}

describe('CookiePreferencesPanel', () => {
  beforeEach(() => {
    getCookieConsent.mockReturnValue(null)
  })

  it('starts with analytics and support off', () => {
    renderPanel()
    expect(screen.getByTestId('cookie-consent-analytics-switch')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('cookie-consent-support-switch')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('cookie-consent-save')).toHaveTextContent('Accept analytics')
  })

  it('explains the session cookie and the optional cookies', () => {
    renderPanel()
    expect(screen.getByText(/The use of the session cookie is essential to Hylo knowing that you are logged in\./)).toBeInTheDocument()
  })

  it('styles both buttons the same so neither is favored', () => {
    renderPanel()
    expect(screen.getByTestId('cookie-consent-save').className)
      .toBe(screen.getByTestId('cookie-consent-reject').className)
  })

  it('shows the saved choice when one exists', () => {
    getCookieConsent.mockReturnValue({ analytics: false, support: true })
    renderPanel()
    expect(screen.getByTestId('cookie-consent-analytics-switch')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('cookie-consent-support-switch')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('cookie-consent-save')).toHaveTextContent('Save and Continue')
  })

  it('opens only the explanation whose info button was clicked', () => {
    renderPanel()
    expect(screen.queryByTestId('cookie-consent-analytics-text')).not.toBeInTheDocument()
    expect(screen.queryByTestId('cookie-consent-support-text')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('cookie-consent-analytics-info'))
    expect(screen.getByTestId('cookie-consent-analytics-text')).toBeInTheDocument()
    expect(screen.queryByTestId('cookie-consent-support-text')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Click here' })).toHaveAttribute('href', 'https://hylo.com/privacy')

    fireEvent.click(screen.getByTestId('cookie-consent-support-info'))
    expect(screen.queryByTestId('cookie-consent-analytics-text')).not.toBeInTheDocument()
    expect(screen.getByTestId('cookie-consent-support-text')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('cookie-consent-support-info'))
    expect(screen.queryByTestId('cookie-consent-support-text')).not.toBeInTheDocument()
  })

  it('accepts analytics only when nothing is switched on', async () => {
    const { updateCookieConsent, hidePreferences } = renderPanel()
    fireEvent.click(screen.getByTestId('cookie-consent-save'))
    await waitFor(() => expect(hidePreferences).toHaveBeenCalled())
    expect(updateCookieConsent).toHaveBeenCalledWith({ analytics: true, support: false })
  })

  it('saves exactly the switches once one is turned on', async () => {
    const { updateCookieConsent } = renderPanel()
    fireEvent.click(screen.getByTestId('cookie-consent-support-switch'))
    expect(screen.getByTestId('cookie-consent-save')).toHaveTextContent('Save and Continue')
    fireEvent.click(screen.getByTestId('cookie-consent-save'))
    await waitFor(() => expect(updateCookieConsent).toHaveBeenCalledWith({ analytics: false, support: true }))
  })

  it('rejects both with Reject Non-Essential', async () => {
    const { updateCookieConsent } = renderPanel()
    fireEvent.click(screen.getByTestId('cookie-consent-analytics-switch'))
    fireEvent.click(screen.getByTestId('cookie-consent-reject'))
    await waitFor(() => expect(updateCookieConsent).toHaveBeenCalledWith({ analytics: false, support: false }))
  })
})
