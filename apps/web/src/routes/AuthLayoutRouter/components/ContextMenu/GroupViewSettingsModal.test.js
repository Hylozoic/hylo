import React from 'react'
import { fireEvent, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import { updateGroupView } from 'store/actions/groupViews'
import GroupViewSettingsModal from './GroupViewSettingsModal'

jest.mock('components/TopicSelector/TopicSelector', () => ({ onChange }) => (
  <button data-testid='add-topic' onClick={() => onChange([{ name: 'garden' }])}>add topic</button>
))
jest.mock('components/LucideIconPicker/LucideIconPicker', () => () => <div data-testid='icon-picker' />)
jest.mock('store/actions/groupViews', () => ({
  ...jest.requireActual('store/actions/groupViews'),
  updateGroupView: jest.fn(() => ({ type: 'TEST_UPDATE_GROUP_VIEW' }))
}))

const group = { id: '1', slug: 'g', settings: {} }
const customView = extra => ({
  id: '57683',
  type: 'custom',
  name: 'Webinar recordings',
  icon: 'ListFilter',
  settings: { postTypes: ['discussion'], searchText: 'webinardiscussions' },
  ...extra
})

function renderModal (view) {
  const onClose = jest.fn()
  render(<GroupViewSettingsModal view={view} group={group} onClose={onClose} />)
  return onClose
}

describe('GroupViewSettingsModal custom views', () => {
  beforeEach(() => updateGroupView.mockClear())

  it('keeps the view\'s topics when saved without changes', async () => {
    const onClose = renderModal(customView({ topics: ['webinardiscussions'] }))
    fireEvent.click(screen.getByText('Save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    expect(updateGroupView.mock.calls[0][0].topics).toEqual(['webinardiscussions'])
  })

  it('does not wipe topics when the view was loaded without them (#1841)', async () => {
    const onClose = renderModal(customView())
    fireEvent.click(screen.getByText('Save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    expect(updateGroupView).toHaveBeenCalledTimes(1)
    expect(updateGroupView.mock.calls[0][0].topics).toBeUndefined()
    expect(updateGroupView.mock.calls[0][0].settings.searchText).toBe('webinardiscussions')
  })

  it('saves topics added to a view that was loaded without them', async () => {
    const onClose = renderModal(customView())
    fireEvent.click(screen.getByTestId('add-topic'))
    fireEvent.click(screen.getByText('Save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    expect(updateGroupView.mock.calls[0][0].topics).toEqual(['garden'])
  })

  it('clears topics the user removed from a loaded view', async () => {
    const onClose = renderModal(customView({ topics: [] }))
    fireEvent.click(screen.getByText('Save'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    expect(updateGroupView.mock.calls[0][0].topics).toEqual([])
  })
})
