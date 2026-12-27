import React from 'react'
import { act, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AnalyticsEvents } from '@hylo/shared'
import orm from 'store/models'
import trackAnalyticsEvent from 'store/actions/trackAnalyticsEvent'
import { AllTheProviders, render, screen } from 'util/testing/reactTestingLibraryExtended'
import { toast } from 'sonner'
import { fetchTaskPlacements, undoTaskDone } from 'store/actions/taskActions'
import { fulfillPost, updateProposalOutcome } from './PostHeader.store'
import PostHeader, { TopicsLine } from './PostHeader'

jest.mock('./PostHeader.store', () => ({
  ...jest.requireActual('./PostHeader.store'),
  fulfillPost: jest.fn(postId => ({ type: 'TEST_FULFILL_POST', meta: { postId } })),
  updateProposalOutcome: jest.fn((postId, proposalOutcome) => ({ type: 'TEST_UPDATE_PROPOSAL_OUTCOME', meta: { postId, proposalOutcome } }))
}))

jest.mock('store/actions/taskActions', () => ({
  ...jest.requireActual('store/actions/taskActions'),
  fetchTaskPlacements: jest.fn(postId => ({ type: 'TEST_FETCH_TASK_PLACEMENTS', meta: { postId } })),
  undoTaskDone: jest.fn(postId => ({ type: 'TEST_UNDO_TASK_DONE', meta: { postId } }))
}))

jest.mock('sonner', () => ({
  ...jest.requireActual('sonner'),
  toast: Object.assign(jest.fn(), { error: jest.fn() })
}))

jest.mock('store/actions/trackAnalyticsEvent', () => jest.fn(() => ({ type: 'TEST_TRACK_ANALYTICS_EVENT' })))

jest.mock('luxon', () => ({
  __esModule: true,
  default: () => ({
    fromNow: () => 'a few seconds ago',
    format: () => '2024-07-23 16:30'
  })
}))

const routeParams = { groupSlug: 'fooc' }

const buildPost = (overrides = {}) => ({
  id: 1,
  announcement: false,
  creator: {
    name: 'JJ',
    avatarUrl: 'foo.png',
    id: 123,
    tagline: '',
    moderatedGroupMemberships: []
  },
  createdTimestamp: 'a few seconds ago',
  exactCreatedTimestamp: '2024-07-23 16:30',
  type: 'discussion',
  proposalOutcome: null,
  proposalStatus: null,
  endTime: null,
  startTime: null,
  fulfilledAt: null,
  savedAt: null,
  ...overrides
})

const defaultProps = {
  routeParams,
  post: buildPost(),
  group: { id: 1, name: 'FooC', slug: 'fooc' }
}

describe('PostHeader', () => {
  it('renders basic post header', () => {
    render(
      <PostHeader
        {...defaultProps}
      />
    )

    expect(screen.getByText('JJ')).toBeInTheDocument()
    expect(screen.getByText('a few seconds ago')).toBeInTheDocument()
  })

  it('renders post header with type', () => {
    render(
      <PostHeader
        {...defaultProps}
        post={buildPost({ type: 'request' })}
      />
    )

    expect(screen.getByText('JJ')).toBeInTheDocument()
    expect(screen.getByTestId('post-type-Request')).toBeInTheDocument()
  })

  it('leads a live room with its name, and says who hosts it underneath', () => {
    render(
      <PostHeader
        {...defaultProps}
        post={buildPost({ type: 'live_room', title: 'Evening Studio' })}
      />
    )

    expect(screen.getByTestId('live-room-post-title')).toHaveTextContent('Evening Studio')
    const hostedBy = screen.getByTestId('live-room-hosted-by')
    expect(hostedBy).toHaveTextContent('Hosted by')
    expect(hostedBy).toHaveTextContent('JJ')
    expect(screen.getByRole('link', { name: 'JJ' })).toBeInTheDocument()
  })

  it('renders post header with action buttons', () => {
    render(
      <PostHeader
        {...defaultProps}
        deletePost={() => {}}
        editPost={() => {}}
        duplicatePost={() => {}}
      />
    )

    expect(screen.getByTestId('post-header-more-icon')).toBeInTheDocument()
  })

  describe('follow menu', () => {
    const renderMenu = (post) => {
      const ormSession = orm.mutableSession(orm.getEmptyState())
      ormSession.Me.create({ id: '1', name: 'Ada' })
      render(
        <PostHeader {...defaultProps} post={post} />,
        { wrapper: AllTheProviders({ orm: ormSession.state }) }
      )
    }

    it('offers Follow Post when the viewer is not following', async () => {
      renderMenu(buildPost({ isFollowing: false }))
      await userEvent.click(screen.getByTestId('post-header-more-icon'))
      expect(screen.getByText('Follow Post')).toBeInTheDocument()
    })

    it('offers Unfollow Post when the viewer is following', async () => {
      renderMenu(buildPost({ isFollowing: true }))
      await userEvent.click(screen.getByTestId('post-header-more-icon'))
      expect(screen.getByText('Unfollow Post')).toBeInTheDocument()
    })
  })
})

describe('PostHeader with announcement', () => {
  describe('when someone other than the creator views a completed proposal (#1727)', () => {
    const proposal = overrides => buildPost({ type: 'proposal', fulfilledAt: '2024-07-23T16:30:00Z', ...overrides })

    it('lets them edit the outcome when the server says they can edit', () => {
      render(<PostHeader {...defaultProps} expanded post={proposal({ canEdit: true })} />)
      expect(screen.getByPlaceholderText('Summarize the outcome')).toBeInTheDocument()
    })

    it('does not otherwise', () => {
      render(<PostHeader {...defaultProps} expanded post={proposal({ canEdit: false })} />)
      expect(screen.queryByPlaceholderText('Summarize the outcome')).not.toBeInTheDocument()
    })
  })

  it('renders announcement icon', () => {
    render(
      <PostHeader
        {...defaultProps}
        post={buildPost({ announcement: true })}
      />
    )

    expect(screen.getByTestId('post-header-announcement-icon')).toBeInTheDocument()
  })
})

describe('PostHeader with date range', () => {
  it('renders human readable dates', () => {
    render(
      <PostHeader
        {...defaultProps}
        post={buildPost({
          type: 'request',
          startTime: new Date('2028-11-29'),
          endTime: new Date('2034-11-29')
        })}
      />
    )

    expect(screen.getByText(/Starts:/)).toBeInTheDocument()
    expect(screen.getByText(/Ends:/)).toBeInTheDocument()
  })
})

describe('TopicsLine', () => {
  it('renders topics', () => {
    render(
      <TopicsLine
        topics={[{ name: 'one' }, { name: 'two' }]}
        slug='hay'
        newLine
      />
    )

    expect(screen.getByText('#one')).toHaveAttribute('href', '/search?t=%23one&groupSlug=hay')
    expect(screen.getByText('#two')).toHaveAttribute('href', '/search?t=%23two&groupSlug=hay')
  })
})

function providersWithCreatorSignedIn () {
  const ormSession = orm.mutableSession(orm.getEmptyState())
  ormSession.Me.create({ id: 123, name: 'JJ' })
  return AllTheProviders({ orm: ormSession.state })
}

describe('PostHeader on a task', () => {
  const task = overrides => buildPost({ type: 'task', canEdit: true, taskPlacements: [], ...overrides })
  const providersWithMemberSignedIn = () => {
    const ormSession = orm.mutableSession(orm.getEmptyState())
    ormSession.Me.create({ id: 456, name: 'Member' })
    return AllTheProviders({ orm: ormSession.state })
  }

  beforeEach(() => {
    fulfillPost.mockClear()
    fetchTaskPlacements.mockClear()
    undoTaskDone.mockClear()
    toast.mockClear()
  })

  it('lets anyone who can work on the task complete it, then reloads its column', async () => {
    render(<PostHeader {...defaultProps} expanded post={task()} />, { wrapper: providersWithMemberSignedIn() })
    expect(screen.getByText('Is this task still open?')).toBeInTheDocument()
    // Tasks have no moderator banner: completing one is ordinary work
    expect(screen.queryByText('Moderator')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('switch'))
    expect(fulfillPost).toHaveBeenCalledWith(1)
    await act(async () => {})
    expect(fetchTaskPlacements).toHaveBeenCalledWith(1)
  })

  it('offers Undo after completing it, which asks the server to undo it and reloads its columns', async () => {
    render(<PostHeader {...defaultProps} expanded post={task({ title: 'Weed' })} />, { wrapper: providersWithMemberSignedIn() })
    await userEvent.click(screen.getByRole('switch'))
    await act(async () => {})
    expect(toast).toHaveBeenCalledWith('Marked "Weed" as done', expect.objectContaining({ id: 'task-done-1' }))

    fetchTaskPlacements.mockClear()
    const [, { action: undo }] = toast.mock.calls[0]
    await act(async () => { await undo.onClick() })
    expect(undoTaskDone).toHaveBeenCalledWith(1)
    expect(fetchTaskPlacements).toHaveBeenCalledWith(1)
  })

  it('has no switch for someone who cannot work on the task', () => {
    render(<PostHeader {...defaultProps} expanded post={task({ canEdit: false })} />, { wrapper: providersWithMemberSignedIn() })
    expect(screen.queryByText('Is this task still open?')).not.toBeInTheDocument()
  })
})

describe('PostHeader proposal outcome', () => {
  const completedProposal = buildPost({ type: 'proposal', proposalStatus: 'completed', fulfilledAt: null })

  beforeEach(() => {
    updateProposalOutcome.mockClear()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('lets the author record an outcome once voting has completed on its own', () => {
    render(<PostHeader {...defaultProps} post={completedProposal} expanded />, { wrapper: providersWithCreatorSignedIn() })
    expect(screen.getByPlaceholderText('Summarize the outcome')).toBeInTheDocument()
  })

  it('does not offer the outcome while voting is still open', () => {
    render(
      <PostHeader {...defaultProps} post={buildPost({ type: 'proposal', proposalStatus: 'voting' })} expanded />,
      { wrapper: providersWithCreatorSignedIn() }
    )
    expect(screen.queryByPlaceholderText('Summarize the outcome')).not.toBeInTheDocument()
  })

  it('saves the outcome once typing pauses rather than on every keystroke', () => {
    jest.useFakeTimers()
    render(<PostHeader {...defaultProps} post={completedProposal} expanded />, { wrapper: providersWithCreatorSignedIn() })
    const input = screen.getByPlaceholderText('Summarize the outcome')

    fireEvent.change(input, { target: { value: 'A' } })
    fireEvent.change(input, { target: { value: 'Adopted' } })
    expect(input).toHaveValue('Adopted')
    expect(updateProposalOutcome).not.toHaveBeenCalled()

    act(() => { jest.advanceTimersByTime(600) })
    expect(updateProposalOutcome).toHaveBeenCalledTimes(1)
    expect(updateProposalOutcome).toHaveBeenCalledWith(1, 'Adopted')
  })

  it('saves straight away when the field loses focus', () => {
    render(<PostHeader {...defaultProps} post={completedProposal} expanded />, { wrapper: providersWithCreatorSignedIn() })
    const input = screen.getByPlaceholderText('Summarize the outcome')

    fireEvent.change(input, { target: { value: 'Adopted with changes' } })
    fireEvent.blur(input)
    expect(updateProposalOutcome).toHaveBeenCalledWith(1, 'Adopted with changes')
  })
})

describe('PostHeader copy link', () => {
  it('records that the post was shared', () => {
    Object.assign(navigator, { clipboard: { writeText: jest.fn() } })
    trackAnalyticsEvent.mockClear()
    render(<PostHeader {...defaultProps} />)

    fireEvent.click(screen.getByTestId('post-header-more-icon'))
    fireEvent.click(screen.getByText('Copy Link'))

    expect(navigator.clipboard.writeText).toHaveBeenCalled()
    expect(trackAnalyticsEvent).toHaveBeenCalledWith(AnalyticsEvents.POST_SHARED, expect.objectContaining({ postId: 1, source: 'copy_link' }))
  })

  it('copies a standalone post URL when the post is open from search', () => {
    Object.assign(navigator, { clipboard: { writeText: jest.fn() } })
    render(<PostHeader {...defaultProps} routeParams={{ context: 'search' }} />)

    fireEvent.click(screen.getByTestId('post-header-more-icon'))
    fireEvent.click(screen.getByText('Copy Link'))

    const copied = navigator.clipboard.writeText.mock.calls[0][0]
    expect(copied).toEqual(expect.stringMatching(/\/post\/1$/))
    expect(copied).not.toContain('/search/')
  })
})
