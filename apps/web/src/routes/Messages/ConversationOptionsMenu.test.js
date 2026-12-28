import React from 'react'
import { Route, Routes } from 'react-router-dom'
import { graphql, HttpResponse } from 'msw'
import { toast } from 'sonner'
import orm from 'store/models'
import { FETCH_THREADS } from 'store/constants'
import { buildKey } from 'store/reducers/queryResults'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { AllTheProviders, fireEvent, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import Header from './Header'

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

const me = { id: '1', name: 'Me' }
const ana = { id: '2', name: 'Ana' }
const bo = { id: '3', name: 'Bo' }

function renderHeader ({ participants = [me, ana, bo], inboxIds = ['10', '20'] } = {}) {
  const session = orm.mutableSession(orm.getEmptyState())
  session.Me.create(me)
  ;[me, ana, bo].forEach(person => session.Person.create(person))
  session.MessageThread.create({ id: '10', participants: ['1', '2', '3'], updatedAt: '2026-01-02' })
  session.MessageThread.create({ id: '20', participants: ['1', '2'], updatedAt: '2026-01-01' })
  const header = <Header currentUser={me} threadId='10' messageThread={{ id: '10', participants }} />
  return render(
    <Routes>
      <Route path='/messages/10' element={header} />
      <Route path='/messages/20' element={<div>Conversation 20</div>} />
      <Route path='/messages/30' element={<div>Conversation 30</div>} />
      <Route path='/messages/new' element={<div>New message screen</div>} />
    </Routes>,
    null,
    AllTheProviders({
      orm: session.state,
      queryResults: { [buildKey(FETCH_THREADS, { muted: false })]: { ids: inboxIds, total: inboxIds.length, hasMore: false } }
    }, ['/messages/10'])
  )
}

function openMenu () {
  fireEvent.keyDown(screen.getByRole('button', { name: 'Conversation options' }), { key: 'Enter' })
}

async function choose (name) {
  openMenu()
  fireEvent.click(await screen.findByRole('menuitem', { name }))
}

function mockMutation (field, { fails } = {}) {
  const calls = []
  mockGraphqlServer.use(
    graphql.operation(({ query, variables }) => {
      if (!query.includes(field)) return undefined
      calls.push(variables)
      return fails
        ? HttpResponse.json({ data: { [field]: null }, errors: [{ message: 'nope' }] })
        : HttpResponse.json({ data: { [field]: { success: true } } })
    })
  )
  return calls
}

function mockInbox (threadIds) {
  mockGraphqlServer.use(
    graphql.query('MessageThreadsQuery', () => HttpResponse.json({
      data: { me: { id: '1', messageThreads: { total: threadIds.length, hasMore: false, items: threadIds.map(id => ({ id, participants: [], messages: { items: [] } })) } } }
    }))
  )
}

describe('ConversationOptionsMenu', () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = jest.fn()
    window.HTMLElement.prototype.hasPointerCapture = jest.fn()
    window.HTMLElement.prototype.releasePointerCapture = jest.fn()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    window.confirm = jest.fn(() => true)
  })

  it('lists Block for each other participant, then Report, then Leave', async () => {
    renderHeader()
    openMenu()
    const items = await screen.findAllByRole('menuitem')
    expect(items.map(item => item.textContent)).toEqual(['Block Ana', 'Block Bo', 'Report to Hylo', 'Leave conversation'])
  })

  it('offers no Block for the Hylo bot', async () => {
    renderHeader({ participants: [me, { id: '13986', name: 'Hylo Axolotl' }] })
    openMenu()
    const items = await screen.findAllByRole('menuitem')
    expect(items.map(item => item.textContent)).toEqual(['Report to Hylo', 'Leave conversation'])
  })

  it('is only there in a conversation the viewer is in', () => {
    renderHeader({ participants: [ana, bo] })
    expect(screen.queryByRole('button', { name: 'Conversation options' })).not.toBeInTheDocument()
  })

  it('blocks after the confirmation the member profile uses, and stays in the conversation', async () => {
    const calls = mockMutation('blockUser')
    renderHeader()
    await choose('Block Bo')
    expect(window.confirm).toHaveBeenCalledWith('blockConfirmMessage')
    await waitFor(() => expect(calls).toEqual([{ blockedUserId: '3' }]))
    expect(screen.queryByText('Conversation 20')).not.toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('does nothing when the confirmation is declined', async () => {
    window.confirm = jest.fn(() => false)
    const blockCalls = mockMutation('blockUser')
    const leaveCalls = mockMutation('leaveMessageThread')
    renderHeader()
    await choose('Block Bo')
    await choose('Leave conversation')
    expect(window.confirm).toHaveBeenCalledTimes(2)
    expect(blockCalls).toEqual([])
    expect(leaveCalls).toEqual([])
  })

  it('shows an error toast when blocking fails', async () => {
    mockMutation('blockUser', { fails: true })
    renderHeader()
    await choose('Block Bo')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Something went wrong. Please try again.'))
  })

  it('leaves and opens the next most recent conversation', async () => {
    const calls = mockMutation('leaveMessageThread')
    renderHeader()
    await choose('Leave conversation')
    expect(await screen.findByText('Conversation 20')).toBeInTheDocument()
    expect(calls).toEqual([{ messageThreadId: '10' }])
  })

  it('looks up the next conversation when the inbox is not loaded', async () => {
    mockMutation('leaveMessageThread')
    mockInbox(['30'])
    renderHeader({ inboxIds: [] })
    await choose('Leave conversation')
    expect(await screen.findByText('Conversation 30')).toBeInTheDocument()
  })

  it('opens the new message screen after leaving the last conversation', async () => {
    mockMutation('leaveMessageThread')
    mockInbox([])
    renderHeader({ inboxIds: ['10'] })
    await choose('Leave conversation')
    expect(await screen.findByText('New message screen')).toBeInTheDocument()
  })

  it('shows an error toast and stays when leaving fails', async () => {
    mockMutation('leaveMessageThread', { fails: true })
    renderHeader()
    await choose('Leave conversation')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Something went wrong. Please try again.'))
    expect(screen.getByRole('button', { name: 'Conversation options' })).toBeInTheDocument()
  })

  it('reports the conversation to Hylo staff', async () => {
    const calls = mockMutation('reportToStaff')
    renderHeader()
    await choose('Report to Hylo')
    expect(await screen.findByTestId('staff-report-explainer')).toHaveTextContent('They will also see who is or was in this conversation, but never the messages.')
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    fireEvent.click(screen.getByRole('option', { name: 'Spam' }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Thanks. Your report went to the Hylo team.'))
    expect(calls).toEqual([{ data: { messageThreadId: '10', category: 'spam', text: '' } }])
  })
})
