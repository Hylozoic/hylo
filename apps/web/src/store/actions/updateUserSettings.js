import { get } from 'lodash/fp'
import { UPDATE_USER_SETTINGS } from 'store/constants'

export default function updateUserSettings (changes) {
  return {
    type: UPDATE_USER_SETTINGS,
    graphql: {
      query: `
        mutation ($changes: MeInput) {
          updateMe(changes: $changes) {
            id
            avatarUrl
            email
            emailValidated
            hasRegistered
            isProfilePublic
            locationObject {
              id
              center {
                lat
                lng
              }
            }
            name
            rsvpCalendarUrl
            settings {
              alreadySeenTour
              toursSeen
              hideRsvpCalendarPrompt
              profileNudge
              colorScheme
              dmNotifications
              commentNotifications
              unifiedEmailDigest
              locale
              mapBaseLayer
              globalNavStyle
              groupNavStyle
              rsvpCalendarSub
              signupInProgress
              stackGroups
              streamChildPosts
              streamViewMode
              streamSortBy
              streamPostType
              theme
              timezone
            }
          }
        }
      `,
      variables: {
        changes
      }
    },
    meta: {
      optimistic: true,
      changes,
      extractModel: [
        {
          getRoot: get('updateMe'),
          modelName: 'Me'
        }
      ]
    }
  }
}
