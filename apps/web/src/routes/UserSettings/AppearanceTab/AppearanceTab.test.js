import React from 'react'
import userEvent from '@testing-library/user-event'
import orm from 'store/models'
import updateUserSettings from 'store/actions/updateUserSettings'
import { SettingsMenu } from 'routes/AuthLayoutRouter/components/GlobalNav/GlobalNav'
import { AllTheProviders, render, screen } from 'util/testing/reactTestingLibraryExtended'
import * as mobile from 'util/mobile'
import AppearanceTab from './AppearanceTab'

jest.mock('store/actions/updateUserSettings', () => jest.fn(() => ({ type: 'TEST_UPDATE_SETTINGS' })))

const PREFERENCES = ['Global Navigation', 'Group Nav Stacking', 'Group Menu Style']
const settings = { globalNavStyle: 'sidebar', stackGroups: false, groupNavStyle: 'group-default' }

function wrapper () {
  const session = orm.mutableSession(orm.getEmptyState())
  session.Me.create({ id: '1', settings })
  return AllTheProviders({ orm: session.state })
}

beforeEach(() => updateUserSettings.mockClear())
afterEach(() => jest.restoreAllMocks())

describe('Advanced in Appearance settings', () => {
  it('is closed at first, and opens and closes from the keyboard', async () => {
    const user = userEvent.setup()
    render(<AppearanceTab />, { wrapper: wrapper() })

    const toggle = screen.getByRole('button', { name: 'Advanced' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    PREFERENCES.forEach(name => expect(screen.getByText(name)).not.toBeVisible())
    expect(screen.queryByRole('button', { name: 'Topbar' })).not.toBeInTheDocument()
    expect(screen.getByText('Color Theme')).toBeVisible()

    toggle.focus()
    await user.keyboard('{Enter}')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    PREFERENCES.forEach(name => expect(screen.getByText(name)).toBeVisible())
    expect(document.getElementById(toggle.getAttribute('aria-controls'))).toContainElement(screen.getByText('Global Navigation'))

    await user.keyboard(' ')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Global Navigation')).not.toBeVisible()
  })

  it.each([
    ['Topbar', { globalNavStyle: 'tabs' }],
    ['Stacked', { stackGroups: true }],
    ['Card Menu', { groupNavStyle: 'one-column' }]
  ])('saves %s', async (label, expected) => {
    const user = userEvent.setup()
    render(<AppearanceTab />, { wrapper: wrapper() })
    await user.click(screen.getByRole('button', { name: 'Advanced' }))
    await user.click(screen.getByRole('button', { name: label }))
    expect(updateUserSettings).toHaveBeenCalledWith({ settings: expected })
  })
})

describe('Advanced in the settings dropdown', () => {
  async function openAppearance (user) {
    render(<SettingsMenu currentUser={{ id: '1', settings }} />, { wrapper: wrapper() })
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const appearance = await screen.findByRole('menuitem', { name: 'Appearance' })
    appearance.focus()
    await user.keyboard('{Enter}')
    return screen.findByRole('menuitem', { name: 'Advanced' })
  }

  it.each([
    ['desktop', false],
    ['phone', true]
  ])('is closed at first, opens from the keyboard and saves (%s)', async (name, compact) => {
    jest.spyOn(mobile, 'isCompactLayoutDevice').mockReturnValue(compact)
    const user = userEvent.setup()
    const advanced = await openAppearance(user)

    expect(advanced).toHaveAttribute('aria-expanded', 'false')
    PREFERENCES.forEach(label => expect(screen.queryByText(label)).not.toBeInTheDocument())

    advanced.focus()
    await user.keyboard('{Enter}')
    const stacking = await screen.findByRole('menuitem', { name: 'Group Nav Stacking' })
    expect(advanced).toHaveAttribute('aria-expanded', 'true')
    PREFERENCES.forEach(label => expect(screen.getByRole('menuitem', { name: label })).toBeInTheDocument())

    stacking.focus()
    await user.keyboard('{Enter}')
    const stacked = await screen.findByRole('menuitemradio', { name: 'Stacked' })
    stacked.focus()
    await user.keyboard('{Enter}')
    expect(updateUserSettings).toHaveBeenCalledWith({ settings: { stackGroups: true } })
  })
})
