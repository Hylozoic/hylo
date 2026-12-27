import React from 'react'
import { useLocation } from 'react-router-dom'
import orm from 'store/models'
import { AllTheProviders, fireEvent, render, screen } from 'util/testing/reactTestingLibraryExtended'
import CreatePostModal from './CreatePostModal'

jest.mock('components/PostEditor', () => {
  const React = require('react')
  return React.forwardRef(function MockPostEditor ({ afterSave, onCancel, onCarriedContentDeclined }) {
    return (
      <div>
        Post Editor
        <button onClick={() => onCarriedContentDeclined()}>mock draft loaded</button>
        <button onClick={() => afterSave({ id: '9' })}>mock save</button>
        <button onClick={onCancel}>mock cancel</button>
      </div>
    )
  })
})

function testProviders () {
  const ormSession = orm.mutableSession(orm.getEmptyState())
  ormSession.Me.create({ id: '1' })
  return AllTheProviders({ orm: ormSession.state })
}

it('renders nothing when create is not open', () => {
  useLocation.mockReturnValue({ pathname: '/all/all', search: '' })

  const { container } = render(
    <CreatePostModal />,
    { wrapper: testProviders() }
  )

  expect(container.querySelector('#create-modal-content')).not.toBeInTheDocument()
})

it('renders the post editor when create=post', () => {
  useLocation.mockReturnValue({ pathname: '/all/all', search: '?create=post' })

  render(
    <CreatePostModal />,
    { wrapper: testProviders() }
  )

  expect(screen.getByText('Post Editor')).toBeInTheDocument()
})

describe('closing', () => {
  let navigate
  beforeEach(() => {
    navigate = jest.fn()
    jest.spyOn(require('react-router-dom'), 'useNavigate').mockReturnValue(navigate)
    useLocation.mockReturnValue({ pathname: '/groups/garden/tasks', search: '?v=kanban&create=post&newPostType=task&newTaskStatusId=11' })
  })
  afterEach(() => {
    require('react-router-dom').useNavigate.mockRestore()
  })

  it('after a save, goes back to the page under it, saying the post was saved', () => {
    render(<CreatePostModal />, { wrapper: testProviders() })
    fireEvent.click(screen.getByText('mock save'))
    expect(navigate).toHaveBeenCalledWith('/groups/garden/tasks?v=kanban', { replace: true, state: { postSaved: true } })
  })

  it('after saving a draft loaded in place of the text the board sent, says the text was not used', () => {
    render(<CreatePostModal />, { wrapper: testProviders() })
    fireEvent.click(screen.getByText('mock draft loaded'))
    fireEvent.click(screen.getByText('mock save'))
    expect(navigate).toHaveBeenCalledWith('/groups/garden/tasks?v=kanban', { replace: true, state: { postSaved: true, carriedTitleDeclined: true } })
  })

  it('when cancelled, goes back to the page under it without saying so', () => {
    render(<CreatePostModal />, { wrapper: testProviders() })
    fireEvent.click(screen.getByText('mock cancel'))
    expect(navigate).toHaveBeenCalledWith('/groups/garden/tasks?v=kanban', { replace: true, state: undefined })
  })
})
