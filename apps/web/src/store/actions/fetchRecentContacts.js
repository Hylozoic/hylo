import gql from 'graphql-tag'
import { FETCH_RECENT_CONTACTS } from 'store/constants'

export const RecentContactsQuery = gql`
  query RecentContactsQuery ($first: Int, $autocomplete: String) {
    connections (first: $first, autocomplete: $autocomplete, includeIncoming: true) {
      items {
        id
        person {
          id
          name
          avatarUrl
          memberships (first: 1) {
            id
            group {
              id
              name
            }
          }
        }
        type
        updatedAt
      }
    }
  }
`

/**
 * Loads the current user's connections in both directions: people they have messaged and
 * people who have messaged them. These are the people, besides members of their groups,
 * that they may start a new message thread with.
 * @param {Object} [options]
 * @param {string} [options.autocomplete] - Only connections whose name matches this
 * @param {number} [options.first=20]
 */
export function fetchRecentContacts ({ autocomplete, first = 20 } = {}, query = RecentContactsQuery) {
  return {
    type: FETCH_RECENT_CONTACTS,
    graphql: {
      query,
      variables: { first, autocomplete }
    },
    meta: { extractModel: 'PersonConnection' }
  }
}

export default fetchRecentContacts
