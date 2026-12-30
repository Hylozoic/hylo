import React from 'react'
import GroupSettingsMenu from './GroupSettingsMenu'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'

jest.mock('store/selectors/hasResponsibilityForGroup', () => () => true)
jest.mock('tours/useTour', () => () => ({ invitation: null }))

describe('GroupSettingsMenu', () => {
  const group = { id: '1', slug: 'foo', name: 'Foomunity' }
  const saved = process.env.VITE_FEATURE_FLAG_HYLO_PRO

  afterEach(() => {
    if (saved === undefined) {
      delete process.env.VITE_FEATURE_FLAG_HYLO_PRO
    } else {
      process.env.VITE_FEATURE_FLAG_HYLO_PRO = saved
    }
  })

  it('links to Billing when the HYLO_PRO flag is on', () => {
    process.env.VITE_FEATURE_FLAG_HYLO_PRO = 'on'
    render(<GroupSettingsMenu group={group} />)
    expect(screen.getByText('Billing')).toBeInTheDocument()
  })

  it('hides Billing when the HYLO_PRO flag is off', () => {
    process.env.VITE_FEATURE_FLAG_HYLO_PRO = 'off'
    render(<GroupSettingsMenu group={group} />)
    expect(screen.queryByText('Billing')).not.toBeInTheDocument()
    expect(screen.getByText('Paid Content')).toBeInTheDocument()
  })

  it('links to Live rooms wherever Hylo Pro is offered', () => {
    process.env.VITE_FEATURE_FLAG_HYLO_PRO = 'on'
    render(<GroupSettingsMenu group={group} />)
    expect(screen.getByText('Live rooms')).toBeInTheDocument()
  })

  it('links to Live rooms for a group with the liveAudioVideo Pro feature', () => {
    process.env.VITE_FEATURE_FLAG_HYLO_PRO = 'off'
    render(<GroupSettingsMenu group={{ ...group, proState: 'active', proFeatures: { liveAudioVideo: true } }} />)
    expect(screen.getByText('Live rooms')).toBeInTheDocument()
  })

  it('hides Live rooms from a group without Hylo Pro when Hylo Pro is not offered', () => {
    process.env.VITE_FEATURE_FLAG_HYLO_PRO = 'off'
    render(<GroupSettingsMenu group={group} />)
    expect(screen.queryByText('Live rooms')).not.toBeInTheDocument()
  })

  it('hides Live rooms in a space', () => {
    process.env.VITE_FEATURE_FLAG_HYLO_PRO = 'on'
    render(<GroupSettingsMenu group={{ ...group, type: 'space', proState: 'active', proFeatures: { liveAudioVideo: true } }} />)
    expect(screen.queryByText('Live rooms')).not.toBeInTheDocument()
  })
})
