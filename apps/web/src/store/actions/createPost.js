import { get, uniqueId } from 'lodash/fp'
import { TextHelpers, AnalyticsEvents } from '@hylo/shared'
import createPostMutation from '@graphql/mutations/createPostMutation'
import { CREATE_POST } from 'store/constants'

export default function createPost (postParams) {
  const query = createPostMutation

  const {
    acceptContributions,
    budget,
    completionAction,
    completionActionSettings,
    details,
    donationsLink,
    endTime,
    eventInviteeIds = [],
    fileUrls,
    groupAdminsCanEdit,
    fundingRoundId,
    groups,
    imageUrls,
    linkPreview,
    linkPreviewFeatured,
    skipLinkPreview,
    localId,
    location,
    locationId,
    liveRoomMode,
    liveRoomSpeakers,
    liveRoomSettings,
    meetingLink,
    memberIds = [],
    isAnonymousVote,
    isPublic,
    isStrictProposal,
    markAsReadTopicName,
    projectManagementLink,
    proposalOptions,
    votingMethod,
    quorum,
    sendAnnouncement,
    startTime,
    taskPlacements,
    timezone,
    title,
    topicNames,
    trackId,
    type,
    viewId
  } = postParams
  const linkPreviewId = linkPreview && linkPreview.id
  const groupIds = groups.map(c => c.id)

  return {
    type: CREATE_POST,
    graphql: {
      query,
      variables: {
        acceptContributions,
        announcement: sendAnnouncement,
        budget,
        completionAction,
        completionActionSettings,
        details,
        donationsLink,
        endTime: endTime && endTime.valueOf(),
        eventInviteeIds,
        fileUrls,
        fundingRoundId,
        groupAdminsCanEdit,
        groupIds,
        imageUrls,
        isAnonymousVote,
        isPublic,
        isStrictProposal,
        markAsReadTopicName,
        linkPreviewId,
        linkPreviewFeatured,
        skipLinkPreview,
        localId: localId || uniqueId('post_'), // to match the optimistically created post and replace it with the real one
        location,
        locationId,
        liveRoomMode,
        liveRoomSpeakers,
        liveRoomSettings,
        meetingLink,
        memberIds,
        projectManagementLink,
        proposalOptions,
        votingMethod,
        quorum,
        startTime: startTime && startTime.valueOf(),
        // Tasks only: the column to start in on each board ([{ groupId, taskStatusId }])
        taskPlacements: type === 'task' && taskPlacements?.length ? taskPlacements : undefined,
        timezone,
        title,
        topicNames,
        trackId,
        type,
        viewId
      }
    },
    meta: {
      extractModel: {
        modelName: 'Post',
        getRoot: get('createPost')
      },
      analytics: {
        eventName: AnalyticsEvents.POST_CREATED,
        detailsLength: TextHelpers.textLengthHTML(details),
        fundingRoundId,
        groupId: groupIds,
        isAnnouncement: sendAnnouncement,
        isPublic,
        topics: topicNames,
        trackId,
        type
      },
      type,
      fundingRoundId,
      groupIds,
      trackId,
      viewId
    }
  }
}
