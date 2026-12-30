import React from 'react'
import { graphql, HttpResponse } from 'msw'
import { Helmet } from 'react-helmet'
import { Route, Routes, useLocation, useParams } from 'react-router-dom'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { AllTheProviders, render, screen } from 'util/testing/reactTestingLibraryExtended'
import trackAnalyticsEvent from 'store/actions/trackAnalyticsEvent'
import PublicPostDetail from './PublicPostDetail'

jest.mock('routes/PostDetail', () => () => <div>Post detail</div>)
jest.mock('store/actions/trackAnalyticsEvent', () => jest.fn(() => ({ type: 'TRACK_ANALYTICS_EVENT' })))

function mockPostPublic (post) {
  mockGraphqlServer.use(
    graphql.query('CheckIsPostPublic', () => HttpResponse.json({ data: { post } }))
  )
}

// Returns a function that counts the requests, since some paths must not ask at all
function mockTeaser (postTeaser, errors) {
  const resolver = jest.fn(() => HttpResponse.json(errors ? { errors } : { data: { postTeaser } }))
  mockGraphqlServer.use(graphql.query('FetchPostTeaser', resolver))
  return resolver
}

function LoginPage () {
  // useLocation is mocked globally
  const { search } = jest.requireActual('react-router-dom').useLocation()
  return <div>Login page {search}</div>
}

const link = name => screen.getByRole('link', { name })
const returnTo = path => `?returnToUrl=${encodeURIComponent(path)}`

function renderPublicPostDetail () {
  return render(
    <Routes>
      <Route path='/post/1' element={<PublicPostDetail />} />
      <Route path='/login' element={<LoginPage />} />
    </Routes>,
    { wrapper: AllTheProviders({}, ['/post/1']) }
  )
}

beforeEach(() => {
  useParams.mockReturnValue({ postId: '1' })
  useLocation.mockReturnValue({ pathname: '/post/1', search: '' })
})

afterEach(() => {
  trackAnalyticsEvent.mockClear()
  useParams.mockReturnValue({})
  useLocation.mockReturnValue({ pathname: '', search: '' })
})

describe('a post that is not public', () => {
  beforeEach(() => mockPostPublic(null))

  it('shows the private-group page, which returns to the post either way', async () => {
    mockTeaser({ exists: true, group: null })
    useLocation.mockReturnValue({ pathname: '/post/1', search: '?ctt=x&ctcn=Secret%20Garden' })

    renderPublicPostDetail()

    expect(await screen.findByRole('heading', { name: 'This post is in a private group' })).toBeInTheDocument()
    expect(link('Sign up')).toHaveAttribute('href', `/signup${returnTo('/post/1?ctt=x')}`)
    expect(link('Log in')).toHaveAttribute('href', `/login${returnTo('/post/1?ctt=x')}`)
    expect(Helmet.peek().title).toBe('This post is in a private group | Hylo')
    expect(screen.queryByText('Post detail')).not.toBeInTheDocument()
    expect(trackAnalyticsEvent).toHaveBeenCalledTimes(1)
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('Login Wall Hit', { kind: 'post' })
  })

  it('names a Public group, where signing up leads, while logging in returns to the post', async () => {
    mockTeaser({ exists: true, group: { name: 'Open Garden', slug: 'open-garden', avatarUrl: 'https://example.com/garden.png' } })

    renderPublicPostDetail()

    expect(await screen.findByRole('heading', { name: 'This post is in Open Garden' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: '' })).toHaveStyle({ backgroundImage: 'url(https://example.com/garden.png)' })
    expect(link('Sign up to request access')).toHaveAttribute('href', `/signup${returnTo('/groups/open-garden')}`)
    expect(link('Log in')).toHaveAttribute('href', `/login${returnTo('/post/1')}`)
    expect(trackAnalyticsEvent).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the post does not exist', { exists: false, group: null }, undefined],
    ['there is no answer', null, undefined],
    ['the query fails', null, [{ message: 'nope' }]]
  ])('sends the visitor to log in when %s', async (_, teaser, errors) => {
    const teaserQuery = mockTeaser(teaser, errors)

    renderPublicPostDetail()

    expect(await screen.findByText(`Login page ${returnTo('/post/1')}`)).toBeInTheDocument()
    expect(teaserQuery).toHaveBeenCalled()
    expect(trackAnalyticsEvent).toHaveBeenCalledTimes(1)
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('Login Wall Hit', { kind: 'post' })
  })
})

it.each([
  ['public', { id: '1' }],
  ['private', null]
])('sends an email unfollow link on a %s post straight to log in', async (_, post) => {
  mockPostPublic(post)
  const teaserQuery = mockTeaser({ exists: true, group: null })
  useLocation.mockReturnValue({ pathname: '/post/1', search: '?action=unfollow' })

  renderPublicPostDetail()

  expect(await screen.findByText(`Login page ${returnTo('/post/1?action=unfollow')}`)).toBeInTheDocument()
  expect(teaserQuery).not.toHaveBeenCalled()
})

it('shows a public post without tracking a login wall', async () => {
  mockPostPublic({ id: '1' })
  const teaserQuery = mockTeaser({ exists: true, group: null })

  renderPublicPostDetail()

  expect(await screen.findByText('Post detail')).toBeInTheDocument()
  expect(teaserQuery).not.toHaveBeenCalled()
  expect(trackAnalyticsEvent).not.toHaveBeenCalled()
})
