export const FETCH_GROUP_SETUP_CHECKLIST = 'FETCH_GROUP_SETUP_CHECKLIST'

/**
 * Loads what the founder of a new group has done to set it up, onto the Group as `setupChecklist`.
 * It is null for spaces and for people without the Administration responsibility.
 */
export default function fetchGroupSetupChecklist (groupId) {
  return {
    type: FETCH_GROUP_SETUP_CHECKLIST,
    graphql: {
      query: `query FetchGroupSetupChecklist ($id: ID) {
        group(id: $id) {
          id
          setupChecklist {
            isCreator
            hasOtherMembers
            hasPostByOthers
            hasCreatorPost
            hasEvent
            hasInvitation
          }
        }
      }`,
      variables: { id: groupId }
    },
    meta: { extractModel: 'Group' }
  }
}
