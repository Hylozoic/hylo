import React from 'react'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'
import AddGroupViewDialog from './AddGroupViewDialog'

// The test i18n mock shows translation keys: view-<type> is a view's name
const renderDialog = (acceptedPostTypes, groupViews = []) => render(
  <AddGroupViewDialog
    group={{ id: '1', slug: 'g' }}
    groupViews={groupViews}
    acceptedPostTypes={acceptedPostTypes}
    onClose={jest.fn()}
  />
)

describe('AddGroupViewDialog', () => {
  it('offers Tasks (the kanban board) as a common view even where the group takes no tasks yet', () => {
    renderDialog(['discussion'])
    expect(screen.getByText('view-tasks')).toBeInTheDocument()
    // Other typed views still follow the group's post types
    expect(screen.queryByText('view-events')).not.toBeInTheDocument()
  })

  it('does not offer Tasks twice', () => {
    renderDialog(null, [{ id: '9', type: 'tasks', order: 1 }])
    expect(screen.queryByText('view-tasks')).not.toBeInTheDocument()
  })
})
