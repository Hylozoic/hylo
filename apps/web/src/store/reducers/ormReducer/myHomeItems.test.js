import orm from 'store/models'
import { FETCH_MY_SPACE_MEMBERSHIPS, FETCH_SAVED_SEARCHES, SAVE_SEARCH, USE_INVITATION } from 'store/constants'
import { FETCH_MY_TRANSACTIONS } from 'store/actions/fetchMyTransactions'
import { JOIN_SPACE } from 'store/actions/joinSpace'
import { REJOIN_GROUP } from 'store/actions/rejoinGroup'
import ormReducer from './index'

const NOTHING = { hasTracks: false, hasFundingRounds: false, hasTransactions: false, hasSavedSearches: false }

// What Me says after the action, through the whole ORM reducer
function meAfter (action, { me = NOTHING, group } = {}) {
  const session = orm.mutableSession(orm.getEmptyState())
  session.Me.create({ id: '1', ...me })
  if (group) session.Group.create({ id: '2', ...group })
  const { hasTracks, hasFundingRounds, hasTransactions, hasSavedSearches } =
    orm.session(ormReducer(session.state, { meta: {}, ...action })).Me.first()
  return { hasTracks, hasFundingRounds, hasTransactions, hasSavedSearches }
}

describe('My Home items after the current user has loaded', () => {
  it('knows about the first saved search', () => {
    expect(meAfter({ type: SAVE_SEARCH, payload: { data: { createSavedSearch: { id: '9' } } } }))
      .toEqual({ ...NOTHING, hasSavedSearches: true })
  })

  it('changes nothing when saving failed', () => {
    expect(meAfter({ type: SAVE_SEARCH, error: true, payload: { message: 'no' } })).toEqual(NOTHING)
  })

  it('follows the saved searches list', () => {
    const fetched = items => ({ type: FETCH_SAVED_SEARCHES, payload: { data: { savedSearches: { items } } } })
    expect(meAfter(fetched([{ id: '9' }])).hasSavedSearches).toBe(true)
    expect(meAfter(fetched([]), { me: { hasSavedSearches: true } }).hasSavedSearches).toBe(false)
  })

  it('knows about a transaction, but learns nothing from an empty, maybe filtered, list', () => {
    const fetched = total => ({ type: FETCH_MY_TRANSACTIONS, payload: { data: { myTransactions: { total, items: [] } } } })
    expect(meAfter(fetched(1)).hasTransactions).toBe(true)
    expect(meAfter(fetched(0), { me: { hasTransactions: true } }).hasTransactions).toBe(true)
  })

  it('follows the spaces My Tracks and My Funding Rounds load', () => {
    const fetched = memberships => ({ type: FETCH_MY_SPACE_MEMBERSHIPS, payload: { data: { me: { id: '1', memberships } } } })
    expect(meAfter(fetched([{ id: '5', group: { id: '2', track: { id: '3' }, fundingRound: null } }])))
      .toEqual({ ...NOTHING, hasTracks: true })
    expect(meAfter(fetched([]), { me: { hasTracks: true, hasFundingRounds: true } }))
      .toMatchObject({ hasTracks: false, hasFundingRounds: false })
  })

  describe.each([
    [JOIN_SPACE, group => ({ joinSpace: { id: '5', group } })],
    [REJOIN_GROUP, group => ({ rejoinGroup: { id: '5', group } })],
    [USE_INVITATION, group => ({ useInvitation: { membership: { id: '5', group } } })]
  ])('on %s', (type, data) => {
    const joined = { type, payload: { data: data({ id: '2' }) } }

    it('knows about the first track or funding round', () => {
      expect(meAfter(joined, { group: { type: 'space', track: { id: '3' }, fundingRound: null } }))
        .toEqual({ ...NOTHING, hasTracks: true })
      expect(meAfter(joined, { group: { type: 'space', track: null, fundingRound: { id: '3' } } }))
        .toEqual({ ...NOTHING, hasFundingRounds: true })
    })

    it('goes back to not known when the store cannot tell what kind of space it is', () => {
      expect(meAfter(joined, { group: { type: 'space' }, me: { ...NOTHING, hasTracks: true } }))
        .toEqual({ ...NOTHING, hasTracks: true, hasFundingRounds: undefined })
    })

    it('changes nothing for a group', () => {
      expect(meAfter(joined, { group: { type: 'group' } })).toEqual(NOTHING)
    })
  })
})
