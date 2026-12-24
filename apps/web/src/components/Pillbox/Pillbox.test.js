import React from 'react'
import userEvent from '@testing-library/user-event'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'
import Pillbox from './Pillbox'

describe('Pillbox', () => {
  it('renders pills correctly', () => {
    const pills = [
      { id: 1, label: 'a pill' },
      { id: 2, label: 'another pill' }
    ]

    render(<Pillbox pills={pills} />)

    // Check if both pills are rendered
    expect(screen.getByText('a pill')).toBeInTheDocument()
    expect(screen.getByText('another pill')).toBeInTheDocument()
  })

  it('lets a new pill be up to 60 characters long', async () => {
    render(<Pillbox pills={[]} editable addLabel='Add Skill' placeholder='New skill' />)

    await userEvent.click(screen.getByText('Add Skill'))

    expect(screen.getByPlaceholderText('New skill')).toHaveAttribute('maxLength', '60')
  })
})
