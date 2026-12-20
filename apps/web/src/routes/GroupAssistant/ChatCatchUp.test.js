import React from 'react'
import { graphql, HttpResponse } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { act } from 'react-dom/test-utils'
import { render, screen, fireEvent, waitFor } from 'util/testing/reactTestingLibraryExtended'
import { withFakeSocket } from 'util/testing/fakeSocket'
import ChatCatchUp from './ChatCatchUp'

const group = { id: '8', slug: 'tended-chat' }
const job = (status, extra = {}) => ({ id: 'job-2', kind: 'memberChatSummary', status, result: null, error: null, errorCode: null, ...extra })

function serve (jobs) {
  let asked = 0
  let variables = null
  mockGraphqlServer.use(
    graphql.mutation('SummarizeGroupChat', ({ variables: sent }) => {
      variables = sent
      return HttpResponse.json({ data: { summarizeGroupChat: job('pending') } })
    }),
    graphql.query('FetchAiJob', () => {
      const next = jobs[Math.min(asked, jobs.length - 1)]
      asked += 1
      return HttpResponse.json({ data: { aiJob: next } })
    })
  )
  const sent = () => variables
  sent.asked = () => asked
  return sent
}

describe('ChatCatchUp', () => {
  const getFakeSocket = withFakeSocket()

  it('shows Axl reading while the job runs, then the summary as soon as it is pushed', async () => {
    const sent = serve([job('running')])
    render(<ChatCatchUp group={group} sincePostId='99' />)
    fireEvent.click(screen.getByTestId('chat-catch-up'))

    expect(await screen.findByText('Axl is reading the chat...')).toBeInTheDocument()
    await waitFor(() => expect(sent.asked()).toBe(1))
    act(() => getFakeSocket().emit('aiJobUpdated', job('done', { result: { text: 'People planned a picnic.', messagesRead: 4, notShared: 1 } })))
    const summary = await screen.findByTestId('chat-catch-up-summary')
    expect(summary).toHaveTextContent('People planned a picnic.')
    expect(summary).toHaveTextContent('Some messages are left out')
    expect(screen.queryByText('Axl is reading the chat...')).not.toBeInTheDocument()
    expect(sent()).toEqual({ groupId: '8', sincePostId: '99' })
  }, 15000)

  it('says there is nothing new when the chat is quiet', async () => {
    serve([job('done', { result: { text: '', messagesRead: 0, notShared: 0 } })])
    render(<ChatCatchUp group={group} />)
    fireEvent.click(screen.getByTestId('chat-catch-up'))

    expect(await screen.findByTestId('chat-catch-up-summary', {}, { timeout: 8000 })).toHaveTextContent('Nothing new to catch up on.')
  }, 15000)

  it('shows why when the job fails', async () => {
    serve([job('failed', { error: 'This group has used all of its AI tokens for this month.', errorCode: 'USAGE_LIMIT_REACHED' })])
    render(<ChatCatchUp group={group} />)
    fireEvent.click(screen.getByTestId('chat-catch-up'))

    expect(await screen.findByRole('alert', {}, { timeout: 8000 })).toHaveTextContent('used all of its AI tokens')
    expect(screen.queryByTestId('chat-catch-up-summary')).not.toBeInTheDocument()
  }, 15000)
})
