import React from 'react'
import orm from 'store/models'
import { AllTheProviders, render, screen } from 'util/testing/reactTestingLibraryExtended'
import Comments from './Comments'
import ShowMore from './ShowMore'

describe('Comments', () => {
  it('shows commenter count and login CTA when user is not logged in', () => {
    const props = {
      post: { id: '91', groups: [{ id: '100' }], commentersTotal: 3 },
      slug: 'foo'
    }

    render(<Comments {...props} />)

    expect(screen.getByTestId('comments-login-prompt')).toBeInTheDocument()
    expect(screen.getByText('3 people commented')).toBeInTheDocument()
    expect(screen.getByText('Log in to see comments')).toBeInTheDocument()
    expect(screen.queryByText('Join Hylo to respond')).not.toBeInTheDocument()
  })

  it('shows empty-state copy when there are no commenters and user is logged out', () => {
    const props = {
      post: { id: '91', groups: [{ id: '100' }], commentersTotal: 0 },
      slug: 'foo'
    }

    render(<Comments {...props} />)

    expect(screen.getByText('No comments yet')).toBeInTheDocument()
    expect(screen.getByText('Log in to see comments')).toBeInTheDocument()
  })
})

describe('Comments on a live room post', () => {
  const signedIn = () => {
    const session = orm.mutableSession(orm.getEmptyState())
    session.Me.create({ id: '1', name: 'Me' })
    return AllTheProviders({ orm: session.state })
  }
  const roomPost = liveRoom => ({ id: '91', type: 'live_room', groups: [{ id: '100' }], commentersTotal: 0, liveRoom })

  it('says the room\'s chat is off, or only for hosts, in place of the comment box', () => {
    const { unmount } = render(<Comments post={roomPost({ chat: 'off', canChat: false })} slug='foo' layout='chat' />, { wrapper: signedIn() })
    expect(screen.getByTestId('comments-room-chat-closed')).toHaveTextContent('Chat is off in this room')
    unmount()

    render(<Comments post={roomPost({ chat: 'hosts', canChat: false })} slug='foo' />, { wrapper: signedIn() })
    expect(screen.getByTestId('comments-room-chat-closed')).toHaveTextContent('Only hosts can post here')
  })

  it('keeps the comment box for someone who may write', () => {
    render(<Comments post={roomPost({ chat: 'hosts', canChat: true })} slug='foo' layout='chat' />, { wrapper: signedIn() })
    expect(screen.queryByTestId('comments-room-chat-closed')).not.toBeInTheDocument()
  })
})

describe('ShowMore', () => {
  it('does not render when hasMore is false', () => {
    const props = {
      hasMore: false,
      commentsLength: 4,
      total: 4
    }

    render(<ShowMore {...props} />)

    expect(screen.queryByText(/View .* previous comments/)).not.toBeInTheDocument()
  })

  it('renders correctly when there are more comments to show', () => {
    const props = {
      commentsLength: 4,
      total: 11,
      hasMore: true
    }

    render(<ShowMore {...props} />)

    expect(screen.getByText('View 7 previous comments')).toBeInTheDocument()
  })
})
