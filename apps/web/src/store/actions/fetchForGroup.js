import { HYLO_PRO_FEATURE_KEYS } from '@hylo/shared'
import { get } from 'lodash/fp'
import { FETCH_FOR_GROUP } from 'store/constants'

const queryFragment = `group(slug: $slug, updateLastViewed: $updateLastViewed) {
    id
    aboutVideoUri
    accessibility
    allowInPublic
    proFeatures { ${HYLO_PRO_FEATURE_KEYS.join(' ')} }
    agreements {
      items {
        id
        description
        order
        title
      }
    }
    avatarUrl
    bannerUrl
    description
    eventCalendarUrl
    geoShape
    invitePath
    location
    memberCount
    openJoinRequestCount
    openModerationActionCount
    stewardDescriptor
    stewardDescriptorPlural
    name
    purpose
    requiredRoles
    settings {
      agreementsLastUpdatedAt
      allowGroupInvites
      askGroupToGroupJoinQuestions
      askJoinQuestions
      defaultDigestFrequency
      hideExtensionData
      locationDisplayPrecision
      publicMemberDirectory
      showSuggestedSkills
      showWelcomePage
      showPostNoticesInChat
      layout
      theme
      autoAddMembers
    }
    hasPro
    proFeatures { ${HYLO_PRO_FEATURE_KEYS.join(' ')} }
    proState
    assistantEnabled
    assistantForMe
    slug
    type
    status
    active
    parentId
    icon
    homeRoute
    menuViewCount
    moreSpacesCount
    acceptedPostTypes
    typeDescriptor
    typeDescriptorPlural
    visibility
    websiteUrl
    paywall
    canAccess
    hasValidScope
    currentUserMembershipActive
    stripeAccountId
    stripeChargesEnabled
    stripePayoutsEnabled
    stripeDetailsSubmitted
    track {
      id
      actionDescriptor
      actionDescriptorPlural
      completionMessage
      completionRole {
        id
        name
        emoji
      }
      accessControlled
      canAccess
    }
    fundingRound {
      id
      phase
      allowSelfVoting
      allowLateJoiners
      hideFinalResultsFromParticipants
      votingMethod
      totalTokens
      tokenType
      maxTokenAllocation
      minTokenAllocation
      requireBudget
      showRealtimeSubmissions
      showRealtimeVotes
      submissionDescriptor
      submissionDescriptorPlural
      submissionsOpenAt
      submissionsCloseAt
      votingOpensAt
      votingClosesAt
      criteria
      submitterRoles {
        id
        emoji
        name
      }
      voterRoles {
        id
        emoji
        name
      }
    }
    groupRoles(first: 100, order: "asc") {
      items {
        id
        name
        active
        emoji
        groupId
        membersTotal
        type
        responsibilities {
          items {
            id
            title
            description
          }
        }

      }
    }
    locationObject {
      id
      addressNumber
      addressStreet
      bbox {
        lat
        lng
      }
      center {
        lat
        lng
      }
      city
      country
      fullText
      locality
      neighborhood
      region
    }
    stewards {
      items {
        id
        avatarUrl
        lastActiveAt
        name
        groupRoles(slug: $slug) {
          items {
            id
            name
            emoji
            active
            groupId
            responsibilities {
              items {
                id
                title
                description
              }
            }
          }
        }
      }
    }
  }
`

export default function fetchForGroup (slug) {
  return {
    type: FETCH_FOR_GROUP,
    graphql: {
      query: `query FetchForGroup ($slug: String, $updateLastViewed: Boolean) {
        ${queryFragment}
      }`,
      variables: { slug, updateLastViewed: true }
    },
    meta: {
      extractModel: [
        {
          getRoot: get('group'),
          modelName: 'Group',
          append: true
        }
      ],
      slug
    }
  }
}
