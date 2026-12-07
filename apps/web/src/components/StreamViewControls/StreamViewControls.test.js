import React from 'react'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'
import StreamViewControls from './StreamViewControls'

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
})
