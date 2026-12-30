import React from 'react'
import { fireEvent, render, screen } from 'util/testing/reactTestingLibraryExtended'
import Login from './Login'

it('renders correctly', () => {
  render(
    <Login location={{ search: '' }} />
  )

  expect(screen.getByText('Sign in to Hylo')).toBeInTheDocument()
})

it('has a plain "Need help?" link to the Building Hylo About page', () => {
  render(<Login location={{ search: '' }} />)

  const link = screen.getByRole('link', { name: 'Need help?' })
  expect(link).toHaveAttribute('href', '/groups/building-hylo/about')
  // A router Link would cancel the click to navigate without a page load
  expect(fireEvent.click(link)).toBe(true)
})
