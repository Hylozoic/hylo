import { FETCH_MY_SPACE_MEMBERSHIPS, FETCH_SAVED_SEARCHES, SAVE_SEARCH, USE_INVITATION } from 'store/constants'
import { FETCH_MY_TRANSACTIONS } from 'store/actions/fetchMyTransactions'
import { JOIN_SPACE } from 'store/actions/joinSpace'
import { REJOIN_GROUP } from 'store/actions/rejoinGroup'

/**
 * Keeps Me.hasTracks, hasFundingRounds, hasTransactions and hasSavedSearches right between
 * loads of the current user, so a My Home item stops being faint as soon as the person has
 * something in it. Opening My Tracks, My Funding Rounds or Saved Searches also corrects them.
 */
export function ormSessionReducer ({ Me, Group }, { type, payload }) {
  const data = payload?.data
  const me = data && Me.first()
  if (!me) return

  switch (type) {
    case SAVE_SEARCH:
      if (data.createSavedSearch) me.update({ hasSavedSearches: true })
      break

    case FETCH_SAVED_SEARCHES:
      if (data.savedSearches?.items) me.update({ hasSavedSearches: data.savedSearches.items.length > 0 })
      break

    // The list can be filtered, so an empty one says nothing
    case FETCH_MY_TRANSACTIONS:
      if (data.myTransactions?.total > 0) me.update({ hasTransactions: true })
      break

    case FETCH_MY_SPACE_MEMBERSHIPS: {
      const memberships = data.me?.memberships
      if (!Array.isArray(memberships)) break
      me.update({
        hasTracks: memberships.some(m => m.group?.track),
        hasFundingRounds: memberships.some(m => m.group?.fundingRound)
      })
      break
    }

    case JOIN_SPACE:
    case REJOIN_GROUP:
    case USE_INVITATION: {
      const joinedId = (data.joinSpace || data.rejoinGroup || data.useInvitation?.membership)?.group?.id
      const space = joinedId && Group.idExists(joinedId) ? Group.withId(joinedId) : null
      if (space?.type !== 'space') break
      // The join doesn't return what kind of space it is. If the store doesn't know either,
      // go back to "not known", which looks normal
      const afterJoining = (has, item) => has || (item === undefined ? undefined : !!item)
      me.update({
        hasTracks: afterJoining(me.hasTracks, space.track),
        hasFundingRounds: afterJoining(me.hasFundingRounds, space.fundingRound)
      })
      break
    }
  }
}
