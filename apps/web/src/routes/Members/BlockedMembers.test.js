import React from 'react'
import { graphql, HttpResponse } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { fireEvent, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import BlockedMembers from './BlockedMembers'

function mockBlocked (blockedMembers, onUnblock = () => {}) {
  mockGraphqlServer.use(graphql.operation(({ query, variables }) => {
    if (query.includes('unblockMember')) {
      onUnblock(variables)
      return HttpResponse.json({ data: { unblockMember: { id: '1' } } })
    }
    return HttpResponse.json({ data: { group: { id: '1', blockedMembers } } })
  }))
}

const entry = {
  id: '7',
  person: { id: '2', name: 'Blake Member', avatarUrl: null },
  blockedAt: '2026-05-04T12:00:00.000Z',
  blockedBy: { id: '9', name: 'Sam Steward' }
}

describe('BlockedMembers', () => {
  it('lists who is blocked and removes the block', async () => {
    const onUnblock = jest.fn()
    mockBlocked([entry], onUnblock)
    render(<BlockedMembers groupId='1' />)

    expect(await screen.findByText('Blake Member')).toBeInTheDocument()
    expect(screen.getByText(/Blocked by Sam Steward on/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('Unblock'))
    await waitFor(() => expect(screen.queryByText('Blake Member')).not.toBeInTheDocument())
    expect(onUnblock).toHaveBeenCalledWith({ groupId: '1', personId: '2' })
  })

  it('shows nothing when nobody is blocked', async () => {
    let asked = false
    mockGraphqlServer.use(graphql.operation(() => {
      asked = true
      return HttpResponse.json({ data: { group: { id: '1', blockedMembers: [] } } })
    }))
    render(<BlockedMembers groupId='1' />)
    await waitFor(() => expect(asked).toBe(true))
    expect(screen.queryByTestId('blocked-members')).not.toBeInTheDocument()
  })
})
