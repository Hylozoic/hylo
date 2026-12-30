import React from 'react'
import { graphql, HttpResponse } from 'msw'
import { Helmet } from 'react-helmet'
import { useLocation } from 'react-router-dom'
import { AllTheProviders, cleanup, render, screen } from 'util/testing/reactTestingLibraryExtended'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import RootRouter from './RootRouter'

jest.mock('react-router-dom', () => jest.requireActual('react-router-dom'))
jest.mock('util/webView', () => ({
  __esModule: true,
  default: jest.fn(() => false),
  clearMobileWebViewUserLogout: jest.fn(),
  isMobileWebViewUserLogoutInProgress: jest.fn(() => false),
  sendMessageToWebView: jest.fn()
}))
jest.mock('routes/NonAuthLayoutRouter', () => {
  const { useLocation } = jest.requireActual('react-router-dom')
  return function MockNonAuthLayoutRouter () {
    const location = useLocation()
    return <div data-testid='non-auth-location'>{location.pathname + location.search}</div>
  }
})
jest.mock('routes/PostDetail', () => () => <div data-testid='public-post-detail' />)
jest.mock('routes/AuthLayoutRouter', () => () => <div />)
jest.mock('routes/PublicLayoutRouter', () => () => <div />)
jest.mock('routes/PublicLayoutRouter/PublicGroupDetail', () => () => <div />)
jest.mock('routes/PublicLayoutRouter/PublicPageHeader', () => () => <div />)
jest.mock('routes/OAuth/OAuthLayoutRouter', () => () => <div />)
jest.mock('routes/JoinGroup', () => () => <div />)
jest.mock('routes/OfferingDetails/OfferingDetails', () => () => <div />)

function mockSignedOutReader ({ publicPost }) {
  mockGraphqlServer.use(
    graphql.query('CheckLogin', () => HttpResponse.json({ data: { me: null } })),
    graphql.query('CheckIsPostPublic', () => HttpResponse.json({
      data: { post: publicPost ? { id: '91' } : null }
    }))
  )
}

function CurrentAddress () {
  const { pathname, search, hash } = useLocation()
  return <div data-testid='current-address'>{pathname + search + hash}</div>
}

const HIDDEN_SLUG = 'real-hidden-group'
const MADE_UP_SLUG = 'made-up-group'

// Everything a signed-out visitor could compare after opening a post in a private group
async function openPrivatePost (path) {
  const requests = []
  mockSignedOutReader({ publicPost: false })
  mockGraphqlServer.use(graphql.query('FetchPostTeaser', () => HttpResponse.json({
    data: { postTeaser: { exists: true, group: null } }
  })))
  const recordRequest = async ({ request }) => requests.push(await request.clone().text())
  mockGraphqlServer.events.on('request:start', recordRequest)

  const { container } = render(<><RootRouter /><CurrentAddress /></>, { wrapper: AllTheProviders({}, [path]) })
  await screen.findByRole('heading', { name: 'This post is in a private group' })
  const result = {
    address: screen.getByTestId('current-address').textContent,
    html: container.innerHTML,
    head: { title: Helmet.peek().title, meta: Helmet.peek().metaTags },
    // Events are sent in the background, so the order and the time can differ
    requests: requests.map(body => body.replace(/"occurredAt":"[^"]*"/g, '')).sort()
  }
  mockGraphqlServer.events.removeListener('request:start', recordRequest)
  cleanup()
  return result
}

describe('RootRouter signed out', () => {
  // Otherwise the page would confirm that the group in the link exists
  describe('a link to a post in a private group', () => {
    it.each([
      ['/groups/SLUG/post/91', '/post/91'],
      ['/groups/SLUG/all/post/91', '/post/91'],
      ['/groups/SLUG/map/post/91?hideDrawer=true&group=SLUG', '/post/91'],
      ['/groups/SLUG/chat/post/91?commentId=7', '/post/91?commentId=7'],
      ['/groups/SLUG/chat/general/post/91', '/post/91'],
      ['/groups/SLUG/custom/5/post/91', '/post/91'],
      ['/groups/SLUG/topics/news/post/91', '/post/91'],
      ['/groups/SLUG/members/3/post/91', '/post/91'],
      ['/groups/SLUG/all/post/91?ctt=post_email&cti=3&ctcn=SLUG', '/post/91?ctt=post_email&cti=3'],
      ['/post/91?ctcn=SLUG#SLUG', '/post/91'],
      ['/post/91/SLUG', '/post/91']
    ])('is the same page at the same address whether or not the group exists: %s', async (link, address) => {
      const hidden = await openPrivatePost(link.replaceAll('SLUG', HIDDEN_SLUG))
      const madeUp = await openPrivatePost(link.replaceAll('SLUG', MADE_UP_SLUG))

      expect(hidden.address).toBe(address)
      expect(hidden.requests.length).toBeGreaterThan(0)
      expect(JSON.stringify(hidden)).not.toContain(HIDDEN_SLUG)
      expect(madeUp).toEqual(hidden)
    })
  })

  it('keeps the query string when a group post link sends the reader to log in', async () => {
    mockSignedOutReader({ publicPost: false })

    render(<RootRouter />, {
      wrapper: AllTheProviders({}, ['/groups/foo/all/post/91?action=unfollow&ctt=x'])
    })

    expect(await screen.findByTestId('non-auth-location')).toHaveTextContent(
      '/login?returnToUrl=%2Fpost%2F91%3Faction%3Dunfollow%26ctt%3Dx'
    )
  })

  it('sends the reader to log in from an unfollow link on a public post', async () => {
    mockSignedOutReader({ publicPost: true })

    render(<RootRouter />, {
      wrapper: AllTheProviders({}, ['/groups/foo/topics/bar/post/91?action=unfollow'])
    })

    expect(await screen.findByTestId('non-auth-location')).toHaveTextContent(
      '/login?returnToUrl=%2Fpost%2F91%3Faction%3Dunfollow'
    )
  })

  it('shows a public post without asking the reader to log in', async () => {
    mockSignedOutReader({ publicPost: true })

    render(<RootRouter />, {
      wrapper: AllTheProviders({}, ['/groups/foo/all/post/91?ctt=x'])
    })

    expect(await screen.findByTestId('public-post-detail')).toBeInTheDocument()
    expect(screen.queryByTestId('non-auth-location')).not.toBeInTheDocument()
  })
})
