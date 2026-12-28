import { createSelector as ormCreateSelector } from 'redux-orm'
import { createSelector } from 'reselect'
import { myHomeLandingUrl, personUrl, publicGroupsUrl } from '@hylo/navigation'
import orm from 'store/models'
import { getLastViewedGroupPath } from 'store/selectors/getLastViewedGroup'
import { isSpaceGroup } from 'store/selectors/getMyGroups'

/** People in at least this many groups land on All My Groups, with a divider at their last visit. */
export const ALL_MY_GROUPS_MIN_GROUPS = 3

const getMembershipCounts = ormCreateSelector(
  orm,
  ({ Me, Membership }) => {
    const me = Me.first()
    if (!me) return { personId: null, memberships: 0, groups: 0 }
    const memberships = Membership.filter({ person: me.id }).toModelArray()
    return {
      personId: me.id,
      memberships: memberships.length,
      groups: memberships.filter(({ group }) => group && !isSpaceGroup(group.ref || group)).length
    }
  }
)

/** True when the current user is in enough groups for the combined feed; spaces don't count. */
export const getIsInManyGroups = createSelector(
  getMembershipCounts,
  ({ groups }) => groups >= ALL_MY_GROUPS_MIN_GROUPS
)

/**
 * Where Hylo opens when the URL doesn't name a page: the Group Explorer for someone in no groups,
 * All My Groups for someone in 3 or more, otherwise the group they viewed last.
 */
export const getLandingPath = createSelector(
  getMembershipCounts,
  getIsInManyGroups,
  getLastViewedGroupPath,
  ({ personId, memberships }, isInManyGroups, lastViewedGroupPath) => {
    if (personId && memberships === 0) return `${publicGroupsUrl()}/groups`
    return isInManyGroups ? myHomeLandingUrl() : lastViewedGroupPath
  }
)

/** Where `/my` opens: All My Groups, or their own profile for someone in no groups. */
export const getMyHomePath = createSelector(
  getMembershipCounts,
  ({ personId, memberships }) => personId && memberships === 0 ? personUrl(personId) : myHomeLandingUrl()
)

export default getLandingPath
