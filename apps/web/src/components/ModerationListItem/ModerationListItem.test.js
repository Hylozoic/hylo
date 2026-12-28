import React from 'react'
import orm from 'store/models'
import { AllTheProviders, render, screen, within } from 'util/testing/reactTestingLibraryExtended'
import ModerationListItem from './ModerationListItem'

jest.mock('components/PostListRow', () => () => <div data-testid='post-row' />)

const group = { id: 'g1', name: 'Garden Club', slug: 'garden-club' }

function renderItem (attrs) {
  const session = orm.mutableSession(orm.getEmptyState())
  session.Me.create({ id: '1' })
  const moderationAction = {
    id: 'm1',
    groupId: 'g1',
    status: 'active',
    text: 'Rude',
    createdAt: '2026-12-01T10:00:00.000Z',
    agreements: [],
    platformAgreements: [],
    post: { id: 'post1' },
    reporter: { id: '1', name: 'Rita' },
    ...attrs
  }
  render(
    <ModerationListItem group={group} moderationAction={moderationAction} handleClearModerationAction={jest.fn()} />,
    { wrapper: AllTheProviders({ orm: session.state, pending: {} }) }
  )
}

describe('ModerationListItem', () => {
  it('shows the reported comment and its author above the post', () => {
    renderItem({ commentId: 'c1', comment: { id: 'c1', text: '<p>A sharp reply</p>', creator: { id: '7', name: 'Carl' } } })

    const box = screen.getByTestId('reported-comment')
    expect(within(box).getByText('A sharp reply')).toBeInTheDocument()
    expect(within(box).getByRole('link', { name: /Carl/ })).toHaveAttribute('href', '/groups/garden-club/members/7')
    expect(box.compareDocumentPosition(screen.getByTestId('post-row')) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText('This will remove the report from the moderation queue.')).toBeInTheDocument()
  })

  it('says so when the reported comment is gone', () => {
    renderItem({ commentId: 'c1', comment: null })
    expect(screen.getByText('This comment is no longer available')).toBeInTheDocument()
  })

  it("links the reporter's name to their profile", () => {
    renderItem({ anonymous: false })
    expect(screen.getByRole('link', { name: 'Rita' })).toHaveAttribute('href', '/groups/garden-club/members/1')
  })

  it('has no comment box for a post report', () => {
    renderItem()
    expect(screen.queryByTestId('reported-comment')).not.toBeInTheDocument()
    expect(screen.getByText('Reported content')).toBeInTheDocument()
  })
})
