import React from 'react'
import { graphql, HttpResponse } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { act } from 'react-dom/test-utils'
import { render, screen, fireEvent, waitFor } from 'util/testing/reactTestingLibraryExtended'
import { withFakeSocket } from 'util/testing/fakeSocket'
import AskAxl from './AskAxl'

const group = { id: '7', slug: 'tended' }
const job = (status, extra = {}) => ({ id: 'job-1', kind: 'memberQuestion', status, result: null, error: null, errorCode: null, ...extra })

function serve (ask, jobs) {
  let asked = 0
  mockGraphqlServer.use(
    graphql.mutation('AskGroupQuestion', ask),
    graphql.query('FetchAiJob', () => {
      const next = jobs[Math.min(asked, jobs.length - 1)]
      asked += 1
      return HttpResponse.json({ data: { aiJob: next } })
    })
  )
  return { asked: () => asked }
}

const ask = text => {
  fireEvent.change(screen.getByTestId('ask-axl-input'), { target: { value: text } })
  fireEvent.click(screen.getByTestId('ask-axl-send'))
}

describe('AskAxl', () => {
  const getFakeSocket = withFakeSocket()

  it('shows Axl asking while the job runs, then the answer and the posts it used as soon as it is pushed', async () => {
    const server = serve(
      () => HttpResponse.json({ data: { askGroupQuestion: job('pending') } }),
      [job('running')]
    )
    render(<AskAxl group={group} />)
    ask('When is the tool library open?')

    expect(await screen.findByText('Asking...')).toBeInTheDocument()
    await waitFor(() => expect(server.asked()).toBe(1))
    act(() => getFakeSocket().emit('aiJobUpdated', job('done', { result: { text: 'On Saturdays.', posts: [{ id: '42', title: 'Tool library hours' }] } })))
    expect(await screen.findByTestId('ask-axl-answer')).toHaveTextContent('On Saturdays.')
    expect(screen.getByRole('link', { name: 'Tool library hours' })).toHaveAttribute('href', '/groups/tended/post/42')
    expect(screen.getByTestId('ask-axl-send')).toHaveTextContent('Ask')
  }, 15000)

  it('shows why when the job fails', async () => {
    serve(
      () => HttpResponse.json({ data: { askGroupQuestion: job('pending') } }),
      [job('failed', { error: 'Axl could not answer: the model is busy', errorCode: 'AI_JOB_FAILED' })]
    )
    render(<AskAxl group={group} />)
    ask('When?')

    expect(await screen.findByRole('alert', {}, { timeout: 8000 })).toHaveTextContent('Axl could not answer: the model is busy')
    expect(screen.queryByTestId('ask-axl-answer')).not.toBeInTheDocument()
  }, 15000)

  it('shows why when the question is refused before it is asked', async () => {
    serve(
      () => HttpResponse.json({ errors: [{ message: 'This group has used all of its AI tokens for this month.' }] }),
      []
    )
    render(<AskAxl group={group} />)
    ask('When?')

    expect(await screen.findByRole('alert')).toHaveTextContent('used all of its AI tokens')
  })
})
