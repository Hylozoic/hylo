import React from 'react'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import StreamViewControls, { LIVE_SEARCH_DELAY_MS, liveSearchTerm } from './StreamViewControls'

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

const renderControls = props => render(
  <StreamViewControls
    view='tasks'
    context='groups'
    sortBy='created'
    allowKanban
    changeSort={jest.fn()}
    changeView={jest.fn()}
    changeSearch={jest.fn()}
    changePostTypeFilter={jest.fn()}
    changeActivePostsOnly={jest.fn()}
    changeChildPostInclusion={jest.fn()}
    changeTimeframe={jest.fn()}
    {...props}
  />
)

describe('StreamViewControls', () => {
  it('shows the sort selector in a list view', () => {
    renderControls({ viewMode: 'cards' })
    expect(screen.getByText('Post Date')).toBeInTheDocument()
  })

  it('hides the sort selector on the kanban board, which keeps its own order', () => {
    renderControls({ viewMode: 'kanban' })
    expect(screen.queryByText('Post Date')).not.toBeInTheDocument()
  })

  it('shows the completed-posts filter in a list view', () => {
    renderControls({ viewMode: 'cards' })
    expect(screen.getByRole('button', { name: 'Hide complete posts, show only active ones' })).toBeInTheDocument()
  })

  it('hides the completed-posts filter on the kanban board, which has its own done columns', () => {
    renderControls({ viewMode: 'kanban' })
    expect(screen.queryByRole('button', { name: 'Hide complete posts, show only active ones' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show both active and completed posts' })).not.toBeInTheDocument()
    // The rest of the controls stay
    expect(screen.getByRole('button', { name: 'Search posts' })).toBeInTheDocument()
  })

  describe('search', () => {
    it('uses a term of 3 or more characters, trimmed, and nothing shorter', () => {
      expect(liveSearchTerm(' weed ')).toBe('weed')
      expect(liveSearchTerm('we')).toBe('')
      expect(liveSearchTerm('  w  ')).toBe('')
      expect(liveSearchTerm('')).toBe('')
    })

    it('on the kanban board, searches once typing pauses at 3 or more characters', async () => {
      const changeSearch = jest.fn()
      renderControls({ viewMode: 'kanban', changeSearch })
      await userEvent.click(screen.getByRole('button', { name: 'Search posts' }))
      const input = screen.getByTestId('stream-search-input')
      expect(input).toHaveAttribute('placeholder', 'Search tasks (3 or more characters)')

      await userEvent.type(input, 'we')
      await pause(LIVE_SEARCH_DELAY_MS + 100)
      expect(changeSearch).not.toHaveBeenCalled()

      // Typing on waits for a pause, then searches once
      await userEvent.type(input, 'eds')
      expect(changeSearch).not.toHaveBeenCalled()
      await waitFor(() => expect(changeSearch).toHaveBeenCalledTimes(1))
      expect(changeSearch).toHaveBeenCalledWith('weeds', { replace: true })
    })

    it('on the kanban board, goes back to the whole board when the term is cleared or drops below 3', async () => {
      const changeSearch = jest.fn()
      renderControls({ viewMode: 'kanban', changeSearch, searchValue: 'weeds' })
      await userEvent.click(screen.getByRole('button', { name: 'Search posts' }))
      await userEvent.click(screen.getByRole('button', { name: 'Search posts' }))
      const input = screen.getByTestId('stream-search-input')
      // The field opens with the current term
      expect(input).toHaveValue('weeds')

      await userEvent.type(input, '{Backspace}{Backspace}{Backspace}')
      await waitFor(() => expect(changeSearch).toHaveBeenCalledWith('', { replace: true }))
      expect(changeSearch).toHaveBeenCalledTimes(1)
    })

    it('elsewhere, searches only on Enter', async () => {
      const changeSearch = jest.fn()
      renderControls({ viewMode: 'cards', changeSearch })
      await userEvent.click(screen.getByRole('button', { name: 'Search posts' }))
      await userEvent.type(screen.getByTestId('stream-search-input'), 'we')
      await pause(LIVE_SEARCH_DELAY_MS + 100)
      expect(changeSearch).not.toHaveBeenCalled()
      fireEvent.keyUp(screen.getByTestId('stream-search-input'), { key: 'Enter', keyCode: 13 })
      expect(changeSearch).toHaveBeenCalledWith('we')
    })
  })
})
