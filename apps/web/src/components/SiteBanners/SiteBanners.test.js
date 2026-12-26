import React from 'react'
import { render, screen, fireEvent } from 'util/testing/reactTestingLibraryExtended'
import { SiteBannerDeck } from './SiteBanners'

const banner = {
  id: '1',
  title: 'Support Hylo',
  text: '<p>Help us keep going</p>',
  type: 'contribution',
  actionText: 'Contribute',
  actionUrl: 'https://opencollective.com/hylo',
  createdAt: '2026-12-01T00:00:00.000Z'
}

describe('SiteBannerDeck', () => {
  it('renders a contribution banner with its own styling', () => {
    render(<SiteBannerDeck banners={[banner]} onDismiss={() => {}} onAction={() => {}} />)

    expect(screen.getByText('Support Hylo')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveClass('border-selected')
    expect(screen.queryByText('Preview')).not.toBeInTheDocument()
  })

  it('labels a preview and hands dismiss and action back to the caller', () => {
    const onDismiss = jest.fn()
    const onAction = jest.fn()
    render(<SiteBannerDeck banners={[banner]} onDismiss={onDismiss} onAction={onAction} preview />)

    expect(screen.getByText('Preview')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Contribute' }))
    expect(onAction).toHaveBeenCalledWith(banner)

    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0])
    expect(onDismiss).toHaveBeenCalledWith('1')
  })
})
