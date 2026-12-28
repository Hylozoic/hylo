import gql from 'graphql-tag'

export default gql`
  query MeQuery ($includeChildGroups: Boolean!) {
    me {
      ...MeCompleteFragment
    }
  }

  fragment MeCompleteFragment on Me {
    id
    isAdmin
    name
    avatarUrl
    createdAt
    hasRegistered
    newNotificationCount
    unseenThreadCount
    location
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
    email
    emailUndeliverable
    emailValidated
    pendingEmail
    bannerUrl
    bio
    contactEmail
    contactPhone
    tagline
    profileLinks {
      items {
        id
        url
        title
        iconUrl
        sortOrder
        createdAt
        updatedAt
      }
    }
    intercomHash
    hasFundingRounds
    hasSavedSearches
    hasStripeAccount
    hasTracks
    hasTransactions
    isProfilePublic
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
    joinRequests(status: 0) {
      items {
        id
        status
        createdAt
        group {
          id
        }
      }
    }
    groupRoles {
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
    # For memberships only including only what is needed
    # for initial load in AuthLayoutRouter
    memberships {
      id
      lastViewedAt
      navOrder
      newPostCount
      person {
        id
      }
      settings {
        agreementsAcceptedAt
        digestFrequency
        joinQuestionsAnsweredAt
        postNotifications
        sendEmail
        sendPushNotifications
        setupChecklistDismissedAt
        setupChecklistInvitedAt
        showJoinForm
      }
      group {
        id
        acceptedPostTypes
        avatarUrl
        bannerUrl
        homeRoute
        moreSpacesCount
        icon
        name
        memberCount
        parentId
        stewardDescriptor
        stewardDescriptorPlural
        settings {
          showSuggestedSkills
          showWelcomePage
          layout
          theme
          autoAddMembers
        }
        slug
        type
        allowInPublic
        visibility
        childGroups @include(if: $includeChildGroups) {
          items {
            id
            name
            avatarUrl
            slug
            visibility
            accessibility
          }
        }
      }
    }
    skills {
      items {
        id
        name
      }
    }
    cookieConsentPreferences {
      id
      consentId
      userId
      settings
      version
      updatedAt
    }
  }
`
