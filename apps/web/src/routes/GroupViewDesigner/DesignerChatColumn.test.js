import React from 'react'
import { useParams } from 'react-router-dom'
import { act } from 'react-dom/test-utils'
import { render, screen, fireEvent, waitFor } from 'util/testing/reactTestingLibraryExtended'
import { DESIGN_GROUP_VIEW_TURN } from 'store/actions/designGroupViewTurn'
import { SUGGEST_GROUP_VIEWS } from 'store/actions/suggestGroupViews'
import { FETCH_AI_JOB } from 'store/actions/fetchAiJob'
import { withFakeSocket } from 'util/testing/fakeSocket'
import { designerSessionKey, getDesignerSession, resetDesignerSession, updateDesignerSession } from './designerSession'
import DesignerChatColumn from './DesignerChatColumn'

const mockDispatch = jest.fn()
jest.mock('react-redux', () => ({
  ...jest.requireActual('react-redux'),
  useDispatch: () => mockDispatch
}))
jest.mock('store/selectors/getGroupForSlug', () => () => ({ id: '7', slug: 'garden', name: 'Garden', proFeatures: { designedViews: true } }))
jest.mock('store/selectors/getMe', () => () => ({ id: '1', name: 'Sam Steward', avatarUrl: null }))
jest.mock('hooks/useGroupViews', () => () => [])
jest.mock('./storeDesignerSession', () => ({
  storeDesignerSession: jest.fn(() => Promise.resolve()),
  isDesignSessionChanged: () => false
}))

const key = designerSessionKey('7', 'new')
const view = { version: 1, blocks: [{ type: 'heading', text: 'Welcome', level: 1 }] }

// The mutation starts a background job; asking for it gives `finished`
function answerWithJob (field, finished) {
  mockDispatch.mockImplementation(async action => {
    if (action.type === DESIGN_GROUP_VIEW_TURN || action.type === SUGGEST_GROUP_VIEWS) {
      return { type: action.type, payload: { data: { [field]: { id: 'job-1', status: 'pending' } } } }
    }
    if (action.type === FETCH_AI_JOB) return { type: action.type, payload: { data: { aiJob: { id: 'job-1', ...finished } } } }
    return { type: action.type, payload: {} }
  })
}

// The job is still running when the page first asks; then the server pushes it finished
const running = field => answerWithJob(field, { status: 'running' })
async function pushFinished (socket, result) {
  await waitFor(() => expect(mockDispatch.mock.calls.map(([action]) => action.type)).toContain(FETCH_AI_JOB))
  act(() => socket.emit('aiJobUpdated', { id: 'job-1', status: 'done', result, error: null, errorCode: null }))
}

const send = text => {
  fireEvent.change(screen.getByTestId('designer-message'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}

describe('DesignerChatColumn', () => {
  const getFakeSocket = withFakeSocket()

  beforeEach(() => {
    useParams.mockReturnValue({ groupSlug: 'garden', viewId: 'new' })
    mockDispatch.mockReset()
    updateDesignerSession(key, { loaded: true })
  })

  afterEach(() => resetDesignerSession(key))

  it('shows that Axl is designing while the job runs, then its reply and the page', async () => {
    running('designGroupViewTurn')
    render(<DesignerChatColumn />)
    send('A welcome page')

    expect(await screen.findByText('Designing... this usually takes about 10 seconds.')).toBeInTheDocument()
    await pushFinished(getFakeSocket(), { reply: 'Here is a welcome page.', name: 'Welcome', view, usage: null })
    expect(await screen.findByText('Here is a welcome page.')).toBeInTheDocument()
    expect(screen.queryByText('Designing... this usually takes about 10 seconds.')).not.toBeInTheDocument()
    expect(mockDispatch.mock.calls.map(([action]) => action.type)).toEqual([DESIGN_GROUP_VIEW_TURN, FETCH_AI_JOB])
    expect(getDesignerSession(key)).toMatchObject({ design: view, name: 'Welcome', dirty: true, sending: false, slow: false })
  })

  it('shows why a turn failed and gives the message back to edit', async () => {
    answerWithJob('designGroupViewTurn', { status: 'failed', error: 'The design could not be made: The design took too long', errorCode: 'AI_JOB_FAILED' })
    render(<DesignerChatColumn />)
    send('A welcome page')

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent('The design could not be made: The design took too long')
    expect(screen.getByTestId('designer-message')).toHaveValue('A welcome page')
    expect(getDesignerSession(key)).toMatchObject({ messages: [], sending: false, design: null })
  })

  it('carries on waiting when the steward leaves the designer, so the answer is there when they come back', async () => {
    running('designGroupViewTurn')
    const { unmount } = render(<DesignerChatColumn />)
    send('A welcome page')
    await waitFor(() => expect(getDesignerSession(key).sending).toBe(true))
    unmount()
    // Pushed after the designer has gone
    await pushFinished(getFakeSocket(), { reply: 'Done while you were away.', name: 'Welcome', view, usage: null })

    await waitFor(() => expect(getDesignerSession(key).sending).toBe(false), { timeout: 5000 })
    render(<DesignerChatColumn />)
    expect(screen.getByText('Done while you were away.')).toBeInTheDocument()
  })

  it('waits for suggestions the same way', async () => {
    running('suggestGroupViews')
    render(<DesignerChatColumn />)
    fireEvent.click(screen.getByTestId('designer-suggest-views'))

    await waitFor(() => expect(screen.getByTestId('designer-suggest-views')).toHaveTextContent('Looking at your group...'))
    await pushFinished(getFakeSocket(), { reply: 'Requests are piling up.', suggestions: [{ name: 'Lend a Hand', why: 'Many requests', prompt: 'A page of open requests' }], usage: null })
    expect(await screen.findByText('Lend a Hand')).toBeInTheDocument()
  })
})
