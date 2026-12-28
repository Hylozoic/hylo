import React from 'react'
import { useSelector } from 'react-redux'
import { useNavigate } from 'react-router-dom'
import { graphql, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import MeQuery from 'graphql/queries/MeQuery'
import { groupWelcomeQuery } from 'routes/GroupWelcomeModal/GroupWelcomeModal.store'
import orm from 'store/models'
import { GROUP_ACCESSIBILITY, GROUP_TYPES, GROUP_VISIBILITY } from 'store/models/Group'
import getGroupForSlug from 'store/selectors/getGroupForSlug'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { AllTheProviders, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import SetupChecklist from './SetupChecklist'

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useLocation: jest.fn(() => ({ pathname: '/groups/new-group', search: '' })),
  useNavigate: jest.fn()
}))

const NOTHING_DONE = {
  isCreator: true,
  hasOtherMembers: false,
  hasPostByOthers: false,
  hasCreatorPost: false,
  hasEvent: false,
  hasInvitation: false
}
const ALL_DONE = { ...NOTHING_DONE, hasCreatorPost: true, hasEvent: true, hasInvitation: true }

const GROUP = {
  id: '1',
  name: 'New group',
  slug: 'new-group',
  memberCount: 1,
  visibility: GROUP_VISIBILITY.Protected,
  accessibility: GROUP_ACCESSIBILITY.Restricted,
  inviteLinks: [{ id: '9', accessCode: 'Abcdefghij', url: '/invite/Abcdefghij', grantAccess: true }]
}
const ADMINISTRATION = { id: '1', title: 'Administration' }
const ADD_MEMBERS = { id: '2', title: 'Add Members' }

// The menus read the group from the store, so it carries the checklist once that has loaded
function ConnectedChecklist () {
  const group = useSelector(state => getGroupForSlug(state, 'new-group'))
  return <SetupChecklist group={group} />
}

describe('SetupChecklist', () => {
  let requests, saved, navigate

  const setup = ({ checklist = NOTHING_DONE, group = {}, settings = {}, responsibilities = [ADMINISTRATION, ADD_MEMBERS] } = {}) => {
    const checklists = [].concat(checklist)
    mockGraphqlServer.use(
      graphql.operation(({ query, variables }) => {
        if (query.includes('query FetchGroupSetupChecklist')) {
          const setupChecklist = checklists[Math.min(requests, checklists.length - 1)]
          requests++
          return HttpResponse.json({ data: { group: { id: '1', setupChecklist } } })
        }
        if (query.includes('mutation UpdateMembershipSettings')) {
          saved.push(variables)
          return HttpResponse.json({ data: { updateMembership: { id: '5' } } })
        }
        if (query.includes('createInvitation')) {
          return HttpResponse.json({ data: { createInvitation: { invitations: [{ id: '3', email: 'a@example.com', error: null }] } } })
        }
        return HttpResponse.json({ data: {} })
      })
    )
    const session = orm.mutableSession(orm.getEmptyState())
    session.Group.create({ ...GROUP, ...group })
    session.Me.create({
      id: '10',
      name: 'Founder',
      memberships: [session.Membership.create({ id: '5', person: '10', group: '1', settings })],
      groupRoles: { items: [{ id: '7', groupId: '1', name: 'Administrator', active: true, responsibilities: { items: responsibilities } }] }
    })
    render(<ConnectedChecklist />, { wrapper: AllTheProviders({ orm: session.state, pending: {} }) })
  }
  const settled = () => new Promise(resolve => setTimeout(resolve, 50))
  const item = id => screen.getByTestId(`setup-checklist-${id}`)

  beforeEach(() => {
    requests = 0
    saved = []
    navigate = jest.fn()
    useNavigate.mockReturnValue(navigate)
  })

  it('shows three items to the founder of a new group', async () => {
    setup()
    expect(await screen.findByText('Get your group started')).toBeInTheDocument()
    expect(screen.getByText('0 of 3 done')).toBeInTheDocument()
    expect(item('invite')).toHaveTextContent('Invite people')
    expect(item('welcome-post')).toHaveTextContent('Write a welcome post')
    expect(item('first-event')).toHaveTextContent('Add a first event')
    expect(screen.queryByText('Done')).not.toBeInTheDocument()
  })

  it('stays when everything is done', async () => {
    setup({ checklist: ALL_DONE })
    expect(await screen.findByText('3 of 3 done')).toBeInTheDocument()
    expect(screen.getAllByText('Done')).toHaveLength(3)
  })

  it('leaves out the invite item for a founder who cannot invite', async () => {
    setup({ checklist: ALL_DONE, responsibilities: [ADMINISTRATION] })
    expect(await screen.findByText('2 of 2 done')).toBeInTheDocument()
    expect(screen.queryByTestId('setup-checklist-invite')).not.toBeInTheDocument()
  })

  it.each([
    ['someone else created the group', { isCreator: false }],
    ['someone else has joined', { hasOtherMembers: true }],
    ['someone else has posted', { hasPostByOthers: true }]
  ])('is hidden when %s', async (_, change) => {
    setup({ checklist: { ...NOTHING_DONE, ...change } })
    await waitFor(() => expect(requests).toBe(1))
    await settled()
    expect(screen.queryByTestId('setup-checklist')).not.toBeInTheDocument()
    expect(requests).toBe(1)
  })

  it.each([
    ['it was dismissed', { settings: { setupChecklistDismissedAt: '2026-12-01T10:00:00.000Z' } }],
    ['the group has a second member', { group: { memberCount: 2 } }],
    ['it is a space', { group: { type: GROUP_TYPES.space } }],
    ['the person is not an Administrator', { responsibilities: [ADD_MEMBERS] }],
    ['the group has not loaded', { group: { memberCount: undefined } }]
  ])('is hidden and fetches nothing when %s', async (_, options) => {
    setup(options)
    await settled()
    expect(screen.queryByTestId('setup-checklist')).not.toBeInTheDocument()
    expect(requests).toBe(0)
  })

  it('opens the composer as a discussion or an event', async () => {
    const user = userEvent.setup()
    setup()
    await user.click(await screen.findByTestId('setup-checklist-welcome-post'))
    expect(navigate).toHaveBeenLastCalledWith('/groups/new-group?newPostType=discussion&create=post')
    await user.click(item('first-event'))
    expect(navigate).toHaveBeenLastCalledWith('/groups/new-group?newPostType=event&create=post')
  })

  it('saves a dismissal and closes', async () => {
    const user = userEvent.setup()
    setup()
    await user.click(await screen.findByRole('button', { name: 'Dismiss setup checklist' }))
    expect(screen.queryByTestId('setup-checklist')).not.toBeInTheDocument()
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].groupId).toBe('1')
    expect(saved[0].data.settings).toEqual({ setupChecklistDismissedAt: expect.any(String) })
  })

  it('ticks the invite item when a link is copied in the invite dialog, and saves it once', async () => {
    const user = userEvent.setup()
    setup()
    await user.click(await screen.findByTestId('setup-checklist-invite'))
    const copy = await screen.findByText('Copy')
    await user.click(copy)
    expect(await screen.findByText('1 of 3 done')).toBeInTheDocument()
    await user.click(screen.getByText('Copied!'))
    await settled()
    expect(saved).toHaveLength(1)
    expect(saved[0].data.settings).toEqual({ setupChecklistInvitedAt: expect.any(String) })
  })

  it('refreshes after email invitations are sent', async () => {
    const user = userEvent.setup()
    setup({ checklist: [NOTHING_DONE, { ...NOTHING_DONE, hasInvitation: true }] })
    await user.click(await screen.findByTestId('setup-checklist-invite'))
    await user.type(await screen.findByPlaceholderText(/example@domain.com/), 'a@example.com')
    await user.click(screen.getByText('Send Invite'))
    expect(await screen.findByText('1 of 3 done')).toBeInTheDocument()
    expect(requests).toBe(2)
  })

  // Loading a membership replaces all its settings, so a query without the keys would bring a dismissed card back
  it('is kept by every query that reloads the settings of my memberships', () => {
    for (const query of [MeQuery.loc.source.body, groupWelcomeQuery]) {
      expect(query).toContain('setupChecklistDismissedAt')
      expect(query).toContain('setupChecklistInvitedAt')
    }
  })
})
