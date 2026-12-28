import React from 'react'
import userEvent from '@testing-library/user-event'
import { useSelector } from 'react-redux'
import getReturnToPath from 'store/selectors/getReturnToPath'
import { AllTheProviders, render, screen } from 'util/testing/reactTestingLibraryExtended'
import SignedOutJoinPrompt from './SignedOutJoinPrompt'

const mockNavigate = jest.fn()
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate
}))

const PATH = '/groups/garden/about?token=abc'

function StoredReturnPath () {
  return <div data-testid='stored'>{useSelector(getReturnToPath)}</div>
}

const show = invitation => render(
  <>
    <SignedOutJoinPrompt groupName='Garden Club' invitation={invitation} returnToPath={PATH} />
    <StoredReturnPath />
  </>,
  null,
  AllTheProviders()
)

beforeEach(() => mockNavigate.mockReset())

it('fills in the invited address at signup without putting it in the URL', async () => {
  show({ groupName: 'Garden Club', email: 'invited@example.com', invitedBy: { name: 'Ada', avatarUrl: null } })
  await userEvent.click(screen.getByRole('link', { name: /^Sign up to join/ }))
  expect(mockNavigate).toHaveBeenCalledWith('/signup', { state: { email: 'invited@example.com' } })
  expect(screen.getByTestId('stored')).toHaveTextContent(PATH)
})

it('invites to the group when the inviter is not known', () => {
  show({ groupName: 'Garden Club', email: 'invited@example.com', invitedBy: null })
  expect(screen.getByTestId('invitation-notice')).toHaveTextContent(/^You're invited to join/)
})
