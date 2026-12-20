import React from 'react'
import { graphql, HttpResponse } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { render, screen, fireEvent } from 'util/testing/reactTestingLibraryExtended'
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
  return () => variables
}

describe('ChatCatchUp', () => {
  it('shows Axl reading while the job runs, then the summary', async () => {
    const sent = serve([job('running'), job('done', { result: { text: 'People planned a picnic.', messagesRead: 4, notShared: 1 } })])
    render(<ChatCatchUp group={group} sincePostId='99' />)
    fireEvent.click(screen.getByTestId('chat-catch-up'))

    expect(await screen.findByText('Axl is reading the chat...')).toBeInTheDocument()
    const summary = await screen.findByTestId('chat-catch-up-summary', {}, { timeout: 8000 })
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
