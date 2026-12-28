import React from 'react'
import { toast } from 'sonner'
import orm from 'store/models'
import { AllTheProviders, render, screen, fireEvent, waitFor } from 'util/testing/reactTestingLibraryExtended'
import { createModerationAction } from 'store/actions/moderationActions'
import FlagGroupContent from './index'

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))
jest.mock('store/actions/fetchPlatformAgreements', () => () => ({ type: 'NOOP' }))
jest.mock('store/actions/moderationActions', () => ({ createModerationAction: jest.fn() }))

function providers () {
  const session = orm.mutableSession(orm.getEmptyState())
  session.Me.create({ id: '1' })
  session.Group.create({ id: 'g1', name: 'Garden Club', slug: 'garden-club' })
  session.PlatformAgreement.create({ id: 'p1', text: 'No threats', type: 'anywhere' })
  return AllTheProviders({ orm: session.state, pending: {} })
}

const submitButton = () => screen.getByRole('button', { name: 'Submit' })

function renderForm (props) {
  const onClose = jest.fn()
  render(<FlagGroupContent groupNames={['Garden Club']} onClose={onClose} {...props} />, { wrapper: providers() })
  return onClose
}

const comment = { type: 'comment', linkData: { id: 'post1', commentId: 'c1', slug: 'garden-club', type: 'comment' } }
const post = { type: 'post', linkData: { id: 'post1', slug: 'garden-club', type: 'post' } }

describe('FlagGroupContent', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    createModerationAction.mockReturnValue({ type: 'NOOP' })
  })

  it.each([['comment', comment], ['post', post]])('needs an explanation and an agreement to report a %s', (_, props) => {
    renderForm(props)
    fireEvent.click(screen.getByText('No threats'))
    expect(submitButton()).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '   ' } })
    expect(submitButton()).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Rude reply' } })
    expect(submitButton()).toBeEnabled()
  })

  it('reports the comment to the given group, in words about a comment', async () => {
    const onClose = renderForm(comment)
    expect(screen.getByRole('heading', { name: 'Report comment' })).toBeInTheDocument()
    expect(screen.getByText('flaggingCommentExplainer')).toBeInTheDocument()
    expect(screen.queryByText('flaggingExplainer')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('No threats'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Rude reply' } })
    fireEvent.click(submitButton())

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(createModerationAction).toHaveBeenCalledWith({
      text: 'Rude reply',
      postId: 'post1',
      commentId: 'c1',
      groupId: 'g1',
      agreements: [],
      platformAgreements: ['p1'],
      anonymous: false
    }, { slugs: ['garden-club'] })
    expect(toast.success).toHaveBeenCalled()
  })

  it('leaves commentId out of a post report', async () => {
    const onClose = renderForm(post)
    expect(screen.getByRole('heading', { name: 'Explanation for Flagging' })).toBeInTheDocument()
    fireEvent.click(screen.getByText('No threats'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Rude' } })
    fireEvent.click(submitButton())
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(createModerationAction.mock.calls[0][0]).not.toHaveProperty('commentId')
  })

  it('stays open with the text when the report fails', async () => {
    createModerationAction.mockReturnValue({ type: 'FAILS', payload: Promise.reject(new Error('nope')) })
    const onClose = renderForm(comment)
    fireEvent.click(screen.getByText('No threats'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Rude reply' } })
    fireEvent.click(submitButton())

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Something went wrong. Please try again.'))
    expect(onClose).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox')).toHaveValue('Rude reply')
    expect(submitButton()).toBeEnabled()
  })
})
