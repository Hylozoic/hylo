import { get } from 'lodash/fp'
import { CHECK_LOGIN } from 'store/constants'
import { SESSION_CHECK_TIMEOUT_MS } from 'store/middleware/apiMiddleware'

export default function checkLogin () {
  return {
    type: CHECK_LOGIN,
    graphql: {
      query: `
        query CheckLogin {
          me {
            id
            avatarUrl
            email
            emailValidated
            hasRegistered
            name
            cookieConsentPreferences {
              id
              consentId
              userId
              settings
              version
              updatedAt
            }
            settings {
              alreadySeenTour
              toursSeen
              hideRsvpCalendarPrompt
              profileNudge
              colorScheme
              dmNotifications
              commentNotifications
              unifiedEmailDigest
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
            }
          }
        }
      `
    },
    meta: {
      timeout: SESSION_CHECK_TIMEOUT_MS,
      extractModel: [
        {
          getRoot: get('me'),
          modelName: 'Me'
        }
      ]
    }
  }
}
