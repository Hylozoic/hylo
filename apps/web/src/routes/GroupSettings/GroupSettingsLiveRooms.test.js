import React from 'react'
import GroupSettings from './GroupSettings'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'
import useIsPhoneViewport from 'hooks/useIsPhoneViewport'

// Live rooms visibility: offered wherever Hylo Pro is, and to any group with the liveAudioVideo Pro feature

// presentGroup reads the group's fields from ref, as on a redux-orm model
let mockGroup = { ref: { id: '1', slug: 'foo', name: 'Foomunity', type: null } }
const groupWith = fields => ({ ref: { ...mockGroup.ref, ...fields } })
const mockResponsibilities = [{ title: 'Administration' }]
const mockParentGroups = []

jest.mock('store/selectors/getGroupForSlug', () => () => mockGroup)
jest.mock('store/selectors/getResponsibilitiesForGroup', () => () => mockResponsibilities)
jest.mock('store/selectors/getGroupRelationships', () => ({
  ...jest.requireActual('store/selectors/getGroupRelationships'),
  getParentGroups: () => mockParentGroups
}))
jest.mock('./GroupSettings.store', () => ({
  ...jest.requireActual('./GroupSettings.store'),
  fetchGroupSettings: () => ({ type: 'FETCH_GROUP_SETTINGS_NOOP' })
}))
jest.mock('./GroupSettingsTab', () => () => 'GroupSettingsTab')
jest.mock('routes/LiveRooms', () => ({ LiveRoomsSettingsTab: () => 'LiveRoomsSettingsTab' }))
jest.mock('hooks/useIsPhoneViewport', () => jest.fn(() => false))
// Show which settings pages GroupSettings offers, and the phone menu (the '' page) on phones
jest.mock('routes/FullPageModal', () => ({ content }) => (
  <div>
    <ul data-testid='settings-pages'>
      {content.map(page => <li key={page.path}>{page.path}</li>)}
    </ul>
    {content.find(page => page.path === '')?.component}
  </div>
))

describe('GroupSettings Live rooms', () => {
  const saved = process.env.VITE_FEATURE_FLAG_HYLO_PRO
  const original = mockGroup

  afterEach(() => {
    if (saved === undefined) {
      delete process.env.VITE_FEATURE_FLAG_HYLO_PRO
    } else {
      process.env.VITE_FEATURE_FLAG_HYLO_PRO = saved
    }
    mockGroup = original
    useIsPhoneViewport.mockReturnValue(false)
  })

  const settingsPages = () => [...screen.getByTestId('settings-pages').querySelectorAll('li')].map(li => li.textContent)

  it('offers the Live rooms page wherever Hylo Pro is offered', () => {
    process.env.VITE_FEATURE_FLAG_HYLO_PRO = 'on'
    render(<GroupSettings />)
    expect(settingsPages()).toContain('rooms')
  })

  it('offers the Live rooms page to a group with the liveAudioVideo Pro feature', () => {
    process.env.VITE_FEATURE_FLAG_HYLO_PRO = 'off'
    mockGroup = groupWith({ proState: 'active', proFeatures: { liveAudioVideo: true } })
    render(<GroupSettings />)
    expect(settingsPages()).toContain('rooms')
  })

  it('has no Live rooms page for a group without it when Hylo Pro is not offered', () => {
    process.env.VITE_FEATURE_FLAG_HYLO_PRO = 'off'
    mockGroup = groupWith({ proState: 'lapsed', proFeatures: { liveAudioVideo: true } })
    render(<GroupSettings />)
    expect(settingsPages()).not.toContain('rooms')
    expect(settingsPages()).toContain('paid-content/*')
  })

  it('lists Live rooms in the phone menu for a group with the feature', () => {
    useIsPhoneViewport.mockReturnValue(true)
    process.env.VITE_FEATURE_FLAG_HYLO_PRO = 'off'
    mockGroup = groupWith({ proState: 'active', proFeatures: { liveAudioVideo: true } })
    render(<GroupSettings />)
    expect(screen.getByRole('button', { name: 'Live rooms' })).toBeInTheDocument()
  })
})
