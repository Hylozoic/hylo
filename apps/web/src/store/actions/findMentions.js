import gql from 'graphql-tag'
import { FIND_MENTIONS } from 'store/constants'

/**
 * @param {string} [excludeGroupId] - leave out current and former members of this group
 * @param {string} [spaceId] - also return this space's parent, and whether mentions notify its members
 */
export default function findMentions ({ autocomplete, excludeGroupId, groupIds, maxItems = 5, offset = 0, spaceId }) {
  return {
    type: FIND_MENTIONS,
    graphql: {
      query: gql`
        query FindPeopleForMentions ($autocomplete: String, $excludeGroupId: ID, $groupIds: [ID], $maxItems: Int, $offset: Int, $spaceId: ID, $withSpace: Boolean!) {
          people(autocomplete: $autocomplete, first: $maxItems, offset: $offset, groupIds: $groupIds, excludeGroupId: $excludeGroupId, excludeFormerMembers: true) {
            items {
              id
              name
              avatarUrl
            }
            total
            hasMore
          }
          group(id: $spaceId) @include(if: $withSpace) {
            id
            parentId
            mentionsNotifyParentMembers
          }
        }
      `,
      variables: {
        autocomplete,
        excludeGroupId,
        groupIds,
        maxItems,
        offset,
        spaceId,
        withSpace: !!spaceId
      }
    },
    meta: { extractModel: 'Person' }
  }
}
