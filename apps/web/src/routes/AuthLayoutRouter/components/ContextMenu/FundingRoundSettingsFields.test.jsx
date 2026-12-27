import React from 'react'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { render } from 'util/testing/reactTestingLibraryExtended'
import FundingRoundSettingsFields from './FundingRoundSettingsFields'

jest.mock('components/HyloEditor', () => {
  const React = require('react')
  return { __esModule: true, default: React.forwardRef(() => null) }
})

jest.mock('components/ui/datetimepicker', () => ({
  DateTimePicker: () => null
}))

function renderFields (overrides = {}) {
  const props = {
    submissionDescriptor: 'Project',
    setSubmissionDescriptor: jest.fn(),
    submissionDescriptorPlural: 'Projects',
    setSubmissionDescriptorPlural: jest.fn(),
    submissionsOpenAt: null,
    setSubmissionsOpenAt: jest.fn(),
    submissionsCloseAt: null,
    setSubmissionsCloseAt: jest.fn(),
    votingOpensAt: null,
    setVotingOpensAt: jest.fn(),
    votingClosesAt: null,
    setVotingClosesAt: jest.fn(),
    votingMethod: 'token_allocation_constant',
    setVotingMethod: jest.fn(),
    totalTokens: 100,
    setTotalTokens: jest.fn(),
    tokenType: 'Vote',
    setTokenType: jest.fn(),
    minTokenAllocation: '',
    setMinTokenAllocation: jest.fn(),
    maxTokenAllocation: '40',
    setMaxTokenAllocation: jest.fn(),
    allowSelfVoting: false,
    setAllowSelfVoting: jest.fn(),
    allowLateJoiners: false,
    setAllowLateJoiners: jest.fn(),
    hideFinalResults: false,
    setHideFinalResults: jest.fn(),
    requireBudget: false,
    setRequireBudget: jest.fn(),
    showRealtimeSubmissions: false,
    setShowRealtimeSubmissions: jest.fn(),
    showRealtimeVotes: false,
    setShowRealtimeVotes: jest.fn(),
    submitterRoles: [],
    setSubmitterRoles: jest.fn(),
    voterRoles: [],
    setVoterRoles: jest.fn(),
    roles: [],
    ...overrides
  }
  render(<FundingRoundSettingsFields {...props} />)
  return props
}

describe('FundingRoundSettingsFields token limits', () => {
  it('labels the minimum with the token name and the maximum with its plural, both per unit term', () => {
    renderFields()
    expect(screen.getByLabelText('Total tokens')).toBeInTheDocument()
    expect(screen.getByLabelText('Token name')).toHaveValue('Vote')
    expect(screen.getByLabelText('Minimum Vote per Project')).toBeInTheDocument()
    expect(screen.getByLabelText('Maximum Votes per Project')).toBeInTheDocument()
  })

  it('keeps a token name that already ends in s for the maximum', () => {
    renderFields({ tokenType: 'Votes', submissionDescriptor: 'Submission' })
    expect(screen.getByLabelText('Minimum Votes per Submission')).toBeInTheDocument()
    expect(screen.getByLabelText('Maximum Votes per Submission')).toBeInTheDocument()
  })

  it('reports typed minimum and maximum amounts', async () => {
    const props = renderFields()
    await userEvent.type(screen.getByLabelText('Minimum Vote per Project'), '2')
    expect(props.setMinTokenAllocation).toHaveBeenCalled()
    await userEvent.clear(screen.getByLabelText('Maximum Votes per Project'))
    expect(props.setMaxTokenAllocation).toHaveBeenCalled()
  })
})
