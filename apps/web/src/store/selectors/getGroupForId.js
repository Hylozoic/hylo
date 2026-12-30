import orm from 'store/models'
import { createSelector as ormCreateSelector } from 'redux-orm'

/** The group with this id, if it is in the store; null otherwise. */
const getGroupForId = ormCreateSelector(
  orm,
  (state, id) => id,
  (session, id) => (id ? session.Group.withId(String(id)) : null) || null
)

export default getGroupForId
