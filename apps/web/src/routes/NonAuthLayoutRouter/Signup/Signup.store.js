import { get } from 'lodash/fp'
import { AnalyticsEvents } from '@hylo/shared'
import { getAcquisitionSource } from 'util/acquisitionSource'
import { getAnonymousId } from 'util/anonymousId'

export const MODULE_NAME = 'Signup'
export const REGISTER = `${MODULE_NAME}/REGISTER`
export const SEND_EMAIL_VERIFICATION = `${MODULE_NAME}/SEND_EMAIL_VERIFICATION`
export const VERIFY_EMAIL = `${MODULE_NAME}/VERIFY_EMAIL`
export const CHECK_REGISTRATION_STATUS = `${MODULE_NAME}/CHECK_REGISTRATION_STATUS`

// returnToUrl rides on the emailed link, so the return path survives opening it in another browser
export function sendEmailVerification (email, returnToUrl) {
  return {
    type: SEND_EMAIL_VERIFICATION,
    graphql: {
      query: `
        mutation SendEmailVerification ($email: String!, $returnToUrl: String, $acquisitionSource: JSON) {
          sendEmailVerification(email: $email, returnToUrl: $returnToUrl, acquisitionSource: $acquisitionSource) {
            success
            error
          }
        }
      `,
      variables: {
        email,
        returnToUrl: returnToUrl || null,
        acquisitionSource: getAcquisitionSource()
      }
    },
    meta: {
      extractModel: [
        {
          getRoot: get('sendEmailVerification.me'),
          modelName: 'Me'
        }
      ],
      analytics: {
        eventName: AnalyticsEvents.SIGNUP_EMAIL_VERIFICATION_SENT,
        email
      }
    }
  }
}

export function verifyEmail (email, code, token) {
  return {
    type: VERIFY_EMAIL,
    graphql: {
      query: `
        mutation ($email: String!, $code: String, $token: String) {
          verifyEmail(email: $email, code: $code, token: $token) {
            me {
              id
              email
              emailValidated
              hasRegistered
              name
              settings {
                alreadySeenTour
                toursSeen
                hideRsvpCalendarPrompt
                profileNudge
                colorScheme
                dmNotifications
                commentNotifications
                locale
                globalNavStyle
                groupNavStyle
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
        code,
        email,
        token
      }
    },
    meta: {
      extractModel: [
        {
          getRoot: get('verifyEmail.me'),
          modelName: 'Me'
        }
      ]
    }
  }
}

export function register (name, password) {
  return {
    type: REGISTER,
    graphql: {
      query: `
        mutation Register ($name: String!, $password: String!, $anonymousId: String) {
          register(name: $name, password: $password, anonymousId: $anonymousId) {
            me {
              id
              email
              emailValidated
              hasRegistered
              name
              settings {
                alreadySeenTour
                toursSeen
                hideRsvpCalendarPrompt
                profileNudge
                colorScheme
                dmNotifications
                commentNotifications
                signupInProgress
                locale
                globalNavStyle
                groupNavStyle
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
        name,
        password,
        anonymousId: getAnonymousId()
      }
    },
    meta: {
      extractModel: [
        {
          getRoot: get('register.me'),
          modelName: 'Me'
        }
      ]
    }
  }
}
