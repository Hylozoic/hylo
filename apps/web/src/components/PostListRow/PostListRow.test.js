import React from 'react'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'
import de from '../../../public/locales/de.json'
import PostListRow, { postTypeLabel } from './PostListRow'

const mockViewPostDetails = jest.fn()

jest.mock('hooks/useViewPostDetails', () => () => mockViewPostDetails)
jest.mock('hooks/useCurrentPinnableView', () => () => null)

const post = {
  id: '1',
  type: 'discussion',
  title: 'Where should we hold the autumn gathering this year?',
  details: '<p>Hallo zusammen</p>',
  creator: { id: '2', name: 'Raffael Wüthrich' },
  createdTimestamp: '10h ago',
  commentsTotal: 3
}

describe('PostListRow', () => {
  it('shows the title, creator, type, comment count, details and timestamp', () => {
    render(<PostListRow post={post} />)

    expect(screen.getByTestId('post-list-row-title')).toHaveTextContent(post.title)
    expect(screen.getByTestId('post-list-row-creator')).toHaveTextContent('Raffael Wüthrich')
    expect(screen.getByText('Discussion')).toBeInTheDocument()
    // Rendered twice: in the narrow row's meta line and in the wide row's pill (only one shows at a time)
    expect(screen.getAllByText(/3 comments/)).toHaveLength(2)
    expect(screen.getByText('Hallo zusammen')).toBeInTheDocument()
    expect(screen.getByText('10h ago')).toBeInTheDocument()
  })

  it('stacks the title above the creator in a narrow row and keeps the 3-column grid in a wide one', () => {
    render(<PostListRow post={post} />)

    expect(screen.getByTestId('post-list-row')).toHaveClass('[container-type:inline-size]')
    const grid = screen.getByTestId('post-list-row-grid')
    expect(grid).toHaveClass('grid-cols-[minmax(0,1fr)_auto]', 'cq-wide:grid-cols-[160px_minmax(0,1fr)_auto]')

    const titleCell = screen.getByTestId('post-list-row-title').parentElement
    expect(titleCell).toHaveClass('row-start-1', 'cq-wide:col-start-2')
    expect(screen.getByTestId('post-list-row-title')).toHaveClass('line-clamp-2', 'cq-wide:line-clamp-1')

    const creatorCell = screen.getByTestId('post-list-row-creator').parentElement
    expect(creatorCell).toHaveClass('row-start-2', 'cq-wide:col-start-1', 'cq-wide:row-start-1')
  })

  it('leaves out the comment count when there are no comments', () => {
    render(<PostListRow post={{ ...post, commentsTotal: 0 }} />)

    expect(screen.queryByText(/comment/)).not.toBeInTheDocument()
  })
})

describe('postTypeLabel', () => {
  const tDe = key => de[key] || key

  it('translates every post type', () => {
    expect(postTypeLabel(tDe, 'discussion')).toBe('Diskussion')
    expect(postTypeLabel(tDe, 'request')).toBe('Anfrage')
    expect(postTypeLabel(tDe, 'action')).toBe('Aktion')
    for (const type of ['action', 'chat', 'discussion', 'event', 'offer', 'project', 'proposal', 'request', 'resource', 'submission', 'task']) {
      const strictT = key => {
        if (!de[key]) throw new Error(`missing de translation for ${key}`)
        return de[key]
      }
      expect(postTypeLabel(strictT, type)).toEqual(expect.any(String))
    }
  })

  it('falls back to the capitalized type for unknown types', () => {
    expect(postTypeLabel(tDe, 'mystery')).toBe('Mystery')
  })
})
