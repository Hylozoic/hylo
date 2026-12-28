import React from 'react'
import { useLocation } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import { AllTheProviders, render, screen, within } from 'util/testing/reactTestingLibraryExtended'
import { getCookieConsent } from 'util/cookieConsent'
import * as sandbox from 'sandbox/isSandbox'
import * as navStore from 'routes/AuthLayoutRouter/AuthLayoutRouter.store'
import TopNav from '../TopNav/TopNav'
import GlobalNav from './GlobalNav'
import HelpMenu from './HelpMenu'

const mockShowIntercom = jest.fn()
jest.mock('react-use-intercom', () => ({
  useIntercom: () => ({ show: mockShowIntercom })
}))
jest.mock('driver.js', () => ({ driver: jest.fn() }))
jest.mock('./NotificationsDropdown', () => ({ __esModule: true, default: () => null }))

const ABOUT_PATH = '/groups/building-hylo/about'
const LINKS = ['Feedback & Support', 'Join Building Hylo', 'User Guide', 'Developer', 'Terms & Privacy', 'Contribute to Hylo']
const currentUser = { id: '1', settings: { toursSeen: [], alreadySeenTour: true } }

function LocationProbe () {
  const location = jest.requireActual('react-router-dom').useLocation()
  return <div data-testid='location'>{location.pathname}</div>
}

function renderAt (ui) {
  return render(<>{ui}<LocationProbe /></>, { wrapper: AllTheProviders({}, ['/my']) })
}

async function openMenu (user) {
  await user.click(screen.getByRole('button', { name: 'Help' }))
  return screen.findByRole('menu')
}

const itemNames = menu => within(menu).getAllByRole('menuitem').map(item => item.textContent)

beforeEach(() => {
  useLocation.mockReturnValue({ pathname: '/my', search: '' })
})

afterEach(() => {
  getCookieConsent.mockReturnValue(null)
  mockShowIntercom.mockClear()
  jest.restoreAllMocks()
})

describe('help menu in each layout', () => {
  it('shows the tours and every link in the side rail', async () => {
    renderAt(<GlobalNav currentUser={currentUser} />)
    const names = itemNames(await openMenu(userEvent.setup()))
    expect(names[0]).toMatch(/^Take a tour/)
    expect(names.slice(1)).toEqual(LINKS)
    expect(document.querySelectorAll('[data-tour="help"]')).toHaveLength(1)
  })

  it('shows the same links in the top bar, without tours', async () => {
    renderAt(<TopNav currentUser={currentUser} />)
    expect(itemNames(await openMenu(userEvent.setup()))).toEqual(LINKS)
    expect(document.querySelector('[data-tour="help"]')).toBeNull()
  })
})

describe('Join Building Hylo', () => {
  it('opens the About page and closes the phone navigation', async () => {
    const toggleNavMenu = jest.spyOn(navStore, 'toggleNavMenu')
    const user = userEvent.setup()
    renderAt(<HelpMenu currentUser={currentUser} />)
    await openMenu(user)

    const item = screen.getByRole('menuitem', { name: 'Join Building Hylo' })
    expect(item).toHaveAttribute('href', ABOUT_PATH)
    await user.click(item)

    expect(toggleNavMenu).toHaveBeenCalledWith(false)
    expect(screen.getByTestId('location')).toHaveTextContent(ABOUT_PATH)
  })

  it('leaves the sandbox demo, which has no such group, in a new tab', async () => {
    jest.spyOn(sandbox, 'isSandboxMode').mockReturnValue(true)
    renderAt(<HelpMenu currentUser={currentUser} />)
    await openMenu(userEvent.setup())

    const item = screen.getByRole('menuitem', { name: 'Join Building Hylo' })
    expect(item).toHaveAttribute('href', ABOUT_PATH)
    expect(item).toHaveAttribute('target', '_blank')
  })
})

describe('Feedback & Support', () => {
  async function chooseSupport (user) {
    await openMenu(user)
    await user.click(screen.getByRole('menuitem', { name: 'Feedback & Support' }))
  }

  it('opens the support chat', async () => {
    getCookieConsent.mockReturnValue({ support: true })
    renderAt(<HelpMenu currentUser={currentUser} />)
    await chooseSupport(userEvent.setup())
    expect(mockShowIntercom).toHaveBeenCalled()
    expect(screen.queryByText('Support Chat Disabled')).not.toBeInTheDocument()
  })

  it('offers Building Hylo when support cookies are off, and Enter follows the link', async () => {
    getCookieConsent.mockReturnValue({ support: false })
    const toggleNavMenu = jest.spyOn(navStore, 'toggleNavMenu')
    const user = userEvent.setup()
    renderAt(<HelpMenu currentUser={currentUser} />)
    await chooseSupport(user)

    expect(mockShowIntercom).not.toHaveBeenCalled()
    expect(screen.getByText('Support Chat Disabled')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'Join Building Hylo' })
    expect(link).toHaveAttribute('href', ABOUT_PATH)
    link.focus()
    await user.keyboard('{Enter}')

    expect(screen.getByTestId('location')).toHaveTextContent(ABOUT_PATH)
    expect(toggleNavMenu).toHaveBeenCalledWith(false)
    expect(screen.queryByText('Support Chat Disabled')).not.toBeInTheDocument()
  })
})
