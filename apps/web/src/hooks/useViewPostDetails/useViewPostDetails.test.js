/* eslint-env jest */
import { renderHook } from '@testing-library/react'
import useRouteParams from 'hooks/useRouteParams'
import useViewPostDetails from './index'

const mockNavigate = jest.fn()

jest.mock('hooks/useRouteParams', () => jest.fn())
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useLocation: () => ({ pathname: '', search: '' }),
  useNavigate: () => mockNavigate
}))

const groups = [{ id: '5', slug: 'my-group' }]

function openPost (post, routeParams) {
  useRouteParams.mockReturnValue(routeParams)
  const { result } = renderHook(() => useViewPostDetails())
  result.current(post)
  return mockNavigate.mock.calls[0][0]
}

describe('useViewPostDetails', () => {
  beforeEach(() => mockNavigate.mockClear())

  it('opens a chat message in My Mentions in its chat room', () => {
    expect(openPost({ id: '9', type: 'chat', groups }, { context: 'my', view: 'mentions' }))
      .toEqual('/groups/my-group/chat?postId=9')
  })

  it('opens any other post in My Mentions over the list', () => {
    expect(openPost({ id: '9', type: 'discussion', groups }, { context: 'my', view: 'mentions' }))
      .toEqual('/my/mentions/post/9')
  })

  it('still opens a chat message over the list elsewhere', () => {
    expect(openPost({ id: '9', type: 'chat', groups }, { context: 'my', view: 'saved-posts' }))
      .toEqual('/my/saved-posts/post/9')
  })
})
