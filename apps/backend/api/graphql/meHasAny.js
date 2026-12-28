/* global Group, SavedSearch, ContentAccess */
import { wherePurchasedBy } from './queries/transactions'

// Whether the current user has anything in the My Home items that can be empty. The web menu
// loads these with every session, so each check reads one row at most.

const hasRow = query => query.first().then(row => !!row)

// Tracks and funding rounds are spaces: groups with a track_id or a funding_round_id
const isMemberOfSpaceWith = (userId, column) =>
  hasRow(Group.selectIdsForMember(userId, q => q.whereNotNull(`groups.${column}`)))

const checks = {
  hasTracks: userId => isMemberOfSpaceWith(userId, 'track_id'),
  hasFundingRounds: userId => isMemberOfSpaceWith(userId, 'funding_round_id'),
  hasTransactions: userId => hasRow(ContentAccess.query().select('content_access.id').modify(wherePurchasedBy, userId)),
  hasSavedSearches: userId => hasRow(SavedSearch.query().select('id').where({ user_id: userId, is_active: true }))
}

/** Getters for the Me type. Null for anyone but the current user, so they never describe another person. */
export default function meHasAnyGetters (currentUserId) {
  return Object.fromEntries(Object.entries(checks).map(([field, check]) => [
    field,
    user => currentUserId && String(user.id) === String(currentUserId) ? check(user.id) : null
  ]))
}
