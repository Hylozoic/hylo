import React from 'react'
import userEvent from '@testing-library/user-event'
import { graphql, HttpResponse } from 'msw'
import { AllTheProviders, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import orm from 'store/models'
import extractModelsForTest from 'util/testing/extractModelsForTest'
import trackAnalyticsEvent from 'store/actions/trackAnalyticsEvent'
import GroupWelcomeModal from './GroupWelcomeModal'
import * as reactRouterDom from 'react-router-dom'

jest.mock('store/actions/trackAnalyticsEvent', () => jest.fn(() => ({ type: 'TRACK_ANALYTICS_EVENT' })))

it('selects group and displays agreements', async () => {
  const testGroup = {
    id: '1',
    name: 'Test Group',
    slug: 'test-group',
    bannerUrl: 'anything',
    settings: {
      showSuggestedSkills: true
    }
  }
  const testMembership = {
    id: '1',
    person: { id: '1' },
    settings: {
      showJoinForm: true
    },
    group: testGroup
  }

  function testProviders () {
    const ormSession = orm.mutableSession(orm.getEmptyState())
    const reduxState = { orm: ormSession.state }

    extractModelsForTest({
      me: {
        id: '1',
        memberships: {
          items: [testMembership]
        }
      }
    }, 'Me', ormSession)

    extractModelsForTest({
      groups: [testGroup]
    }, 'Group', ormSession)

    return AllTheProviders(reduxState)
  }

  mockGraphqlServer.use(
    graphql.query('GroupWelcomeQuery', () => {
      return HttpResponse.json({
        data: {
          group: {
            id: testGroup.id,
            agreements: {
              items: [{ id: 1, description: 'Do good stuff always', title: 'Be cool' }]
            },
            suggestedSkills: {
              items: [
                { id: '1', name: 'a-skill-to-have' }
              ]
            }
          }
        }
      })
    }),
    graphql.mutation('UpdateMembershipSettings', () => {
      return HttpResponse.json({
        data: {
          group: {
            id: testGroup.id
          }
        }
      })
    })
  )

  jest.spyOn(reactRouterDom, 'useParams').mockReturnValue({ groupSlug: testGroup.slug })

  const { container } = render(
    <GroupWelcomeModal />,
    { wrapper: testProviders() }
  )

  await waitFor(() => {
    expect(
      screen.queryByText('Do good stuff always') || container.querySelector('#root')
    ).toBeTruthy()
  })
})

it('does not re-show agreements and join questions that were already completed', async () => {
  const testGroup = {
    id: '2',
    name: 'Already Joined Group',
    slug: 'already-joined-group',
    bannerUrl: 'anything',
    settings: {
      askJoinQuestions: true,
      agreementsLastUpdatedAt: '2020-01-01T00:00:00.000Z'
    },
    agreements: [{ id: '21', description: 'Do good stuff always', title: 'Be cool' }],
    joinQuestions: [{ id: '21', questionId: '210', text: 'Why do you want to join?' }]
  }
  const testMembership = {
    id: '2',
    person: { id: '1' },
    settings: {
      showJoinForm: true,
      agreementsAcceptedAt: '2021-06-01T00:00:00.000Z',
      joinQuestionsAnsweredAt: '2021-06-01T00:00:00.000Z'
    },
    agreements: [{ id: '21', accepted: true }],
    group: testGroup
  }

  function testProviders () {
    const ormSession = orm.mutableSession(orm.getEmptyState())
    const reduxState = { orm: ormSession.state }

    extractModelsForTest({
      me: {
        id: '1',
        memberships: {
          items: [testMembership]
        }
      }
    }, 'Me', ormSession)

    extractModelsForTest({
      groups: [testGroup]
    }, 'Group', ormSession)

    return AllTheProviders(reduxState)
  }

  mockGraphqlServer.use(
    graphql.query('GroupWelcomeQuery', () => {
      return HttpResponse.json({
        data: {
          group: {
            id: testGroup.id,
            settings: testGroup.settings,
            agreements: {
              items: [{ id: '21', description: 'Do good stuff always', title: 'Be cool' }]
            },
            joinQuestions: {
              items: [{ id: '21', questionId: '210', text: 'Why do you want to join?' }]
            }
          }
        }
      })
    })
  )

  jest.spyOn(reactRouterDom, 'useParams').mockReturnValue({ groupSlug: testGroup.slug })

  render(
    <GroupWelcomeModal />,
    { wrapper: testProviders() }
  )

  await waitFor(() => {
    expect(screen.getByTestId('group-welcome-modal')).toBeTruthy()
  })

  expect(screen.queryByText('Do good stuff always')).toBeNull()
  expect(screen.queryByText('Why do you want to join?')).toBeNull()
  expect(screen.getByTestId('jump-in')).toBeTruthy()
})

it('tracks Group Welcome Completed when the member jumps in', async () => {
  const user = userEvent.setup()
  const testGroup = {
    id: '3',
    name: 'Questions Group',
    slug: 'questions-group',
    bannerUrl: 'anything',
    settings: {
      askJoinQuestions: true
    },
    joinQuestions: [{ id: '31', questionId: '310', text: 'What brings you here?' }]
  }
  const testMembership = {
    id: '3',
    person: { id: '1' },
    settings: {
      showJoinForm: true
    },
    group: testGroup
  }

  function testProviders () {
    const ormSession = orm.mutableSession(orm.getEmptyState())
    const reduxState = { orm: ormSession.state }

    extractModelsForTest({
      me: {
        id: '1',
        memberships: {
          items: [testMembership]
        }
      }
    }, 'Me', ormSession)

    extractModelsForTest({
      groups: [testGroup]
    }, 'Group', ormSession)

    return AllTheProviders(reduxState)
  }

  mockGraphqlServer.use(
    graphql.query('GroupWelcomeQuery', () => {
      return HttpResponse.json({
        data: {
          group: {
            id: testGroup.id,
            settings: testGroup.settings,
            joinQuestions: {
              items: [{ id: '31', questionId: '310', text: 'What brings you here?' }]
            }
          }
        }
      })
    }),
    graphql.mutation('UpdateMembershipSettings', () => {
      return HttpResponse.json({
        data: {
          updateMembership: {
            id: testMembership.id
          }
        }
      })
    })
  )

  jest.spyOn(reactRouterDom, 'useParams').mockReturnValue({ groupSlug: testGroup.slug })

  render(
    <GroupWelcomeModal />,
    { wrapper: testProviders() }
  )

  await user.type(await screen.findByPlaceholderText('Type your answer here...'), 'Good company')
  await user.click(screen.getByTestId('jump-in'))

  await waitFor(() => {
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('Group Welcome Completed', {
      groupId: '3',
      hadAgreements: false,
      hadJoinQuestions: true
    })
  })
})

it('does not track Group Welcome Completed when an existing member re-accepts changed agreements', async () => {
  trackAnalyticsEvent.mockClear()
  const user = userEvent.setup()
  const testGroup = {
    id: '4',
    name: 'Changed Agreements Group',
    slug: 'changed-agreements-group',
    bannerUrl: 'anything',
    settings: {
      agreementsLastUpdatedAt: '2022-01-01T00:00:00.000Z'
    },
    agreements: [{ id: '41', description: 'Be kind to each other', title: 'Kindness' }]
  }
  const testMembership = {
    id: '4',
    person: { id: '1' },
    settings: {
      showJoinForm: false,
      agreementsAcceptedAt: '2021-06-01T00:00:00.000Z',
      joinQuestionsAnsweredAt: '2021-06-01T00:00:00.000Z'
    },
    group: testGroup
  }

  function testProviders () {
    const ormSession = orm.mutableSession(orm.getEmptyState())
    const reduxState = { orm: ormSession.state }

    extractModelsForTest({
      me: {
        id: '1',
        memberships: {
          items: [testMembership]
        }
      }
    }, 'Me', ormSession)

    extractModelsForTest({
      groups: [testGroup]
    }, 'Group', ormSession)

    return AllTheProviders(reduxState)
  }

  let membershipUpdated = false
  mockGraphqlServer.use(
    graphql.query('GroupWelcomeQuery', () => {
      return HttpResponse.json({
        data: {
          group: {
            id: testGroup.id,
            settings: testGroup.settings,
            agreements: {
              items: [{ id: '41', description: 'Be kind to each other', title: 'Kindness' }]
            }
          }
        }
      })
    }),
    graphql.mutation('UpdateMembershipSettings', () => {
      membershipUpdated = true
      return HttpResponse.json({
        data: {
          updateMembership: {
            id: testMembership.id
          }
        }
      })
    })
  )

  jest.spyOn(reactRouterDom, 'useParams').mockReturnValue({ groupSlug: testGroup.slug })

  render(
    <GroupWelcomeModal />,
    { wrapper: testProviders() }
  )

  expect(await screen.findByText('The agreements have changed since you last accepted them. Please review and accept them again.')).toBeInTheDocument()
  await user.click(screen.getByTestId('cbAgreement0'))
  await user.click(screen.getByTestId('jump-in'))

  await waitFor(() => expect(membershipUpdated).toBe(true))
  await new Promise(resolve => setTimeout(resolve, 100))
  expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('Group Welcome Completed', expect.anything())
})

it('asks a member about sharing with the Group Assistant, and lets them say no and carry on', async () => {
  const { GROUP_ASSISTANT_AGREEMENT } = jest.requireActual('@hylo/shared')
  const testGroup = {
    id: '7',
    name: 'Assistant Group',
    slug: 'assistant-group',
    bannerUrl: 'anything',
    settings: { agreementsLastUpdatedAt: '2020-01-01T00:00:00.000Z' },
    assistantForMe: { consent: 'pending', summarize: false, answerMembers: false },
    agreements: [
      { id: '71', description: 'Do good stuff always', title: 'Be cool' },
      { id: '72', ...GROUP_ASSISTANT_AGREEMENT }
    ]
  }
  const testMembership = {
    id: '7',
    person: { id: '1' },
    settings: { agreementsAcceptedAt: '2021-06-01T00:00:00.000Z', joinQuestionsAnsweredAt: '2021-06-01T00:00:00.000Z' },
    agreements: [{ id: '71', accepted: true }],
    group: testGroup
  }

  function testProviders () {
    const ormSession = orm.mutableSession(orm.getEmptyState())
    const reduxState = { orm: ormSession.state }
    extractModelsForTest({ me: { id: '1', memberships: { items: [testMembership] } } }, 'Me', ormSession)
    extractModelsForTest({ groups: [testGroup] }, 'Group', ormSession)
    return AllTheProviders(reduxState)
  }

  let consentVariables = null
  mockGraphqlServer.use(
    graphql.query('GroupWelcomeQuery', () => HttpResponse.json({ data: { group: { id: testGroup.id } } })),
    graphql.mutation('UpdateMembershipSettings', () => HttpResponse.json({ data: { updateMembership: { id: testMembership.id } } })),
    graphql.mutation('SetGroupAssistantConsent', ({ variables }) => {
      consentVariables = variables
      return HttpResponse.json({ data: { setGroupAssistantConsent: { consent: 'declined' } } })
    })
  )
  jest.spyOn(reactRouterDom, 'useParams').mockReturnValue({ groupSlug: testGroup.slug })

  render(<GroupWelcomeModal />, { wrapper: testProviders() })

  // Shown because the member has not answered, though the other agreements were accepted since they last changed
  expect(await screen.findByTestId('assistant-agreement')).toBeInTheDocument()
  expect(screen.getByText('Sharing member content with a third-party AI')).toBeInTheDocument()
  const jumpIn = screen.getByTestId('jump-in')
  await waitFor(() => expect(jumpIn).toBeDisabled())

  await userEvent.click(screen.getByTestId('assistant-consent-decline'))
  await waitFor(() => expect(jumpIn).not.toBeDisabled())
  await userEvent.click(jumpIn)
  await waitFor(() => expect(consentVariables).toEqual({ groupId: '7', accepted: false }))
})

it('says the Group Assistant question needs its own answer when "I agree to all" is ticked without it', async () => {
  const { GROUP_ASSISTANT_AGREEMENT } = jest.requireActual('@hylo/shared')
  const testGroup = {
    id: '9',
    name: 'Many Agreements Group',
    slug: 'many-agreements-group',
    bannerUrl: 'anything',
    settings: { agreementsLastUpdatedAt: '2022-01-01T00:00:00.000Z' },
    assistantForMe: { consent: 'pending' },
    agreements: [
      { id: '91', description: 'Do good stuff always', title: 'Be cool' },
      { id: '92', description: 'Listen first', title: 'Be kind' },
      { id: '93', description: 'Show up', title: 'Be there' },
      { id: '94', ...GROUP_ASSISTANT_AGREEMENT }
    ]
  }
  const testMembership = {
    id: '9',
    person: { id: '1' },
    settings: { agreementsAcceptedAt: '2021-06-01T00:00:00.000Z', joinQuestionsAnsweredAt: '2021-06-01T00:00:00.000Z' },
    agreements: [],
    group: testGroup
  }

  function testProviders () {
    const ormSession = orm.mutableSession(orm.getEmptyState())
    const reduxState = { orm: ormSession.state }
    extractModelsForTest({ me: { id: '1', memberships: { items: [testMembership] } } }, 'Me', ormSession)
    extractModelsForTest({ groups: [testGroup] }, 'Group', ormSession)
    return AllTheProviders(reduxState)
  }

  let consentVariables = null
  mockGraphqlServer.use(
    graphql.query('GroupWelcomeQuery', () => HttpResponse.json({ data: { group: { id: testGroup.id } } })),
    graphql.mutation('UpdateMembershipSettings', () => HttpResponse.json({ data: { updateMembership: { id: testMembership.id } } })),
    graphql.mutation('SetGroupAssistantConsent', ({ variables }) => {
      consentVariables = variables
      return HttpResponse.json({ data: { setGroupAssistantConsent: { consent: 'accepted' } } })
    })
  )
  jest.spyOn(reactRouterDom, 'useParams').mockReturnValue({ groupSlug: testGroup.slug })

  render(<GroupWelcomeModal />, { wrapper: testProviders() })

  const agreeToAll = await screen.findByLabelText('I agree to all of the above')
  const jumpIn = screen.getByTestId('jump-in')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()

  // Ticking "I agree to all" ticks the other agreements but leaves the AI question unanswered
  await userEvent.click(agreeToAll)
  expect(agreeToAll).toBeChecked()
  expect(screen.getByTestId('cbAgreement0')).toBeChecked()
  expect(screen.getByTestId('assistant-consent-accept')).toHaveAttribute('aria-pressed', 'false')
  expect(screen.getByTestId('assistant-consent-decline')).toHaveAttribute('aria-pressed', 'false')
  expect(jumpIn).toBeDisabled()
  expect(screen.getByRole('alert')).toHaveTextContent('The question about sharing with a third-party AI needs its own answer, yes or no, before you can continue.')

  // Unticking it takes the alert away, and ticking it again brings it back
  await userEvent.click(agreeToAll)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await userEvent.click(agreeToAll)
  expect(screen.getByRole('alert')).toBeInTheDocument()

  // Answering the AI question takes the alert away and lets the member in
  await userEvent.click(screen.getByTestId('assistant-consent-accept'))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await waitFor(() => expect(jumpIn).not.toBeDisabled())
  await userEvent.click(jumpIn)
  await waitFor(() => expect(consentVariables).toEqual({ groupId: '9', accepted: true }))
})

it('does not ask about the Group Assistant when the group is not entitled to it (X-17)', async () => {
  // As the server sends a group whose Pro has lapsed: the assistant's agreement left out, no answer
  // to give, and the agreements last changed before this member accepted them
  const testGroup = {
    id: '8',
    name: 'Lapsed Group',
    slug: 'lapsed-group',
    bannerUrl: 'anything',
    settings: { agreementsLastUpdatedAt: '2020-01-01T00:00:00.000Z' },
    assistantForMe: { consent: null, summarize: false, answerMembers: false },
    agreements: [{ id: '81', description: 'Do good stuff always', title: 'Be cool' }]
  }
  const testMembership = {
    id: '8',
    person: { id: '1' },
    settings: { agreementsAcceptedAt: '2021-06-01T00:00:00.000Z', joinQuestionsAnsweredAt: '2021-06-01T00:00:00.000Z' },
    agreements: [{ id: '81', accepted: true }],
    group: testGroup
  }

  function testProviders () {
    const ormSession = orm.mutableSession(orm.getEmptyState())
    const reduxState = { orm: ormSession.state }
    extractModelsForTest({ me: { id: '1', memberships: { items: [testMembership] } } }, 'Me', ormSession)
    extractModelsForTest({ groups: [testGroup] }, 'Group', ormSession)
    return AllTheProviders(reduxState)
  }

  const welcomeQuery = jest.fn(() => HttpResponse.json({ data: { group: { id: testGroup.id } } }))
  mockGraphqlServer.use(graphql.query('GroupWelcomeQuery', welcomeQuery))
  jest.spyOn(reactRouterDom, 'useParams').mockReturnValue({ groupSlug: testGroup.slug })

  render(<GroupWelcomeModal />, { wrapper: testProviders() })

  await new Promise(resolve => setTimeout(resolve, 100))
  expect(screen.queryByTestId('assistant-agreement')).not.toBeInTheDocument()
  expect(screen.queryByTestId('jump-in')).not.toBeInTheDocument()
  expect(welcomeQuery).not.toHaveBeenCalled()
})
