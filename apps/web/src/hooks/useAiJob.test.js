import React, { useState } from 'react'
import { graphql, HttpResponse } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { render, screen, fireEvent, waitFor } from 'util/testing/reactTestingLibraryExtended'
import AiJobSlowNotice from 'components/AiJobSlowNotice'
import { getSocket, setSocket } from 'client/websockets.js'
import useAiJob from './useAiJob'

const startThing = {
  type: 'START_THING',
  graphql: { query: 'mutation StartThing { startThing { id status } }' }
}

function Probe ({ options }) {
  const { run, pending, slow } = useAiJob(options)
  const [outcome, setOutcome] = useState('')
  const go = () => run(startThing, 'startThing')
    .then(result => setOutcome(`result: ${result.text}`))
    .catch(err => setOutcome(`error: ${err.message}`))
  return (
    <div>
      <button onClick={go}>Go</button>
      {pending && <span>working</span>}
      {slow && <AiJobSlowNotice />}
      <span data-testid='outcome'>{outcome}</span>
    </div>
  )
}

// A socket that tests can push events through
function fakeSocket () {
  const handlers = {}
  return {
    on: (event, handler) => { handlers[event] = [...(handlers[event] || []), handler] },
    off: (event, handler) => { handlers[event] = (handlers[event] || []).filter(h => h !== handler) },
    emit: (event, data) => (handlers[event] || []).forEach(h => h(data)),
    listenerCount: event => (handlers[event] || []).length
  }
}

describe('useAiJob', () => {
  let realSocket, socket
  beforeEach(() => {
    realSocket = getSocket()
    socket = fakeSocket()
    setSocket(socket)
  })
  afterEach(() => setSocket(realSocket))

  it('gives back the result as soon as the server pushes the finished job', async () => {
    let asked = 0
    mockGraphqlServer.use(
      graphql.mutation('StartThing', () => HttpResponse.json({ data: { startThing: { id: 'job-3', status: 'pending' } } })),
      graphql.query('FetchAiJob', ({ variables }) => {
        asked += 1
        return HttpResponse.json({ data: { aiJob: { id: variables.id, status: 'running', result: null, error: null, errorCode: null, kind: 'x' } } })
      })
    )
    // No fallback check would come within the test's time
    render(<Probe options={{ pollMs: 60 * 1000 }} />)
    fireEvent.click(screen.getByText('Go'))
    await waitFor(() => expect(asked).toBe(1))
    socket.emit('aiJobUpdated', { id: 'job-3', status: 'done', result: { text: 'Pushed' }, error: null, errorCode: null, kind: 'x' })
    await waitFor(() => expect(screen.getByTestId('outcome')).toHaveTextContent('result: Pushed'))
    expect(screen.queryByText('working')).not.toBeInTheDocument()
    expect(asked).toBe(1)
    expect(socket.listenerCount('aiJobUpdated')).toBe(0)
  })

  it('stops listening when the component goes away', async () => {
    mockGraphqlServer.use(
      graphql.mutation('StartThing', () => HttpResponse.json({ data: { startThing: { id: 'job-4', status: 'pending' } } })),
      graphql.query('FetchAiJob', ({ variables }) => HttpResponse.json({ data: { aiJob: { id: variables.id, status: 'running', result: null, error: null, errorCode: null, kind: 'x' } } }))
    )
    const { unmount } = render(<Probe options={{ pollMs: 60 * 1000 }} />)
    fireEvent.click(screen.getByText('Go'))
    await waitFor(() => expect(socket.listenerCount('aiJobUpdated')).toBe(1))
    unmount()
    await waitFor(() => expect(socket.listenerCount('aiJobUpdated')).toBe(0))
  })

  it('falls back to asking, and gives back the result when it is done', async () => {
    let asked = 0
    mockGraphqlServer.use(
      graphql.mutation('StartThing', () => HttpResponse.json({ data: { startThing: { id: 'job-1', status: 'pending' } } })),
      graphql.query('FetchAiJob', ({ variables }) => {
        asked += 1
        const job = asked < 2
          ? { id: variables.id, status: 'running', result: null, error: null, errorCode: null, kind: 'x' }
          : { id: variables.id, status: 'done', result: { text: 'Hello' }, error: null, errorCode: null, kind: 'x' }
        return HttpResponse.json({ data: { aiJob: job } })
      })
    )
    render(<Probe options={{ pollMs: 5 }} />)
    fireEvent.click(screen.getByText('Go'))
    expect(await screen.findByText('working')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('outcome')).toHaveTextContent('result: Hello'))
    expect(screen.queryByText('working')).not.toBeInTheDocument()
    expect(asked).toBe(2)
  })

  it('shows the slow notice while it takes longer than usual, and the failure message', async () => {
    let asked = 0
    mockGraphqlServer.use(
      graphql.mutation('StartThing', () => HttpResponse.json({ data: { startThing: { id: 'job-2', status: 'pending' } } })),
      graphql.query('FetchAiJob', ({ variables }) => {
        asked += 1
        const job = asked < 8
          ? { id: variables.id, status: 'running', result: null, error: null, errorCode: null, kind: 'x' }
          : { id: variables.id, status: 'failed', result: null, error: 'Axl could not answer: the model declined', errorCode: 'AI_JOB_FAILED', kind: 'x' }
        return HttpResponse.json({ data: { aiJob: job } })
      })
    )
    render(<Probe options={{ pollMs: 5, slowMs: 10 }} />)
    fireEvent.click(screen.getByText('Go'))
    expect(await screen.findByTestId('ai-job-slow-notice')).toHaveTextContent('This is taking longer than expected.')
    await waitFor(() => expect(screen.getByTestId('outcome')).toHaveTextContent('error: Axl could not answer: the model declined'))
    expect(screen.queryByTestId('ai-job-slow-notice')).not.toBeInTheDocument()
  })

  it('passes on a refusal from the mutation itself', async () => {
    mockGraphqlServer.use(
      graphql.mutation('StartThing', () => HttpResponse.json({ errors: [{ message: 'This group has used all of its AI tokens for this month.' }] }))
    )
    render(<Probe options={{ pollMs: 5 }} />)
    fireEvent.click(screen.getByText('Go'))
    await waitFor(() => expect(screen.getByTestId('outcome')).toHaveTextContent('error: This group has used all of its AI tokens for this month.'))
  })
})
