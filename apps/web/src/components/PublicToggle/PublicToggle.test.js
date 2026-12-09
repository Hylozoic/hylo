/* eslint-env jest */
import React from 'react'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'
import userEvent from '@testing-library/user-event'
import PublicToggle from './PublicToggle'

describe('PublicToggle', () => {
  const text = () => screen.getByTestId('public-toggle-text').textContent

  it('offers to make the post public', () => {
    render(<PublicToggle isPublic={false} togglePublic={jest.fn()} />)
    expect(text()).toBe('Make Public - Currently this post will only be visible within groups you select.')
  })

  it('says a public post shows in The Commons', () => {
    render(<PublicToggle isPublic togglePublic={jest.fn()} />)
    expect(text()).toBe('Public Post - This post will be publicly visible and shareable. This post will be visible in The Commons.')
  })

  it('toggles when clicked', async () => {
    const togglePublic = jest.fn()
    render(<PublicToggle isPublic={false} togglePublic={togglePublic} />)
    await userEvent.click(screen.getByRole('button'))
    expect(togglePublic).toHaveBeenCalled()
  })

  it('is off and disabled, with the reason, when none of the groups is in The Commons', async () => {
    const togglePublic = jest.fn()
    render(<PublicToggle isPublic blocker='notInCommons' togglePublic={togglePublic} />)
    expect(text()).toBe('Make Public - Only posts in a group in The Commons, or in one of its spaces, can be public.')
    expect(screen.getByRole('button')).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(screen.getByRole('button'))
    await userEvent.click(screen.getByText(/Only posts/))
    expect(togglePublic).not.toHaveBeenCalled()
  })

  it('is off and disabled, with the reason, in a hidden group or space', () => {
    render(<PublicToggle isPublic blocker='hidden' togglePublic={jest.fn()} />)
    expect(text()).toBe('Make Public - Posts in hidden groups or spaces can\'t be public.')
    expect(screen.getByRole('button')).toHaveAttribute('aria-disabled', 'true')
  })
})
