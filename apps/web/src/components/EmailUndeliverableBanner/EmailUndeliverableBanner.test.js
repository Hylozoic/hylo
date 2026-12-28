import React from 'react'
import orm from 'store/models'
import { AllTheProviders, fireEvent, render, screen } from 'util/testing/reactTestingLibraryExtended'
import EmailUndeliverableBanner from './index'

function renderBanner (me) {
  const session = orm.mutableSession(orm.getEmptyState())
  session.Me.create({ name: 'Ana', ...me })
  return render(<EmailUndeliverableBanner />, { wrapper: AllTheProviders({ orm: session.state }) })
}

const banner = () => screen.queryByTestId('email-undeliverable-banner')

describe('EmailUndeliverableBanner', () => {
  beforeEach(() => window.sessionStorage.clear())

  it('links to the account settings while the address is undeliverable', () => {
    renderBanner({ id: '1', emailUndeliverable: true })
    expect(banner()).toHaveTextContent("We can't deliver email to your address.")
    expect(screen.getByRole('link')).toHaveAttribute('href', '/my/account')
  })

  it('is not shown for a working address', () => {
    renderBanner({ id: '1', emailUndeliverable: false })
    expect(banner()).not.toBeInTheDocument()
  })

  it('stays dismissed for the rest of the tab session, for that person only', () => {
    const { unmount } = renderBanner({ id: '1', emailUndeliverable: true })
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(banner()).not.toBeInTheDocument()
    unmount()

    const again = renderBanner({ id: '1', emailUndeliverable: true })
    expect(banner()).not.toBeInTheDocument()
    again.unmount()

    renderBanner({ id: '2', emailUndeliverable: true })
    expect(banner()).toBeInTheDocument()
  })
})
