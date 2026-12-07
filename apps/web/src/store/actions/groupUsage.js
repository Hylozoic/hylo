/**
 * What a group has used of the things Hylo Pro meters. Stewards only.
 */
export const FETCH_GROUP_USAGE = 'FETCH_GROUP_USAGE'

/**
 * payload.data.groupUsage: { thresholds: [90, 95, 99],
 *   meters: [{ meter, unit, label, cumulative, period, used, allowance, percent }] }
 * allowance and percent are null where there is no limit.
 */
export function fetchGroupUsage (groupId) {
  return {
    type: FETCH_GROUP_USAGE,
    graphql: {
      query: `query GroupUsage ($groupId: ID!) {
        groupUsage(groupId: $groupId)
      }`,
      variables: { groupId }
    },
    meta: { groupId }
  }
}
