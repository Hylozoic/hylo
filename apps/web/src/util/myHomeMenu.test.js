import { getStaticMenuViews } from '@hylo/presenters/GroupViewPresenter'
import { MY_HOME_ITEM_FIELDS, markEmptyMyHomeViews } from './myHomeMenu'

const views = [...getStaticMenuViews({ isMyContext: true, profileUrl: '/all/members/1' }), { type: 'support', name: 'view-my-support' }]
const allFalse = { hasTracks: false, hasFundingRounds: false, hasTransactions: false, hasSavedSearches: false }
const emptyTypes = me => markEmptyMyHomeViews(views, me).filter(v => v.isEmpty).map(v => v.type)

describe('MY_HOME_ITEM_FIELDS', () => {
  it('lists every My Home item', () => {
    views.forEach(({ type }) => expect(MY_HOME_ITEM_FIELDS).toHaveProperty([type]))
  })
})

describe('markEmptyMyHomeViews', () => {
  it('marks only the four items that can be faint', () => {
    expect(emptyTypes(allFalse)).toEqual(['tracks', 'funding-rounds', 'transactions', 'saved-searches'])
  })

  it('marks each item by its own field', () => {
    expect(emptyTypes({ ...allFalse, hasTracks: true, hasTransactions: true })).toEqual(['funding-rounds', 'saved-searches'])
  })

  it.each([undefined, null, 0, ''])('needs an explicit false, not %p', value => {
    expect(emptyTypes({ hasTracks: value, hasFundingRounds: value, hasTransactions: value, hasSavedSearches: value })).toEqual([])
  })

  it('marks nothing before the current user has loaded', () => {
    expect(emptyTypes(null)).toEqual([])
  })

  it('never marks Support Hylo, even with a stray false', () => {
    expect(emptyTypes({ hasSupport: false, support: false, null: false, undefined: false })).toEqual([])
  })
})
