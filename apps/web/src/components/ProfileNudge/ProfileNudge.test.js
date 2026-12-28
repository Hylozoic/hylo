import React from 'react'
import userEvent from '@testing-library/user-event'
import { graphql, HttpResponse } from 'msw'
import orm from 'store/models'
import isWebView from 'util/webView'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { AllTheProviders, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import ProfileNudge from './ProfileNudge'

jest.mock('util/webView', () => ({ ...jest.requireActual('util/webView'), __esModule: true, default: jest.fn(() => false) }))

const PLACEHOLDER = 'https://www.gravatar.com/avatar/abc?d=mm&s=140'
const TITLE = 'Help people recognize you'
const ownPost = { id: '10', creator: '1', type: 'discussion' }

function providers ({ settings = { profileNudge: 'pending' }, avatarUrl = PLACEHOLDER, location = null, posts = [ownPost] } = {}) {
  const session = orm.mutableSession(orm.getEmptyState())
  session.Me.create({ id: '1', name: 'New Person', avatarUrl, location, settings })
  session.Person.create({ id: '1', name: 'New Person' })
  session.Person.create({ id: '2', name: 'Someone Else' })
  posts.forEach(post => session.Post.create(post))
  return AllTheProviders({ orm: session.state, pending: {} })
}

const longerThanTheDelay = () => new Promise(resolve => setTimeout(resolve, 1300))

let saved

beforeEach(() => {
  saved = []
  isWebView.mockReturnValue(false)
  mockGraphqlServer.use(
    graphql.operation(({ query, variables }) => {
      if (!query.includes('updateMe(')) return
      saved.push(variables.changes)
      return HttpResponse.json({ data: { updateMe: { id: '1', settings: variables.changes.settings } } })
    })
  )
})

describe('ProfileNudge', () => {
  it.each(['discussion', 'chat'])('asks once after the first %s, and remembers Not now', async type => {
    render(<ProfileNudge />, null, providers({ posts: [{ ...ownPost, type }] }))
    expect(await screen.findByText(TITLE, {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByTestId('profile-nudge-save')).toBeDisabled()

    await userEvent.click(screen.getByTestId('profile-nudge-not-now'))
    await waitFor(() => expect(saved).toEqual([{ settings: { profileNudge: 'dismissed' } }]))
    await longerThanTheDelay()
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
    expect(saved).toHaveLength(1)
  })

  it('asks only for what is missing', async () => {
    render(<ProfileNudge />, null, providers({ location: 'Lisbon' }))
    expect(await screen.findByLabelText('Upload a profile image', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Where do you call home?')).not.toBeInTheDocument()
  })

  it.each([
    ['before the person has posted', { posts: [] }],
    ['while the post is being sent, or about posts by others and by Hylo', { posts: [{ ...ownPost, id: 'post_1' }, { ...ownPost, creator: '2' }, { ...ownPost, id: '11', type: 'chat_activity' }] }],
    ['people who saw the usual welcome steps', { settings: {} }],
    ['people who said Not now', { settings: { profileNudge: 'dismissed' } }],
    ['people who saved', { settings: { profileNudge: 'done' } }],
    ['people who have added both since', { avatarUrl: 'https://example.com/me.png', location: 'Lisbon' }]
  ])('does not ask %s', async (_, state) => {
    render(<ProfileNudge />, null, providers(state))
    await longerThanTheDelay()
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
    expect(saved).toEqual([])
  })

  it('does not ask in the mobile app', async () => {
    isWebView.mockReturnValue(true)
    render(<ProfileNudge />, null, providers())
    await longerThanTheDelay()
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument()
  })
})
