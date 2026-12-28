import React from 'react'
import orm from 'store/models'
import { RESP_REMOVE_MEMBERS } from 'store/constants'
import { AllTheProviders, fireEvent, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import Member from './Member'

const minProps = {
  group: { id: '1', slug: 'test-group' },
  member: {
    id: '1',
    name: 'Test Member',
    location: 'Test Location',
    tagline: 'Test Tagline',
    avatarUrl: 'test-avatar.jpg'
  },
  removeMember: jest.fn()
}

describe('Member Component', () => {
  it('renders member information', () => {
    render(<Member {...minProps} />)

    expect(screen.getByText('Test Member')).toBeInTheDocument()
    expect(screen.getByText('Test Location')).toBeInTheDocument()
    expect(screen.getByText('Test Tagline')).toBeInTheDocument()
    expect(screen.getByTestId('member-card')).toBeInTheDocument()
  })

  it('renders square layout when square prop is set', () => {
    render(<Member {...minProps} square />)

    expect(screen.getByTestId('member-card')).toBeInTheDocument()
    expect(screen.getByText('Test Member')).toBeInTheDocument()
  })

  it('renders the join date, with no dot for a long-inactive member', () => {
    const { container } = render(
      <Member
        {...minProps}
        member={{
          ...minProps.member,
          enrolledAt: '2024-01-15T00:00:00.000Z',
          lastActiveAt: '2025-06-01T00:00:00.000Z'
        }}
      />
    )

    expect(screen.getByText(/Joined/)).toBeInTheDocument()
    expect(container.querySelector('.bg-green-500')).not.toBeInTheDocument()
  })

  it('wears a green dot on the avatar for recently active members', () => {
    const { container } = render(
      <Member
        {...minProps}
        member={{
          ...minProps.member,
          lastActiveAt: String(Date.now())
        }}
      />
    )

    expect(container.querySelector('.bg-green-500')).toBeInTheDocument()
  })
})

describe('removing a member', () => {
  function openDialog (group, removeMember) {
    const ormSession = orm.mutableSession(orm.getEmptyState())
    const steward = { id: '5', groupId: '1', name: 'Host', responsibilities: { items: [{ id: '2', title: RESP_REMOVE_MEMBERS }] } }
    ormSession.Me.create({ id: '9', name: 'Steward', groupRoles: { items: [steward] } })
    render(<Member {...minProps} group={group} removeMember={removeMember} />, null, AllTheProviders({ orm: ormSession.state }))
    const open = async () => {
      fireEvent.click(screen.getByTestId('dropdown-toggle'))
      fireEvent.click(await screen.findByText('Remove member from group'))
      await screen.findByRole('dialog')
    }
    return open
  }

  it('does not block unless the box is ticked, and unticks it each time', async () => {
    const removeMember = jest.fn()
    const open = openDialog({ id: '1', slug: 'test-group' }, removeMember)
    await open()
    expect(screen.getByRole('checkbox', { name: /Also block from rejoining/ })).not.toBeChecked()
    fireEvent.click(screen.getByRole('checkbox'))
    expect(window.location.pathname).toBe('/') // a click in the dialog must not open the profile
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(removeMember).toHaveBeenLastCalledWith('1', true)

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await open()
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(removeMember).toHaveBeenLastCalledWith('1', false)
  })

  it('has no block option in a space', async () => {
    await openDialog({ id: '3', slug: 'space', parentId: '1' }, jest.fn())()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })
})
