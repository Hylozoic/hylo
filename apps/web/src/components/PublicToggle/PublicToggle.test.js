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

  it('says a public post in The Commons shows there', () => {
    render(<PublicToggle isPublic inTheCommons togglePublic={jest.fn()} />)
    expect(text()).toBe('Public Post - This post will be publicly visible and shareable. This post will be visible in The Commons.')
  })

  it('says a public post outside The Commons can be opened by link but is not listed there', () => {
    render(<PublicToggle isPublic inTheCommons={false} togglePublic={jest.fn()} />)
    expect(text()).toBe("Public Post - Anyone with the link can see this post, but it won't be listed in The Commons.")
  })

  it('toggles when clicked', async () => {
    const togglePublic = jest.fn()
    render(<PublicToggle isPublic={false} togglePublic={togglePublic} />)
    await userEvent.click(screen.getByRole('button'))
    expect(togglePublic).toHaveBeenCalled()
  })
})
