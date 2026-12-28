import React from 'react'
import { render, screen, fireEvent, AllTheProviders, waitFor } from 'util/testing/reactTestingLibraryExtended'
import orm from 'store/models'
import Comment, { getReportGroup } from './Comment'

function testProviders () {
  const ormSession = orm.mutableSession(orm.getEmptyState())
  ormSession.Me.create({ id: '1' })

  const reduxState = { orm: ormSession.state, pending: {} }

  return AllTheProviders(reduxState)
}

// local timezone is UTC so tests on CI match dev machines
describe('Timezone', () => {
  it('should always be UTC', () => {
    expect(new Date().getTimezoneOffset()).toBe(0)
  })
})

describe('Comment', () => {
  const createdAt = new Date(2023, 6, 23, 16, 30)
  const epochTime = createdAt.getTime()

  beforeAll(() => {
    jest.spyOn(Date.prototype, 'getTime').mockImplementation(() => epochTime)
  })

  afterAll(() => {
    jest.restoreAllMocks()
  })

  const props = {
    comment: {
      id: '1',
      text: '<p>text of the comment</p>',
      creator: {
        id: '1',
        name: 'Joe Smith',
        avatarUrl: 'foo.jpg'
      },
      attachments: [],
      createdAt,
      childComments: []
    },
    post: {
      id: 1,
      groups: []
    },
    canModerate: false,
    currentUser: {
      id: 2
    },
    slug: 'foo',
    updateComment: jest.fn(),
    deleteComment: jest.fn(),
    removeComment: jest.fn(),
    onReplyComment: jest.fn(),
    t: (str) => str
  }

  it('renders correctly', () => {
    const { container } = render(<Comment {...props} />, { wrapper: testProviders() })
    expect(screen.getByText('Joe Smith')).toBeInTheDocument()
    expect(container.textContent).toContain('text of the comment')
  })

  it('renders correctly when editing', () => {
    render(<Comment {...props} />, { wrapper: testProviders() })
    fireEvent.click(screen.getByTestId('Edit'))
    expect(screen.getByRole('textbox')).toBeInTheDocument()
    expect(screen.getByTestId('Save')).toBeInTheDocument()
    expect(screen.getByTestId('Cancel')).toBeInTheDocument()
  })

  it('displays image attachments', () => {
    const comment = {
      ...props.comment,
      attachments: [
        { url: 'foo.png', attachmentType: 'image' }
      ]
    }
    render(<Comment {...props} comment={comment} />, { wrapper: testProviders() })
    // Avatar + attachment images both use role=img
    expect(screen.getAllByRole('img').length).toBeGreaterThan(0)
  })

  it('displays the delete menu for the comment creator', () => {
    render(<Comment {...props} />, { wrapper: testProviders() })
    expect(screen.getByTestId('Delete')).toBeInTheDocument()
  })

  it('names the comment actions with translated labels', () => {
    render(<Comment {...props} />, { wrapper: testProviders() })
    expect(screen.getByRole('button', { name: 'Reply' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  })

  it('opens the reply form from the keyboard', () => {
    render(<Comment {...props} />, { wrapper: testProviders() })

    const reply = screen.getByRole('button', { name: 'Reply' })
    expect(reply).toHaveAttribute('tabindex', '0')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    fireEvent.keyDown(reply, { key: 'Enter' })
    expect(screen.getByRole('textbox')).toBeInTheDocument()
  })

  it('starts editing from the keyboard', () => {
    render(<Comment {...props} />, { wrapper: testProviders() })

    const edit = screen.getByRole('button', { name: 'Edit' })
    expect(edit).toHaveAttribute('tabindex', '0')
    fireEvent.keyDown(edit, { key: ' ' })
    expect(screen.getByTestId('Save')).toBeInTheDocument()
  })

  describe('Report comment', () => {
    const theirs = { ...props.comment, creator: { id: '9', name: 'Ann Other', avatarUrl: 'foo.jpg' } }
    const inGroup = { id: 1, groups: [{ id: 'g1', name: 'Garden Club', slug: 'garden-club' }] }
    const reportButton = () => screen.queryByRole('button', { name: 'Report comment' })

    it("opens the report form for another person's comment", () => {
      render(<Comment {...props} comment={theirs} post={inGroup} />, { wrapper: testProviders() })
      expect(screen.queryByRole('heading', { name: 'Report comment' })).not.toBeInTheDocument()
      fireEvent.click(reportButton())
      expect(screen.getByRole('heading', { name: 'Report comment' })).toBeInTheDocument()
    })

    it("is hidden on the person's own comment", () => {
      render(<Comment {...props} post={inGroup} />, { wrapper: testProviders() })
      expect(reportButton()).not.toBeInTheDocument()
    })

    it('is hidden on a post in no group', () => {
      render(<Comment {...props} comment={theirs} />, { wrapper: testProviders() })
      expect(reportButton()).not.toBeInTheDocument()
    })

    it('goes to the group being viewed, or else the first group of the post', () => {
      const viewed = { id: 'g2', slug: 'viewed' }
      const first = { id: 'g1', slug: 'first' }
      expect(getReportGroup(viewed, [first, viewed])).toBe(viewed)
      expect(getReportGroup(viewed, [first, { id: 'space', slug: 'space', parentId: 'g2' }])).toBe(viewed)
      expect(getReportGroup(viewed, [first])).toBe(first)
      expect(getReportGroup(null, [first, viewed])).toBe(first)
      expect(getReportGroup(viewed, [])).toBe(null)
    })
  })

  describe('handleEditComment', () => {
    it('shows edit form when edit button is clicked', async () => {
      render(<Comment {...props} />, { wrapper: testProviders() })
      fireEvent.click(screen.getByTestId('Edit'))
      await waitFor(() => {
        expect(screen.getByRole('textbox')).toBeInTheDocument()
      })
    })
  })
})
