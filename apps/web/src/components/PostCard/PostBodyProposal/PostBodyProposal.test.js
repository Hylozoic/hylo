/* eslint-env jest */
import React from 'react'
import { render, screen, fireEvent, act } from 'util/testing/reactTestingLibraryExtended'
import PostBodyProposal from './PostBodyProposal'

const mockDispatch = jest.fn()
jest.mock('react-redux', () => ({
  ...jest.requireActual('react-redux'),
  useDispatch: () => mockDispatch
}))

const buildProposal = (overrides = {}) => ({
  id: '1',
  groups: [],
  proposalStatus: 'completed',
  votingMethod: 'single',
  proposalOptions: [],
  proposalVotes: { items: [] },
  isAnonymousVote: false,
  proposalOutcome: 'Adopted',
  startTime: null,
  endTime: null,
  quorum: 0,
  fulfilledAt: null,
  ...overrides
})

describe('PostBodyProposal outcome', () => {
  it('shows the outcome once voting has completed on its own', () => {
    render(<PostBodyProposal post={buildProposal()} currentUser={{ id: '1' }} />)
    expect(screen.getByTestId('proposal-outcome')).toHaveTextContent('Outcome: Adopted')
  })

  it('shows the outcome when the author completed the proposal', () => {
    render(<PostBodyProposal post={buildProposal({ proposalStatus: 'casual', fulfilledAt: '2026-09-01T00:00:00.000Z' })} currentUser={{ id: '1' }} />)
    expect(screen.getByTestId('proposal-outcome')).toHaveTextContent('Outcome: Adopted')
  })

  it('hides the outcome while voting is open', () => {
    render(<PostBodyProposal post={buildProposal({ proposalStatus: 'voting' })} currentUser={{ id: '1' }} />)
    expect(screen.queryByTestId('proposal-outcome')).not.toBeInTheDocument()
  })
})

describe('PostBodyProposal voting', () => {
  const currentUser = { id: '1', name: 'Voter', avatarUrl: '' }
  const option = { id: '10', text: 'Yes', emoji: '' }
  const votingProposal = (votes = []) => buildProposal({
    proposalStatus: 'voting',
    proposalOutcome: null,
    proposalOptions: [option],
    proposalVotes: { items: votes }
  })

  let resolveVote
  beforeEach(() => {
    mockDispatch.mockReset()
    mockDispatch.mockImplementation(action => new Promise(resolve => { resolveVote = () => resolve(action) }))
  })

  it('submits only one vote on a quick double click', async () => {
    const { rerender } = render(<PostBodyProposal post={votingProposal()} currentUser={currentUser} />)
    fireEvent.click(screen.getByText('Yes'))
    // The optimistic update re-renders the proposal with the new vote before the second click
    rerender(<PostBodyProposal post={votingProposal([{ id: 'v1', optionId: option.id, user: currentUser }])} currentUser={currentUser} />)
    fireEvent.click(screen.getByText('Yes'))

    expect(mockDispatch).toHaveBeenCalledTimes(1)
    expect(mockDispatch.mock.calls[0][0].type).toBe('ADD_PROPOSAL_VOTE')
  })

  it('accepts the next click once the vote has been saved', async () => {
    const { rerender } = render(<PostBodyProposal post={votingProposal()} currentUser={currentUser} />)
    fireEvent.click(screen.getByText('Yes'))
    rerender(<PostBodyProposal post={votingProposal([{ id: 'v1', optionId: option.id, user: currentUser }])} currentUser={currentUser} />)
    await act(async () => { resolveVote() })
    fireEvent.click(screen.getByText('Yes'))

    expect(mockDispatch).toHaveBeenCalledTimes(2)
    expect(mockDispatch.mock.calls[1][0].type).toBe('REMOVE_PROPOSAL_VOTE')
  })
})
