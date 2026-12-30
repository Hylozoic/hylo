import { renderHook } from '@testing-library/react'
import { newSinceDividerIndex, useNewSinceDividerIndex } from './NewSinceDivider'

const at = day => new Date(Date.UTC(2026, 0, day)).toISOString()
const post = (id, day, extra) => ({ id, type: 'discussion', creator: { id: '2' }, createdAt: at(day), updatedAt: at(day), ...extra })
const options = { lastVisit: new Date(at(10)).getTime(), sortBy: 'created', currentUserId: '1' }

describe('newSinceDividerIndex', () => {
  const posts = [post('a', 12), post('b', 11), post('c', 9), post('d', 8)]

  it('is the first post from before the last visit', () => {
    expect(newSinceDividerIndex(posts, options)).toBe(2)
  })

  it('goes by the updated time when sorted by it', () => {
    const updated = [post('d', 8, { updatedAt: at(13) }), post('c', 9)]
    expect(newSinceDividerIndex(updated, { ...options, sortBy: 'updated' })).toBe(1)
    expect(newSinceDividerIndex(updated, options)).toBeNull()
  })

  it.each([
    ['there is no last visit', posts, { lastVisit: null }],
    ['the sort is not by time', posts, { sortBy: 'reactions' }],
    ['nothing is new', posts.slice(2), {}],
    ['no older post is loaded', posts.slice(0, 2), {}],
    ['there are no posts', [], {}],
    ['only their own post is new', [post('own', 12, { creator: { id: '1' } }), ...posts.slice(2)], {}],
    ['only their own chat is new', [post('n', 12, { type: 'chat_activity', noticePosts: [{ creator: { id: '1' } }] }), ...posts.slice(2)], {}]
  ])('is null when %s', (_, list, overrides) => {
    expect(newSinceDividerIndex(list, { ...options, ...overrides })).toBeNull()
  })

  it('counts a chat with messages from other people as new', () => {
    const notice = post('n', 12, { type: 'chat_activity', noticePosts: [{ creator: { id: '1' } }, { creator: { id: '2' } }] })
    expect(newSinceDividerIndex([notice, ...posts.slice(2)], options)).toBe(1)
  })
})

describe('useNewSinceDividerIndex', () => {
  const hookOptions = { ...options, sortBy: 'updated', enabled: true, streamKey: 'x' }
  const [a, b, c, d] = [post('a', 12), post('b', 11), post('c', 9), post('d', 8)]
  const setup = () => renderHook(({ posts, ...rest }) => useNewSinceDividerIndex(posts, { ...hookOptions, ...rest }), {
    initialProps: { posts: [a, b, c, d] }
  })

  it('stays above the same post when that post is updated or posts are added', () => {
    const { result, rerender } = setup()
    expect(result.current).toBe(2)
    const bumped = { ...c, updatedAt: at(20) }
    rerender({ posts: [a, b, bumped, d] })
    expect(result.current).toBe(2)
    rerender({ posts: [post('e', 21), a, b, bumped, d, post('f', 7)] })
    expect(result.current).toBe(3)
  })

  it('is worked out again when that post is gone, moves to the top, or was the last boundary', () => {
    const { result, rerender } = setup()
    rerender({ posts: [a, b, d] })
    expect(result.current).toBe(2)
    rerender({ posts: [{ ...d, updatedAt: at(20) }, a, b, c] })
    expect(result.current).toBe(3)
    rerender({ posts: [c] })
    expect(result.current).toBeNull()
  })

  it('is worked out again for another stream, and is null when the divider is off', () => {
    const { result, rerender } = setup()
    rerender({ posts: [a, b, { ...c, updatedAt: at(20) }, d], streamKey: 'y' })
    expect(result.current).toBe(3)
    rerender({ posts: [a, b, c, d], enabled: false })
    expect(result.current).toBeNull()
  })
})
