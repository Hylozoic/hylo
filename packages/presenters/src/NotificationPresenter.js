import { convert as convertHtmlToText } from 'html-to-text'
import find from 'lodash/find.js'
import get from 'lodash/fp/get.js'
import truncText from 'trunc-text'
import { primaryPostUrl, groupUrl, personUrl, trackUrl, fundingRoundUrl, localSpaceSlug, spaceUrl } from '@hylo/navigation'

// Used by web and electron. Once everyone is on URQL switch over to PostPresenter
function presentPost (post) {
  if (!post) return null

  // Raw posts came directly from the API, not processed through the model extractor
  // Used in the chat room
  const rawPost = !post.ref

  try {
    const finalPost = {
      ...(post.ref || post),
      topics: (rawPost ? post.topics || [] : post.topics.toModelArray().map(topic => topic.ref))
    }
    return finalPost
  } catch (e) {
    console.log('error', e)
  }
}

const NOTIFICATION_TEXT_MAX = 76
export function truncateHTML (html) {
  if (!html) return ''

  const convertHtmlToTextOptions =
    {
      selectors: [
        {
          selector: 'a',
          options: {
            ignoreHref: true
          }
        }
      ]
    }

  const processedText = convertHtmlToText(html, convertHtmlToTextOptions)
  return truncText(processedText, NOTIFICATION_TEXT_MAX)
}

export const ACTION_ANNOUNCEMENT = 'announcement'
export const ACTION_APPROVED_JOIN_REQUEST = 'approvedJoinRequest'
export const ACTION_CHAT = 'chat'
export const ACTION_COMMENT_MENTION = 'commentMention'
export const ACTION_DONATION_TO = 'donation to'
export const ACTION_DONATION_FROM = 'donation from'
export const ACTION_EVENT_INVITATION = 'eventInvitation'
export const ACTION_GROUP_CHILD_GROUP_INVITE = 'groupChildGroupInvite'
export const ACTION_GROUP_CHILD_GROUP_INVITE_ACCEPTED = 'groupChildGroupInviteAccepted'
export const ACTION_GROUP_INVITATION = 'groupInvitation'
export const ACTION_GROUP_PARENT_GROUP_JOIN_REQUEST = 'groupParentGroupJoinRequest'
export const ACTION_GROUP_PARENT_GROUP_JOIN_REQUEST_ACCEPTED = 'groupParentGroupJoinRequestAccepted'
export const ACTION_GROUP_PEER_GROUP_INVITE = 'groupPeerGroupInvite'
export const ACTION_GROUP_PEER_GROUP_INVITE_ACCEPTED = 'groupPeerGroupInviteAccepted'
export const ACTION_INVITATION_ACCEPTED = 'invitationAccepted'
export const ACTION_JOIN_REQUEST = 'joinRequest'
export const ACTION_MEMBER_JOINED_GROUP = 'memberJoinedGroup'
export const ACTION_GROUP_ASSISTANT_AGREEMENT = 'groupAssistantAgreement'
export const ACTION_MENTION = 'mention'
export const ACTION_NEW_COMMENT = 'newComment'
export const ACTION_NEW_POST = 'newPost'
export const ACTION_TAG = 'tag'
export const ACTION_TRACK_COMPLETED = 'trackCompleted'
export const ACTION_TRACK_ENROLLMENT = 'trackEnrollment'
export const ACTION_FUNDING_ROUND_VOTING_CLOSING = 'fundingRoundVotingClosing'
export const ACTION_FUNDING_ROUND_NEW_SUBMISSION = 'fundingRoundNewSubmission'
export const ACTION_FUNDING_ROUND_PHASE_TRANSITION = 'fundingRoundPhaseTransition'
export const ACTION_FUNDING_ROUND_REMINDER = 'fundingRoundReminder'
export const ACTION_POST_FULFILLED = 'postFulfilled'
export const ACTION_POST_UNFULFILLED = 'postUnfulfilled'
export const ACTION_TASK_ASSIGNED = 'taskAssigned'
export const ACTION_TASK_STATUS_CHANGED = 'taskStatusChanged'
export const ACTION_TASK_DUE_SOON = 'taskDueSoon'
export const ACTION_USAGE_ALMOST_OUT = 'usageAlmostOut'

// What a group can run out of, as it reads in the middle of a sentence ("Almost out of ...")
export function usageMeterPhrase (meter, t) {
  switch (meter) {
    case 'ai_tokens': return t('AI tokens')
    case 'room_video_seconds': return t('video room minutes')
    case 'room_audio_seconds': return t('audio room minutes')
    case 'recording_seconds': return t('recording minutes')
    case 'caption_seconds': return t('caption minutes')
    case 'storage_bytes': return t('storage')
    default: return t('your allowance')
  }
}

const DIRECT_ACTIONS = [ACTION_MENTION, ACTION_COMMENT_MENTION, ACTION_APPROVED_JOIN_REQUEST]

/**
 * Whether a notification is aimed at its reader: a mention, an approved join request, or a comment
 * that replies to them (the server sets replyToYou). The web app shows a toast for these.
 */
export function isDirectAction (notification) {
  const activity = notification?.activity
  if (!activity) return false
  return DIRECT_ACTIONS.includes(activity.action) || (activity.action === ACTION_NEW_COMMENT && !!activity.replyToYou)
}

export default function NotificationPresenter (notification) {
  return {
    ...notification,
    title: notification.title,
    body: notification.body
  }
}

export function titleForNotification (notification, t) {
  const { activity: { action, actor, post, group, track, fundingRound, meta: { reasons, statusName, usageMeter, when } } } = notification

  const postSummary = post ? (post.title && post.title.length > 0 ? post.title : truncateHTML(post.details)) : null
  const name = actor?.name

  switch (action) {
    case ACTION_USAGE_ALMOST_OUT:
      return t('Almost out of {{what}}', { what: usageMeterPhrase(usageMeter, t) })
    case ACTION_NEW_COMMENT:
      return t('New comment on "<strong>{{postSummary}}</strong>" in {{groupName}}', { postSummary, groupName: group?.name })
    case ACTION_CHAT: {
      const topicReason = find(reasons, r => r.startsWith('chat: '))
      const topic = topicReason?.split(': ')[1]
      if (topic) {
        return t('New chat in {{groupName}} <strong>#{{name}}</strong>', { groupName: group?.name, name: topic })
      }
      return t('New chat in <strong>{{name}}</strong>', { name: group?.name })
    }
    case ACTION_TAG: {
      const tagReason = find(reasons, r => r.startsWith('tag: '))
      const tag = tagReason.split(': ')[1]
      return t('New post in {{groupName}} <strong>{{name}}</strong>', { groupName: group?.name, name: '#' + tag })
    }
    case ACTION_NEW_POST:
      return t('New post in <strong>{{name}}</strong>', { name: group.name })
    case ACTION_JOIN_REQUEST:
      return t('New Join Request')
    case ACTION_GROUP_INVITATION:
      return t('New Invitation')
    case ACTION_APPROVED_JOIN_REQUEST:
      return t('Join Request Approved')
    case ACTION_MENTION:
      return t('<strong>{{name}}</strong> mentioned you', { name })
    case ACTION_COMMENT_MENTION:
      return t('<strong>{{name}}</strong> mentioned you in a comment on <strong>{{postSummary}}</strong>', { name, postSummary })
    case ACTION_ANNOUNCEMENT:
      return t('New announcement in <strong>{{groupName}}</strong>', { groupName: group.name })
    case ACTION_DONATION_TO:
      return t('<strong>You</strong> contributed to a project')
    case ACTION_DONATION_FROM:
      return t('<strong>{{name}}</strong> contributed to your project', { name })
    case ACTION_EVENT_INVITATION:
      return t('<strong>{{name}}</strong> invited you to an event', { name })
    case ACTION_GROUP_CHILD_GROUP_INVITE:
      return t('Your group has been invited')
    case ACTION_GROUP_CHILD_GROUP_INVITE_ACCEPTED:
      return t('New Group Joined')
    case ACTION_GROUP_PARENT_GROUP_JOIN_REQUEST:
      return t('Group Requesting to Join')
    case ACTION_GROUP_PARENT_GROUP_JOIN_REQUEST_ACCEPTED:
      return t('New Group Joined')
    case ACTION_GROUP_PEER_GROUP_INVITE:
      return t('Your group has been invited to form a peer relationship')
    case ACTION_GROUP_PEER_GROUP_INVITE_ACCEPTED:
      return t('Peer Groups Connected')
    case ACTION_INVITATION_ACCEPTED:
      return t('<strong>{{name}}</strong> joined <strong>{{groupName}}</strong>, say hi', { name, groupName: group.name })
    case ACTION_MEMBER_JOINED_GROUP:
      return t('New Member joined <strong>{{groupName}}</strong>', { groupName: group.name })
    case ACTION_GROUP_ASSISTANT_AGREEMENT:
      return t('<strong>{{groupName}}</strong> updated its agreements', { groupName: group.name })
    case ACTION_TRACK_COMPLETED:
      return t('Track <strong>{{trackName}}</strong> Completed', { trackName: track?.space?.name })
    case ACTION_TRACK_ENROLLMENT:
      return t('New Enrollment in Track <strong>{{trackName}}</strong>', { trackName: track?.space?.name })
    case ACTION_FUNDING_ROUND_NEW_SUBMISSION:
      return t('New Submission to Funding Round <strong>{{fundingRoundName}}</strong>', { fundingRoundName: fundingRound?.group?.name })
    case ACTION_FUNDING_ROUND_PHASE_TRANSITION: {
      return t('Funding Round <strong>{{fundingRoundName}}</strong>', { fundingRoundName: fundingRound?.group?.name })
    }
    case ACTION_FUNDING_ROUND_REMINDER: {
      return t('Funding Round <strong>{{fundingRoundName}}</strong> reminder', { fundingRoundName: fundingRound?.group?.name })
    }
    case ACTION_POST_FULFILLED:
      return t('<strong>{{name}}</strong> closed your post', { name })
    case ACTION_POST_UNFULFILLED:
      return t('<strong>{{name}}</strong> reopened your post', { name })
    case ACTION_TASK_ASSIGNED:
      return t('<strong>{{name}}</strong> assigned you to a task', { name })
    case ACTION_TASK_STATUS_CHANGED:
      return t('<strong>{{name}}</strong> moved a task to <strong>{{statusName}}</strong>', { name, statusName })
    case ACTION_TASK_DUE_SOON:
      return when === 'today' ? t('A task you’re on is due today') : t('A task you’re on is due tomorrow')
    default:
      return null
  }
}

export function bodyForNotification (notification, t) {
  const { activity: { action, actor, post, comment, group, otherGroup, contributionAmount, meta: { phase, reminderType, usagePercent } } } = notification

  const postSummary = post ? (post.title && post.title.length > 0 ? post.title : truncateHTML(post.details)) : null
  const name = actor?.name

  switch (action) {
    case ACTION_USAGE_ALMOST_OUT:
      return t('<strong>{{groupName}}</strong> has used {{percent}}% of what it has for this. Add more in Group Settings.', { groupName: group?.name, percent: usagePercent })
    case ACTION_COMMENT_MENTION:
    case ACTION_NEW_COMMENT: {
      const text = truncateHTML(comment.text)
      return t('<strong>{{name}}</strong> wrote: "{{text}}"', { name, text })
    }
    case ACTION_CHAT:
    case ACTION_TAG:
    case ACTION_NEW_POST:
    case ACTION_ANNOUNCEMENT:
    case ACTION_MENTION: {
      return t('<strong>{{name}}</strong> wrote: "{{text}}"', { name, text: postSummary })
    }
    case ACTION_JOIN_REQUEST:
      if (otherGroup?.name) {
        return t('<strong>{{name}}</strong> asked to join {{spaceName}} in {{groupName}}', {
          name,
          spaceName: group.name,
          groupName: otherGroup.name
        })
      }
      return t('<strong>{{name}}</strong> asked to join {{groupName}}', { name, groupName: group.name })
    case ACTION_GROUP_INVITATION:
      if (otherGroup?.name) {
        return t('<strong>{{name}}</strong> has invited you to join them in space {{spaceName}} in {{groupName}}', {
          name,
          spaceName: group.name,
          groupName: otherGroup.name
        })
      }
      return t('<strong>{{name}}</strong> has invited you to join them in {{groupName}}', { name, groupName: group.name })
    case ACTION_APPROVED_JOIN_REQUEST:
      return t('<strong>{{name}}</strong> approved your request to join {{groupName}}', { name, groupName: group.name })
    case ACTION_DONATION_TO:
      return t('<strong>{{name}}</strong> contributed {{amount}} to "{{postSummary}}"', { name: 'You', amount: contributionAmount / 100, postSummary })
    case ACTION_DONATION_FROM:
      return t('<strong>{{name}}</strong> contributed {{amount}} to "{{postSummary}}""', { name, amount: contributionAmount / 100, postSummary })
    case ACTION_EVENT_INVITATION:
      return t('<strong>{{name}}</strong> invited you to: "{{postSummary}}"', { name, postSummary })
    case ACTION_GROUP_CHILD_GROUP_INVITE:
      return t('<strong>{{groupName}}</strong> has invited <strong>{{name}}</strong> to join it', { groupName: group.name, name: otherGroup.name })
    case ACTION_GROUP_CHILD_GROUP_INVITE_ACCEPTED:
    case ACTION_GROUP_PARENT_GROUP_JOIN_REQUEST_ACCEPTED:
      return t('<strong>{{groupName}}</strong> has joined <strong>{{otherGroupName}}</strong>', { groupName: group.name, otherGroupName: otherGroup.name })
    case ACTION_GROUP_PARENT_GROUP_JOIN_REQUEST:
      return t('<strong>{{groupName}}</strong> has requested to join <strong>{{otherGroupName}}</strong>', { groupName: group.name, otherGroupName: otherGroup.name })
    case ACTION_GROUP_PEER_GROUP_INVITE:
      return t('<strong>{{groupName}}</strong> has invited <strong>{{otherGroupName}}</strong> to form a peer relationship', { groupName: group.name, otherGroupName: otherGroup.name })
    case ACTION_GROUP_PEER_GROUP_INVITE_ACCEPTED:
      return t('<strong>{{groupName}}</strong> has connected with <strong>{{otherGroupName}}</strong> as peer groups', { groupName: group.name, otherGroupName: otherGroup.name })
    case ACTION_INVITATION_ACCEPTED:
      return t('They accepted your invitation')
    case ACTION_MEMBER_JOINED_GROUP:
      return t('<strong>{{name}}</strong> joined your group. Time to welcome them in!', { name })
    case ACTION_GROUP_ASSISTANT_AGREEMENT:
      return t('Please choose whether your posts can be shared with the group’s AI assistant')
    case ACTION_TRACK_COMPLETED:
      return t('<strong>{{name}}</strong> completed the track', { name })
    case ACTION_TRACK_ENROLLMENT:
      return t('<strong>{{name}}</strong> enrolled in the track', { name })
    case ACTION_FUNDING_ROUND_NEW_SUBMISSION:
      return t('<strong>{{name}}</strong> submitted "{{postSummary}}"', { name, postSummary })
    case ACTION_FUNDING_ROUND_PHASE_TRANSITION: {
      switch (phase) {
        case 'submissions':
          return t('Submissions are now open')
        case 'discussion':
          return t('Submissions have closed and discussions are open')
        case 'voting':
          return t('Voting is now open')
        case 'completed':
          return t('Voting has closed and the round has ended')
      }
      break
    }
    case ACTION_FUNDING_ROUND_REMINDER: {
      switch (reminderType) {
        case 'submissionsClosing1Day':
          return t('Submissions close in 1 day')
        case 'submissionsClosing3Days':
          return t('Submissions close in 3 days')
        case 'votingClosing1Day':
          return t('Voting closes in 1 day')
        case 'votingClosing3Days':
          return t('Voting closes in 3 days')
      }
      break
    }
    case ACTION_POST_FULFILLED:
    case ACTION_POST_UNFULFILLED:
    case ACTION_TASK_ASSIGNED:
    case ACTION_TASK_STATUS_CHANGED:
    case ACTION_TASK_DUE_SOON:
      return t('"<strong>{{postSummary}}</strong>"', { postSummary })
    default:
      return null
  }
}

/**
 * Post notification links must use the nested space path when the activity
 * group is a space. `/groups/:spaceSlug/...` loads the space as a top-level
 * group and remounts the app before AuthLayoutRouter redirects.
 */
function groupPostUrlOpts (group, groupSlug, homeRoute) {
  const parentSlug = group?.parentGroup?.slug
  if (parentSlug && (group?.type === 'space' || group?.parentId)) {
    return {
      groupSlug: parentSlug,
      spaceSlug: localSpaceSlug(parentSlug, group.slug),
      homeRoute: homeRoute || get('homeRoute', group)
    }
  }
  return { groupSlug, homeRoute }
}

export function urlForNotification ({ id, activity: { action, actor, post, comment, group, fundingRound, meta: { reasons }, otherGroup, track } }) {
  const groupSlug = get('slug', group) ||
    // 2020-06-03 - LEJ
    // Some notifications (i.e. new comment and comment mention)
    // didn't have a group available on the activity object,
    // so pulling from the post object for those cases.
    // Once all legacy notifications are purged, or migrated,
    // this line can be removed.
    get('0.slug', post?.groups?.toRefArray())

  const homeRoute = get('homeRoute', group)
  const otherGroupSlug = get('slug', otherGroup)
  const postOpts = groupPostUrlOpts(group, groupSlug, homeRoute)
  post = presentPost(post)

  switch (action) {
    case ACTION_ANNOUNCEMENT:
      return primaryPostUrl(post, postOpts)
    case ACTION_APPROVED_JOIN_REQUEST:
      return groupUrl(groupSlug)
    case ACTION_EVENT_INVITATION:
      return primaryPostUrl(post, postOpts)
    case ACTION_GROUP_CHILD_GROUP_INVITE:
      return groupUrl(groupSlug, 'settings/relationships')
    case ACTION_GROUP_CHILD_GROUP_INVITE_ACCEPTED:
      return groupUrl(otherGroupSlug)
    case ACTION_GROUP_PARENT_GROUP_JOIN_REQUEST:
      return groupUrl(otherGroupSlug, 'settings/relationships')
    case ACTION_GROUP_PARENT_GROUP_JOIN_REQUEST_ACCEPTED:
      return groupUrl(groupSlug)
    case ACTION_GROUP_PEER_GROUP_INVITE:
      return groupUrl(otherGroupSlug, 'settings/relationships')
    case ACTION_GROUP_PEER_GROUP_INVITE_ACCEPTED:
      return groupUrl(groupSlug)
    case ACTION_JOIN_REQUEST: {
      const parentSlug = group?.parentGroup?.slug || otherGroupSlug
      if (parentSlug && groupSlug) {
        return spaceUrl(parentSlug, localSpaceSlug(parentSlug, groupSlug), 'requests')
      }
      return groupUrl(groupSlug, 'settings/requests')
    }
    case ACTION_GROUP_INVITATION:
      return '/my/invitations'
    case ACTION_NEW_COMMENT:
    case ACTION_COMMENT_MENTION:
      return primaryPostUrl(post, { commentId: comment.id, ...postOpts })
    case ACTION_CHAT:
    case ACTION_NEW_POST:
    case ACTION_MENTION: {
      return primaryPostUrl(post, postOpts)
    }
    case ACTION_INVITATION_ACCEPTED:
      // For a space, open the profile in its parent group: the inviter may not be in the space
      return personUrl(actor.id, otherGroupSlug || groupSlug)
    case ACTION_MEMBER_JOINED_GROUP:
      return personUrl(actor.id, groupSlug)
    case ACTION_GROUP_ASSISTANT_AGREEMENT:
      // Opening the group shows the agreements prompt; the About page keeps the answer to change later
      return groupUrl(groupSlug, 'about')
    case ACTION_TAG: {
      return primaryPostUrl(post, postOpts)
    }
    case ACTION_TRACK_COMPLETED:
    case ACTION_TRACK_ENROLLMENT:
      return trackUrl(track.id, { groupSlug, space: track.space })
    case ACTION_FUNDING_ROUND_NEW_SUBMISSION:
    case ACTION_FUNDING_ROUND_PHASE_TRANSITION:
    case ACTION_FUNDING_ROUND_REMINDER: {
      const space = fundingRound?.group
      const parentSlug = space?.parentGroup?.slug || groupSlug
      const tab = action === ACTION_FUNDING_ROUND_PHASE_TRANSITION ? undefined : 'funding-round-submissions'
      return fundingRoundUrl(fundingRound.id, { groupSlug: parentSlug, space, tab })
    }
    case ACTION_POST_FULFILLED:
    case ACTION_POST_UNFULFILLED:
    case ACTION_TASK_ASSIGNED:
    case ACTION_TASK_STATUS_CHANGED:
    case ACTION_TASK_DUE_SOON:
      return primaryPostUrl(post, postOpts)
    case ACTION_USAGE_ALMOST_OUT:
      return groupUrl(groupSlug, 'settings/usage')
  }
}

export function imageForNotification (notification) {
  const { activity: { action, actor, group } } = notification
  switch (action) {
    case ACTION_MEMBER_JOINED_GROUP:
    case ACTION_GROUP_ASSISTANT_AGREEMENT:
    case ACTION_FUNDING_ROUND_NEW_SUBMISSION:
    case ACTION_FUNDING_ROUND_PHASE_TRANSITION:
    case ACTION_FUNDING_ROUND_REMINDER:
    case ACTION_USAGE_ALMOST_OUT:
      return group?.avatarUrl
    default:
      return actor.avatarUrl
  }
}
