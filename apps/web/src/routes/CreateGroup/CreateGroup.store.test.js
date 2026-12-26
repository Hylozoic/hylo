import reducer, { FETCH_GROUP_EXISTS } from './CreateGroup.store'

describe('CreateGroup reducer FETCH_GROUP_EXISTS', () => {
  it('stores the answer and the slug it belongs to', () => {
    const state = reducer({}, {
      type: FETCH_GROUP_EXISTS,
      payload: { data: { groupExists: { exists: true } } },
      meta: { slug: 'taken-handle' }
    })
    expect(state).toEqual({ slugExists: true, slugChecked: 'taken-handle' })
  })

  it('leaves the state unchanged when the check fails', () => {
    const before = { name: 'Seed Library', slugExists: false, slugChecked: 'seed-library' }
    const state = reducer(before, {
      type: FETCH_GROUP_EXISTS,
      error: true,
      payload: new Error('Slug is invalid'),
      meta: { slug: 'Not Valid' }
    })
    expect(state).toBe(before)
  })
})
