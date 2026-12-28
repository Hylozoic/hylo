import React from 'react'
import { graphql, HttpResponse } from 'msw'
import orm from 'store/models'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { toast } from 'sonner'
import { AllTheProviders, fireEvent, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import MembershipRequestsTab from './MembershipRequestsTab'

const group = { id: '1', name: 'Garden Club', slug: 'garden', joinQuestions: [] }

function joinRequest (id, user, invitedBy) {
  return {
    id,
    status: 0,
    createdAt: null,
    questionAnswers: [],
    group: { id: group.id, slug: group.slug },
    invitedBy,
    user: { ...user, avatarUrl: null, skills: { items: [] } }
  }
}

function providers () {
  const ormSession = orm.mutableSession(orm.getEmptyState())
  ormSession.Me.create({ id: '10', name: 'Steward' })
  return AllTheProviders({ orm: ormSession.state, pending: {} })
}

describe('MembershipRequestsTab', () => {
  it('lists pending requests', async () => {
    let requestedGroupId
    mockGraphqlServer.use(
      graphql.query('FetchJoinRequests', ({ variables }) => {
        requestedGroupId = variables.groupId
        return HttpResponse.json({
          data: {
            joinRequests: {
              total: 2,
              hasMore: false,
              items: [
                joinRequest('5', { id: '2', name: 'Grace Newcomer' }, { id: '7', name: 'Ada Member', avatarUrl: null }),
                joinRequest('6', { id: '3', name: 'Lin Walkin' }, null)
              ]
            }
          }
        })
      })
    )

    render(<MembershipRequestsTab group={group} />, null, providers())

    expect(await screen.findByText('Grace Newcomer')).toBeInTheDocument()
    expect(requestedGroupId).toBe(group.id)
    expect(screen.getByText('Lin Walkin')).toBeInTheDocument()
  })

  it('says why a blocked person can\'t be accepted', async () => {
    const toastError = jest.spyOn(toast, 'error').mockImplementation(() => {})
    mockGraphqlServer.use(
      graphql.operation(({ query }) => HttpResponse.json(query.includes('acceptJoinRequest')
        ? { data: { acceptJoinRequest: null }, errors: [{ message: 'x', extensions: { code: 'MEMBER_BLOCKED' } }] }
        : { data: { joinRequests: { total: 1, hasMore: false, items: [joinRequest('5', { id: '2', name: 'Blake Member' }, null)] } } }
      ))
    )
    render(<MembershipRequestsTab group={group} />, null, providers())
    await screen.findByText('Blake Member')
    fireEvent.click(screen.getByText('Welcome'))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('This person is blocked. Remove the block first.'))
    expect(screen.getByText('Blake Member')).toBeInTheDocument()
    toastError.mockRestore()
  })
})
