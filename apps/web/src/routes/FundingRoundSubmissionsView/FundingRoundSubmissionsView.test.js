import { sortSubmissions } from './FundingRoundSubmissionsView'

describe('sortSubmissions', () => {
  const posts = Object.freeze([
    { id: 1, totalTokensAllocated: 5 },
    { id: 3, totalTokensAllocated: 1 },
    { id: 2, totalTokensAllocated: 9 }
  ])

  it('sorts newest first without changing its input', () => {
    expect(sortSubmissions(posts, false).map(p => p.id)).toEqual([3, 2, 1])
    expect(posts.map(p => p.id)).toEqual([1, 3, 2])
  })

  it('sorts by tokens allocated when asked', () => {
    expect(sortSubmissions(posts, true).map(p => p.id)).toEqual([2, 1, 3])
  })
})
