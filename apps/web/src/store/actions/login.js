import { get } from 'lodash/fp'
import { LOGIN } from 'store/constants'

export default function login (email, password) {
  return {
    type: LOGIN,
    graphql: {
      query: `
        mutation ($email: String, $password: String) {
          login(email: $email, password: $password) {
            me {
              id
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
            error
          }
        }
      `,
      variables: {
        email,
        password
      }
    },
    meta: {
      extractModel: [
        {
          getRoot: get('login.me'),
          modelName: 'Me'
        }
      ]
    }
  }
}
