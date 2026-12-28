import React from 'react'
import { graphql, HttpResponse } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { act } from 'react-dom/test-utils'
import { render, screen, fireEvent, waitFor } from 'util/testing/reactTestingLibraryExtended'
import { withFakeSocket } from 'util/testing/fakeSocket'
import GroupAssistant, { THREAD_RELOAD_MS } from './GroupAssistant'

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => ({ groupSlug: 'tended' })
}))
jest.mock('contexts/ViewHeaderContext', () => ({
  useViewHeader: () => ({ setHeaderDetails: jest.fn() })
}))
jest.mock('components/PostDialog', () => () => null)
jest.mock('hooks/useProFeature', () => () => true)
const mockGroup = { id: '7', slug: 'tended', name: 'Tended' }
const mockMe = { id: '1', name: 'Steward One' }
jest.mock('store/selectors/getGroupForSlug', () => () => mockGroup)
jest.mock('store/selectors/getMe', () => () => mockMe)

const now = new Date().toISOString()
const steward = { id: '101', authorType: 'steward', author: { id: '1', name: 'Steward One' }, text: 'Help me with a conflict', parts: [], createdAt: now }
const pendingAnswer = { id: '102', authorType: 'axl', author: null, status: 'pending', text: '', parts: [], createdAt: now }
const answer = { id: '102', authorType: 'axl', author: null, text: 'Both people are making points in good faith.', parts: [], postRefs: [], createdAt: now }

const assistant = (messages = []) => ({
  hasPro: true,
  hasFeature: true,
  configured: true,
  settings: { enabled: true, readableGroupIds: ['7'], followUps: false, shareLoad: false },
  spaces: [{ id: '7', name: 'Tended' }],
  stewards: [{ id: '1', name: 'Steward One' }],
  messages,
  myVoice: ''
})

const job = (status, extra = {}) => ({ id: 'job-1', kind: 'groupAssistantTurn', status, result: null, error: null, errorCode: null, ...extra })

function serve ({ thread = [], ask, jobs }) {
  let asked = 0
  mockGraphqlServer.use(
    graphql.query('GroupAssistant', () => HttpResponse.json({ data: { groupAssistant: assistant(thread) } })),
    graphql.mutation('AskGroupAssistant', ask),
    graphql.query('FetchAiJob', () => {
      const next = jobs[Math.min(asked, jobs.length - 1)]
      asked += 1
      return HttpResponse.json({ data: { aiJob: next } })
    })
  )
  return { asked: () => asked }
}

const ask = async text => {
  await screen.findByTestId('assistant-greeting')
  fireEvent.click(screen.getByRole('button', { name: text }))
}

describe('GroupAssistant', () => {
  const getFakeSocket = withFakeSocket()

  it('shows Axl writing while the job runs, then its answer as soon as it is pushed', async () => {
    const server = serve({
      ask: () => HttpResponse.json({ data: { askGroupAssistant: { messages: [steward, pendingAnswer], job: job('pending') } } }),
      jobs: [job('running')]
    })
    render(<GroupAssistant />)
    await ask('Help me with a conflict')

    expect(await screen.findByTestId('assistant-typing')).toBeInTheDocument()
    await waitFor(() => expect(server.asked()).toBe(1))
    act(() => getFakeSocket().emit('aiJobUpdated', job('done', { result: { message: answer, usage: { estimatedCostUsd: 0.03 } } })))
    expect(await screen.findByText('Both people are making points in good faith.')).toBeInTheDocument()
    expect(screen.queryByTestId('assistant-typing')).not.toBeInTheDocument()
    expect(screen.getByTestId('assistant-usage')).toHaveTextContent('$0.03')
    expect(server.asked()).toBe(1)
  })

  it('says the answer failed and keeps the steward message when the job fails', async () => {
    serve({
      ask: () => HttpResponse.json({ data: { askGroupAssistant: { messages: [steward, pendingAnswer], job: job('pending') } } }),
      jobs: [job('failed', { error: 'Axl could not answer: the model is busy', errorCode: 'AI_JOB_FAILED' })]
    })
    render(<GroupAssistant />)
    await ask('Help me with a conflict')

    expect(await screen.findByTestId('assistant-message-failed', {}, { timeout: 8000 })).toHaveTextContent('Axl could not answer: the model is busy')
    expect(screen.getByTestId('assistant-message-steward')).toHaveTextContent('Help me with a conflict')
    expect(screen.queryByTestId('assistant-typing')).not.toBeInTheDocument()
  }, 15000)

  it('takes the message back out and gives it back to edit when the server refuses it', async () => {
    serve({
      ask: () => HttpResponse.json({ errors: [{ message: 'This group has used all of its AI tokens for this month.' }] }),
      jobs: []
    })
    render(<GroupAssistant />)
    await screen.findByTestId('assistant-greeting')
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'What needs me?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(await screen.findByTestId('assistant-error')).toHaveTextContent('used all of its AI tokens')
    expect(screen.queryByTestId('assistant-message-steward')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('What needs me?')
  })

  const serveThreadAnsweredOnSecondLoad = () => {
    let loads = 0
    mockGraphqlServer.use(
      graphql.query('GroupAssistant', () => {
        loads += 1
        return HttpResponse.json({ data: { groupAssistant: assistant(loads < 2 ? [steward, pendingAnswer] : [steward, answer]) } })
      })
    )
    return { loads: () => loads }
  }

  it('keeps checking the thread for an answer that was still being written when the page opened', async () => {
    serveThreadAnsweredOnSecondLoad()
    render(<GroupAssistant />)

    expect(await screen.findByTestId('assistant-typing')).toBeInTheDocument()
    expect(await screen.findByText('Both people are making points in good faith.', {}, { timeout: THREAD_RELOAD_MS + 5000 })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('assistant-typing')).not.toBeInTheDocument())
  }, THREAD_RELOAD_MS + 10000)

  it('loads the thread again at once when one of this steward\'s jobs is pushed as finished', async () => {
    const server = serveThreadAnsweredOnSecondLoad()
    render(<GroupAssistant />)

    expect(await screen.findByTestId('assistant-typing')).toBeInTheDocument()
    await waitFor(() => expect(getFakeSocket().listenerCount('aiJobUpdated')).toBe(1))
    // Still running: nothing to load yet
    act(() => getFakeSocket().emit('aiJobUpdated', job('running')))
    expect(server.loads()).toBe(1)
    act(() => getFakeSocket().emit('aiJobUpdated', job('done', { result: { message: answer } })))
    expect(await screen.findByText('Both people are making points in good faith.')).toBeInTheDocument()
    expect(server.loads()).toBe(2)
    await waitFor(() => expect(getFakeSocket().listenerCount('aiJobUpdated')).toBe(0))
  })
})
