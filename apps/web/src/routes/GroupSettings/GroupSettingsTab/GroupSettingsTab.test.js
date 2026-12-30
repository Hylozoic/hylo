import React from 'react'
import { act, render, screen, fireEvent, waitFor } from 'util/testing/reactTestingLibraryExtended'
import GroupSettingsTab from './GroupSettingsTab'

describe('GroupSettingsTab', () => {
  const group = {
    id: '1',
    name: 'Foomunity',
    slug: 'foo',
    locationObject: { id: '1', name: 'Fuji' },
    description: 'Great group',
    avatarUrl: 'avatar.png',
    bannerUrl: 'banner.png',
    customViews: [{
      activePostsOnly: false,
      externalLink: 'https://google.com',
      icon: 'Public',
      isActive: true,
      name: 'custommm baby',
      order: 1,
      postTypes: [],
      topics: [],
      type: 'externalLink'
    }]
  }

  const renderComponent = (props = {}) => {
    return render(
      <GroupSettingsTab group={group} {...props} />
    )
  }

  it('renders correctly', () => {
    renderComponent()

    expect(screen.getByDisplayValue('Foomunity')).toBeInTheDocument()
    expect(screen.getByText('Description')).toBeInTheDocument()
    expect(screen.getByText('Save Changes')).toBeInTheDocument()
    expect(screen.getByText('Show a welcome page to new members when they first land in the group.')).toBeInTheDocument()
    expect(screen.queryByText('Edit Welcome Page Content')).not.toBeInTheDocument()
  })

  it('displays "Current settings up to date" when no changes are made', () => {
    renderComponent()

    expect(screen.getByText('Current settings up to date')).toBeInTheDocument()
    expect(screen.getByText('Save Changes')).toBeInTheDocument()
  })

  it('updates state and button when changes are made', () => {
    renderComponent()

    const nameInput = screen.getByDisplayValue('Foomunity')
    fireEvent.change(nameInput, { target: { value: 'New Group Name' } })

    expect(screen.getByText('Changes not saved')).toBeInTheDocument()
    expect(screen.getByText('Save Changes')).toBeInTheDocument()
  })

  it('saves the formatted description along with a field changed before it, and clears it when emptied', async () => {
    const updateGroupSettings = jest.fn()
    const { container } = renderComponent({ updateGroupSettings })
    const { editor } = container.querySelector('.ProseMirror')
    await waitFor(() => expect(editor.isInitialized).toBe(true))

    fireEvent.change(screen.getByDisplayValue('Foomunity'), { target: { value: 'New Group Name' } })
    act(() => { editor.commands.setContent('<h2>About</h2><p>We are <strong>open</strong></p>', true) })
    fireEvent.click(screen.getByText('Save Changes'))
    await waitFor(() => expect(updateGroupSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      name: 'New Group Name',
      description: '<h2>About</h2><p>We are <strong>open</strong></p>'
    })))

    act(() => { editor.commands.clearContent(true) })
    fireEvent.click(screen.getByText('Save Changes'))
    await waitFor(() => expect(updateGroupSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      name: 'New Group Name',
      description: ''
    })))
  })
})
