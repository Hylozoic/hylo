import { isEmpty } from 'lodash'
import { get, includes } from 'lodash/fp'
import { refineOne } from './util/relations'
import sentry from '../../lib/sentry'
import { broadcast, userRoom } from '../services/Websockets'
import RedisPubSub from '../services/RedisPubSub'
import { getLocaleStrings } from '../../lib/i18n/locales'
import { ensureGroupParent, groupDisplayNameWithParent, senderNameForGroup, senderNameViaHylo } from '../../lib/email/senderNameViaHylo'
import { isReplyToReader } from './notification/isReplyToReader'
import { UNSUBSCRIBE_KIND } from '../../lib/email/unsubscribeKinds'
import { PRIORITY_REASONS } from './notification/priorityReasons'
import { pushGroupingFor, pushIdempotencyKey } from './notification/pushGrouping'
import { outsideSpaceForMention } from './group/outsideMentions'

// Workers run sendUnsent concurrently; rows claimed longer ago than this are eligible again.
const STALE_NOTIFICATION_CLAIM_MINUTES = 30

// A push is only useful soon after the event, so failed ones are retried quickly and then dropped
const PUSH_WINDOW_MINUTES = 15
const PUSH_RETRY_MINUTES = 2
// A little over PUSH_RETRY_MINUTES, so the failed push can be claimed again when the job runs
const PUSH_RETRY_JOB_DELAY_MS = 135 * 1000

// Extracts pathname + search from a full route URL so query params (e.g. commentId, postId)
// are preserved in push notification deep links. Using .pathname alone silently drops them.
function routeToPath (routeURL) {
  const parsed = new URL(routeURL)
  return parsed.pathname + parsed.search
}

// Subject location for new-post emails. Spaces include the parent group:
// "Parent Group > space name". Regular groups stay as the group name.
async function groupNameForNewPostEmail (group) {
  await ensureGroupParent(group)
  return groupDisplayNameWithParent(group)
}

// Returns the best group to use for a notification (push deep link or email).
// Prefers the activity's group_id, but only if the reader is actually a member of it.
// Falls back to groupForFrontendRouteForUser, which checks post groups against the reader's
// memberships and returns null for public posts (producing a /public/post/... URL).
// The only group it returns that the reader is not a member of is an Open space they were mentioned
// in from outside: that link shows the space's join page, then the post once they join.
async function groupForNotificationForUser (post, activity, userId) {
  const activityGroupId = activity.get('group_id')
  if (activityGroupId) {
    const userGroupIds = await Group.pluckIdsForMember(userId)
    if (userGroupIds.includes(activityGroupId)) {
      return Group.find(activityGroupId)
    }
  }
  return await post.groupForFrontendRouteForUser(userId) || outsideSpaceForMention(activity, post)
}

const UNSENT_NOTIFICATION_BATCH_SIZE = 200

const EMAIL_SKIPPED = 'skipped'

const TYPE = {
  Mention: 'mention', // you are mentioned in a post or comment
  Chat: 'chat', // someone chats you in a chat room you subscribe to
  TagFollow: 'TagFollow',
  NewPost: 'newPost',
  Comment: 'comment', // someone makes a comment on a post you follow
  Contribution: 'contribution', // you are added as a contributor
  FollowAdd: 'followAdd', // you are added as a follower
  Follow: 'follow', // someone follows your post
  Unfollow: 'unfollow', // someone leaves your post
  PostFulfilled: 'postFulfilled', // a moderator closed a post
  PostUnfulfilled: 'postUnfulfilled', // a moderator reopened a post
  TaskAssigned: 'taskAssigned', // someone else put you on a task
  TaskStatusChanged: 'taskStatusChanged', // a task you are on or created moved to another column
  TaskDueSoon: 'taskDueSoon', // a task you are on is due tomorrow or today
  Welcome: 'welcome', // a welcome post
  JoinRequest: 'joinRequest', // Someone asks to join a group
  ApprovedJoinRequest: 'approvedJoinRequest', // A request to join a group is approved
  GroupInvitation: 'groupInvitation', // An existing Hylo user is invited to a group or space
  InvitationAccepted: 'invitationAccepted', // Someone joined with the email invitation you sent
  GroupChildGroupInvite: 'groupChildGroupInvite', // A child group is invited to join a parent group
  GroupChildGroupInviteAccepted: 'groupChildGroupInviteAccepted',
  GroupParentGroupJoinRequest: 'groupParentGroupJoinRequest', // A child group is requesting to join a parent group
  GroupParentGroupJoinRequestAccepted: 'groupParentGroupJoinRequestAccepted',
  GroupPeerGroupInvite: 'groupPeerGroupInvite',
  GroupPeerGroupInviteAccepted: 'groupPeerGroupInviteAccepted',
  Message: 'message',
  Announcement: 'announcement',
  DonationTo: 'donation to',
  DonationFrom: 'donation from',
  TrackCompleted: 'trackCompleted',
  TrackEnrollment: 'trackEnrollment',
  FundingRoundNewSubmission: 'fundingRoundNewSubmission', // New submission to a funding round
  FundingRoundPhaseTransition: 'fundingRoundPhaseTransition', // Phase transition in a funding round
  FundingRoundReminder: 'fundingRoundReminder', // Reminder for funding round deadline
  UsageAlmostOut: 'usageAlmostOut' // A group is almost out of something Hylo Pro meters
}

const MEDIUM = {
  InApp: 0,
  Push: 1,
  Email: 2
}

module.exports = bookshelf.Model.extend({
  tableName: 'notifications',
  requireFetch: false,
  hasTimestamps: true,

  activity: function () {
    return this.belongsTo(Activity)
  },

  post: function () {
    return this.related('activity').related('post')
  },

  comment: function () {
    return this.related('activity').related('comment')
  },

  reader: function () {
    return this.related('activity').related('reader')
  },

  actor: function () {
    return this.related('activity').related('actor')
  },

  projectContribution: function () {
    return this.relations.activity.relations.projectContribution
  },

  locale: function () {
    return this.reader().get('settings')?.locale || this.actor().getLocale()
  },

  track: function () {
    return this.related('activity').related('track')
  },

  fundingRound: function () {
    return this.related('activity').related('fundingRound')
  },

  send: async function () {
    if (await this.shouldBeBlocked() || await this.isForGroupsReaderLeft()) {
      this.destroy()
      return
    }
    const userId = this.reader().id
    // A send that reports `false` throws so sendUnsent records failed_at and retries it.
    switch (this.get('medium')) {
      case MEDIUM.Push:
        if (process.env.PUSH_NOTIFICATIONS_ENABLED === 'true' || (await User.isTester(userId))) {
          if (await this.sendPush() === false) throw new Error('Push notification was not delivered')
        }
        break
      case MEDIUM.Email:
        if (process.env.EMAIL_NOTIFICATIONS_ENABLED === 'true' || (await User.isTester(userId))) {
          if (await this.sendEmail() === false) throw new Error('Email notification was not delivered')
        }
        break
      case MEDIUM.InApp: {
        await User.incNewNotificationCount(userId)
        await this.updateUserSocketRoom(userId)
        break
      }
    }
    await this.save({
      sent_at: (new Date()).toISOString(),
      processing_started_at: null
    }, { patch: true })
    return Promise.resolve()
  },

  // Whether this is a push that will still be recent enough to send when the retry job runs
  canRetryPush: function () {
    if (this.get('medium') !== MEDIUM.Push) return false
    const expiresAt = new Date(this.get('created_at')).getTime() + PUSH_WINDOW_MINUTES * 60 * 1000
    return Date.now() + PUSH_RETRY_JOB_DELAY_MS < expiresAt
  },

  sendPush: async function () {
    switch (Notification.priorityReason(this.relations.activity.get('meta').reasons)) {
      case 'announcement':
        return this.sendAnnouncementPush()
      case 'approvedJoinRequest':
        return this.sendApprovedJoinRequestPush()
      case 'commentMention':
        return this.sendCommentPush('mention')
      case 'donation to':
        return this.sendPushDonationTo()
      case 'donation from':
        return this.sendPushDonationFrom()
      case 'eventInvitation':
        return this.sendEventInvitationPush()
      case 'groupChildGroupInvite':
        return this.sendGroupChildGroupInvitePush()
      case 'groupChildGroupInviteAccepted':
        return this.sendGroupChildGroupInviteAcceptedPush()
      case 'groupParentGroupJoinRequest':
        return this.sendGroupParentGroupJoinRequestPush()
      case 'groupParentGroupJoinRequestAccepted':
        return this.sendGroupParentGroupJoinRequestAcceptedPush()
      case 'groupPeerGroupInvite':
        return this.sendGroupPeerGroupInvitePush()
      case 'groupPeerGroupInviteAccepted':
        return this.sendGroupPeerGroupInviteAcceptedPush()
      case 'joinRequest':
        return this.sendJoinRequestPush()
      case 'groupInvitation':
        return this.sendGroupInvitationPush()
      case 'memberJoinedGroup':
        return this.sendMemberJoinedGroupPush()
      case 'groupAssistantAgreement':
        return this.sendGroupAssistantAgreementPush()
      case 'invitationAccepted':
        return this.sendInvitationAcceptedPush()
      case 'mention':
        return this.sendPostPush('mention')
      case 'newComment':
        return this.sendCommentPush()
      case 'newContribution':
        return this.sendContributionPush()
      case 'newPost':
      case 'tag':
        return this.sendPostPush()
      case 'chat':
        return this.sendPostPush('chat')
      case 'trackCompleted':
        return this.sendTrackCompletedPush()
      case 'trackEnrollment':
        return this.sendTrackEnrollmentPush()
      case 'postFulfilled':
      case 'postUnfulfilled':
        return this.sendPostModeratedFulfillmentPush()
      case 'taskAssigned':
      case 'taskStatusChanged':
      case 'taskDueSoon':
        return this.sendTaskPush()
      case 'voteReset':
        return this.sendPostPush('voteReset')
      case 'fundingRoundNewSubmission':
        return this.sendFundingRoundNewSubmissionPush()
      case 'fundingRoundPhaseTransition':
        return this.sendFundingRoundPhaseTransitionPush()
      case 'fundingRoundReminder':
        return this.sendFundingRoundReminderPush()
      default:
        return Promise.resolve()
    }
  },

  // Sends this notification's push. `group` is the group or space it is about, whose name becomes the
  // heading; leave it out for pushes that don't belong to one. The key is the same on every attempt,
  // so OneSignal doesn't deliver a push again when we retry because its answer was lost.
  pushToReader: function (alertText, path, group, { collapse } = {}) {
    const reader = this.reader()
    return reader.sendPushNotification(alertText, path, {
      ...pushGroupingFor(group, { collapse }),
      idempotencyKey: pushIdempotencyKey('notification', this.id, reader.id, new Date(this.get('created_at')).getTime())
    })
  },

  sendApprovedJoinRequestPush: function () {
    const groupIds = Activity.groupIds(this.relations.activity)
    if (isEmpty(groupIds)) throw new Error('no group ids in activity')
    const locale = this.locale()
    return Group.find(groupIds[0])
      .then(group => {
        const path = routeToPath(Frontend.Route.group(group))
        const alertText = PushNotification.textForApprovedJoinRequest(group, this.actor(), locale)
        return this.pushToReader(alertText, path, group)
      })
  },

  sendAnnouncementPush: async function (version) {
    const post = this.post()
    const activity = this.relations.activity
    const reader = this.reader()
    const locale = this.locale()
    const group = await groupForNotificationForUser(post, activity, reader.id)
    if (!group) throw new Error('no member group for reader in activity')
    const path = routeToPath(Frontend.Route.post(post, group))
    const alertText = PushNotification.textForAnnouncement(post, locale)
    return this.pushToReader(alertText, path, group)
  },

  sendContributionPush: function (version) {
    const locale = this.locale()
    return this.load(['contribution', 'contribution.post'])
      .then(() => {
        const { contribution } = this.relations.activity.relations
        const path = routeToPath(Frontend.Route.post(contribution.relations.post))
        const alertText = PushNotification.textForContribution(contribution, version, locale)
        return this.pushToReader(alertText, path)
      })
  },

  sendTrackCompletedPush: async function () {
    const track = this.track()
    const locale = this.locale()
    const path = routeToPath(Frontend.Route.track(track))
    const trackName = await track.displayName()
    const alertText = PushNotification.textForTrackCompleted(trackName, this.actor(), locale)
    return this.pushToReader(alertText, path, await track.group().fetch())
  },

  sendTrackEnrollmentPush: async function () {
    const track = this.track()
    const locale = this.locale()
    const path = routeToPath(Frontend.Route.track(track))
    const trackName = await track.displayName()
    const alertText = PushNotification.textForTrackEnrollment(trackName, this.actor(), locale)
    return this.pushToReader(alertText, path, await track.group().fetch())
  },

  sendEventInvitationPush: function () {
    const post = this.post()
    const actor = this.actor()
    const locale = this.locale()
    const groupIds = Activity.groupIds(this.relations.activity)
    if (isEmpty(groupIds)) throw new Error('no group ids in activity')
    return Group.find(groupIds[0])
      .then(group => {
        const path = routeToPath(Frontend.Route.post(post, group))
        const alertText = PushNotification.textForEventInvitation(post, actor, locale)
        return this.pushToReader(alertText, path, group)
      })
  },

  sendPostPush: async function (version) {
    const post = this.post()
    const activity = this.relations.activity
    const reader = this.reader()
    const locale = this.locale()

    const group = await groupForNotificationForUser(post, activity, reader.id)
    const path = routeToPath(Frontend.Route.post(post, group))
    const alertText = PushNotification.textForPost(post, group, version, locale)
    return this.pushToReader(alertText, path, group, { collapse: version === 'chat' })
  },

  sendCommentPush: async function (version) {
    const comment = this.comment()
    const post = comment.relations.post
    const reader = this.reader()
    const activity = this.relations.activity
    const locale = this.locale()

    if (!(await reader.enabledNotification(TYPE.Comment, MEDIUM.Push))) {
      return Promise.resolve()
    }

    const group = await groupForNotificationForUser(post, activity, reader.id)
    const path = routeToPath(Frontend.Route.comment({ comment, group, post }))
    const alertText = PushNotification.textForComment(comment, version, locale)
    return this.pushToReader(alertText, path, group)
  },

  sendJoinRequestPush: async function () {
    const activity = this.relations.activity
    const locale = this.locale()
    const groupId = activity.get('group_id')
    if (!groupId) throw new Error('no group ids in activity')
    const group = await Group.find(groupId)
    const parentGroup = activity.get('other_group_id')
      ? await activity.otherGroup().fetch()
      : null
    if (parentGroup) group.relations.parentGroup = parentGroup
    const path = routeToPath(Frontend.Route.groupJoinRequests(group))
    const alertText = PushNotification.textForJoinRequest(group, this.actor(), locale, parentGroup)
    return this.pushToReader(alertText, path, group)
  },

  sendGroupInvitationPush: async function () {
    const activity = this.relations.activity
    const locale = this.locale()
    const groupId = activity.get('group_id')
    if (!groupId) throw new Error('no group ids in activity')
    const group = await Group.find(groupId)
    const parentGroup = activity.get('other_group_id')
      ? await activity.otherGroup().fetch()
      : null
    const path = routeToPath(Frontend.Route.myInvitations())
    const alertText = PushNotification.textForGroupInvitation(group, this.actor(), locale, parentGroup)
    return this.pushToReader(alertText, path, group)
  },

  sendGroupChildGroupInvitePush: async function () {
    const childGroup = await this.relations.activity.otherGroup().fetch()
    const parentGroup = await this.relations.activity.group().fetch()
    const locale = this.locale()
    if (!childGroup || !parentGroup) throw new Error('Missing a group in activity')
    const path = routeToPath(Frontend.Route.groupRelationshipInvites(childGroup))
    const alertText = PushNotification.textForGroupChildGroupInvite(parentGroup, childGroup, this.actor(), locale)
    return this.pushToReader(alertText, path, childGroup)
  },

  sendGroupChildGroupInviteAcceptedPush: async function () {
    const childGroup = await this.relations.activity.group().fetch()
    const parentGroup = await this.relations.activity.otherGroup().fetch()
    const locale = this.locale()
    if (!childGroup || !parentGroup) throw new Error('Missing a group in activity')
    const reason = this.relations.activity.get('meta').reasons[0]
    const whichGroup = reason.split(':')[1]
    const groupMemberType = reason.split(':')[2]
    let alertPath, alertText
    if (whichGroup === 'parent' && groupMemberType === 'moderator') {
      alertPath = routeToPath(Frontend.Route.group(childGroup))
      alertText = PushNotification.textForGroupChildGroupInviteAcceptedParentModerator(parentGroup, childGroup, this.actor(), locale)
    } else if (whichGroup === 'parent' && groupMemberType === 'member') {
      alertPath = routeToPath(Frontend.Route.group(childGroup))
      alertText = PushNotification.textForGroupChildGroupInviteAcceptedParentMember(parentGroup, childGroup, this.actor(), locale)
    } else if (whichGroup === 'child' && groupMemberType === 'moderator') {
      alertPath = routeToPath(Frontend.Route.group(parentGroup))
      alertText = PushNotification.textForGroupChildGroupInviteAcceptedChildModerator(parentGroup, childGroup, this.actor(), locale)
    } else if (whichGroup === 'child' && groupMemberType === 'member') {
      alertPath = routeToPath(Frontend.Route.group(parentGroup))
      alertText = PushNotification.textForGroupChildGroupInviteAcceptedChildMember(parentGroup, childGroup, this.actor(), locale)
    }
    return this.pushToReader(alertText, alertPath, whichGroup === 'parent' ? parentGroup : childGroup)
  },

  sendGroupParentGroupJoinRequestPush: async function () {
    const parentGroup = await this.relations.activity.otherGroup().fetch()
    const childGroup = await this.relations.activity.group().fetch()
    const locale = this.locale()
    if (!childGroup || !parentGroup) throw new Error('Missing a group in activity')
    const path = routeToPath(Frontend.Route.groupRelationshipJoinRequests(parentGroup))
    const alertText = PushNotification.textForGroupParentGroupJoinRequest(parentGroup, childGroup, this.actor(), locale)
    return this.pushToReader(alertText, path, parentGroup)
  },

  sendGroupParentGroupJoinRequestAcceptedPush: async function () {
    const parentGroup = await this.relations.activity.otherGroup().fetch()
    const childGroup = await this.relations.activity.group().fetch()
    const locale = this.locale()
    if (!childGroup || !parentGroup) throw new Error('Missing a group in activity')
    const reason = this.relations.activity.get('meta').reasons[0]
    const whichGroup = reason.split(':')[1]
    const groupMemberType = reason.split(':')[2]
    let alertPath, alertText
    if (whichGroup === 'parent' && groupMemberType === 'moderator') {
      alertPath = routeToPath(Frontend.Route.group(childGroup))
      alertText = PushNotification.textForGroupParentGroupJoinRequestAcceptedParentModerator(parentGroup, childGroup, this.actor(), locale)
    } else if (whichGroup === 'parent' && groupMemberType === 'member') {
      alertPath = routeToPath(Frontend.Route.group(childGroup))
      alertText = PushNotification.textForGroupParentGroupJoinRequestAcceptedParentMember(parentGroup, childGroup, locale)
    } else if (whichGroup === 'child' && groupMemberType === 'moderator') {
      alertPath = routeToPath(Frontend.Route.group(parentGroup))
      alertText = PushNotification.textForGroupParentGroupJoinRequestAcceptedChildModerator(parentGroup, childGroup, this.actor(), locale)
    } else if (whichGroup === 'child' && groupMemberType === 'member') {
      alertPath = routeToPath(Frontend.Route.group(parentGroup))
      alertText = PushNotification.textForGroupParentGroupJoinRequestAcceptedChildMember(parentGroup, childGroup, locale)
    }
    return this.pushToReader(alertText, alertPath, whichGroup === 'parent' ? parentGroup : childGroup)
  },

  sendGroupPeerGroupInvitePush: async function () {
    const fromGroup = await this.relations.activity.group().fetch()
    const toGroup = await this.relations.activity.otherGroup().fetch()
    const locale = this.locale()
    if (!fromGroup || !toGroup) throw new Error('Missing a group in activity')
    const path = routeToPath(Frontend.Route.groupRelationshipInvites(toGroup))
    const alertText = PushNotification.textForGroupPeerGroupInvite(fromGroup, toGroup, this.actor(), locale)
    return this.pushToReader(alertText, path, toGroup)
  },

  sendGroupPeerGroupInviteAcceptedPush: async function () {
    const fromGroup = await this.relations.activity.group().fetch()
    const toGroup = await this.relations.activity.otherGroup().fetch()
    const locale = this.locale()
    if (!fromGroup || !toGroup) throw new Error('Missing a group in activity')

    // Only moderators get peer relationship acceptance notifications
    const alertPath = routeToPath(Frontend.Route.group(toGroup))
    const alertText = PushNotification.textForGroupPeerGroupInviteAccepted(fromGroup, toGroup, this.actor(), locale)
    return this.pushToReader(alertText, alertPath, fromGroup)
  },

  sendPushDonationTo: async function () {
    await this.load(['activity.projectContribution', 'activity.projectContribution.project', 'activity.projectContribution.user'])
    const projectContribution = this.projectContribution()
    const locale = this.locale()
    const path = routeToPath(Frontend.Route.post(projectContribution.relations.project))
    const alertText = PushNotification.textForDonationTo(projectContribution, locale)
    return this.pushToReader(alertText, path)
  },

  sendPushDonationFrom: async function () {
    await this.load(['activity.projectContribution', 'activity.projectContribution.project', 'activity.projectContribution.user'])
    const projectContribution = this.projectContribution()
    const locale = this.locale()
    const path = routeToPath(Frontend.Route.post(projectContribution.relations.project))
    const alertText = PushNotification.textForDonationFrom(projectContribution, locale)
    return this.pushToReader(alertText, path)
  },

  sendPostModeratedFulfillmentPush: async function () {
    const post = this.post()
    const activity = this.relations.activity
    const reader = this.reader()
    const locale = this.locale()
    const reason = Notification.priorityReason(activity.get('meta').reasons)
    const group = await groupForNotificationForUser(post, activity, reader.id)
    const path = routeToPath(Frontend.Route.post(post, group))
    const alertText = PushNotification.textForPostModeratedFulfillment(post, this.actor(), reason, locale)
    return this.pushToReader(alertText, path, group)
  },

  sendTaskPush: async function () {
    const post = this.post()
    const activity = this.relations.activity
    const reader = this.reader()
    const locale = this.locale()
    const meta = activity.get('meta') || {}
    const reason = Notification.priorityReason(meta.reasons)
    const group = await groupForNotificationForUser(post, activity, reader.id)
    const path = routeToPath(Frontend.Route.post(post, group))
    const alertText = PushNotification.textForTask(post, this.actor(), reason, meta, locale)
    return this.pushToReader(alertText, path, group)
  },

  sendPostModeratedFulfillmentEmail: async function () {
    const post = this.post()
    const actor = this.actor()
    const reader = this.reader()
    const activity = this.relations.activity
    const locale = this.locale()
    const L = getLocaleStrings(locale)
    const reason = Notification.priorityReason(activity.get('meta').reasons)
    const isUnfulfilled = reason === 'postUnfulfilled'

    const group = await groupForNotificationForUser(post, activity, reader.id)
    if (!group) throw new Error('no member group for reader in activity')

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'post_moderated_fulfillment_email',
      cti: reader.id,
      ctcn: group.get('name')
    }).toString()

    const postUrl = Frontend.Route.post(post, group) + clickthroughParams
    const subject = isUnfulfilled
      ? L.moderationPostReopenedEmailSubject()
      : L.moderationPostClosedEmailSubject()
    const body = isUnfulfilled
      ? L.moderationPostReopenedEmailContent({ post, group, actor })
      : L.moderationPostClosedEmailContent({ post, group, actor })

    return Email.sendModerationAction({
      email: reader.get('email'),
      templateData: {
        subject,
        body: body + `${postUrl}\n\n`,
        post_url: postUrl
      },
      locale
    })
  },

  // Assigned to a task, a task you're on or created changed column, or a task you're on is due
  // soon. The message is the push text. Replies go to the task as comments, like post emails.
  sendTaskEmail: async function () {
    const post = this.post()
    const actor = this.actor()
    const reader = this.reader()
    const activity = this.relations.activity
    const locale = this.locale()
    const meta = activity.get('meta') || {}
    const reason = Notification.priorityReason(meta.reasons)
    const replyTo = Email.postReplyAddress(post.id, reader.id)
    const group = await groupForNotificationForUser(post, activity, reader.id)

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'task_email',
      cti: reader.id,
      ...(group ? { ctcn: group.get('name') } : {})
    }).toString()

    // A due reminder isn't anyone's action, so it comes from the group rather than the task's creator
    const senderName = reason === 'taskDueSoon' && group
      ? await senderNameForGroup(group, locale)
      : senderNameViaHylo(actor.get('name'), locale)
    const message = PushNotification.textForTask(post, actor, reason, meta, locale)

    return Email.sendTaskNotification({
      email: reader.get('email'),
      locale,
      sender: {
        address: replyTo,
        reply_to: replyTo,
        name: senderName
      },
      data: {
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        group_name: group ? await groupNameForNewPostEmail(group) : null,
        message,
        subject: message,
        task_title: post.summary(),
        task_url: Frontend.Route.post(post, group, clickthroughParams)
      }
    })
  },

  sendGroupAssistantAgreementPush: async function () {
    const group = await this.relations.activity.group().fetch()
    const path = routeToPath(Frontend.Route.group(group))
    return this.reader().sendPushNotification(PushNotification.textForGroupAssistantAgreement(group, this.locale()), path)
  },

  sendMemberJoinedGroupPush: async function () {
    const group = await this.relations.activity.group().fetch()
    const actor = await this.relations.activity.actor().fetch()
    const locale = this.locale()
    const path = routeToPath(Frontend.Route.profile(actor, group))
    const alertText = PushNotification.textForMemberJoinedGroup(group, actor, locale)
    return this.pushToReader(alertText, path, group)
  },

  sendInvitationAcceptedPush: async function () {
    const { activity } = this.relations
    const group = await activity.group().fetch()
    // For a space, open the profile in its parent group: the inviter may not be in the space
    const parentGroup = activity.get('other_group_id') ? await activity.otherGroup().fetch() : null
    const actor = await activity.actor().fetch()
    const path = routeToPath(Frontend.Route.profile(actor, parentGroup || group))
    const alertText = PushNotification.textForInvitationAccepted(group, actor, this.locale())
    return this.reader().sendPushNotification(alertText, path)
  },

  sendEmail: async function () {
    const reason = Notification.priorityReason(this.relations.activity.get('meta').reasons)
    switch (reason) {
      case 'announcement':
        return this.sendAnnouncementEmail()
      case 'approvedJoinRequest':
        return this.sendApprovedJoinRequestEmail()
      case 'donation to':
        return this.sendDonationToEmail()
      case 'donation from':
        return this.sendDonationFromEmail()
      case 'eventInvitation':
        return this.sendEventInvitationEmail()
      case 'groupChildGroupInvite':
        return this.sendGroupChildGroupInviteEmail()
      case 'groupChildGroupInviteAccepted':
        return this.sendGroupChildGroupInviteAcceptedEmail()
      case 'groupParentGroupJoinRequest':
        return this.sendGroupParentGroupJoinRequestEmail()
      case 'groupParentGroupJoinRequestAccepted':
        return this.sendGroupParentGroupJoinRequestAcceptedEmail()
      case 'groupPeerGroupInvite':
        return this.sendGroupPeerGroupInviteEmail()
      case 'groupPeerGroupInviteAccepted':
        return this.sendGroupPeerGroupInviteAcceptedEmail()
      case 'joinRequest':
        return this.sendJoinRequestEmail()
      case 'memberJoinedGroup':
        return this.sendMemberJoinedGroupEmail()
      case 'mention':
        return this.sendPostMentionEmail()
      case 'newPost':
      case 'tag':
        return this.sendPostEmail()
      case 'trackCompleted':
        return this.sendTrackCompletedEmail()
      case 'trackEnrollment':
        return this.sendTrackEnrollmentEmail()
      case 'postFulfilled':
      case 'postUnfulfilled':
        return this.sendPostModeratedFulfillmentEmail()
      case 'taskAssigned':
      case 'taskDueSoon':
      case 'taskStatusChanged':
        return this.sendTaskEmail()
      case 'fundingRoundNewSubmission':
        return this.sendFundingRoundNewSubmissionEmail()
      case 'fundingRoundPhaseTransition':
        return this.sendFundingRoundPhaseTransitionEmail()
      case 'fundingRoundReminder':
        return this.sendFundingRoundReminderEmail()
      default:
        // Must not throw: an unhandled reason would otherwise be retried until it ages out.
        sentry.captureException(new Error('No email is defined for this notification reason'), {
          level: 'warning',
          extra: { notificationId: this.id, reason }
        })
        return EMAIL_SKIPPED
    }
  },

  sendAnnouncementEmail: async function () {
    const post = this.post()
    const reader = this.reader()
    const user = post.relations.user
    const replyTo = Email.postReplyAddress(post.id, reader.id)
    const locale = this.locale()

    const group = await groupForNotificationForUser(post, this.relations.activity, reader.id)
    if (!group) throw new Error('no member group for reader in activity')

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'announcement_email',
      cti: reader.id,
      ctcn: group.get('name')
    }).toString()

    return Email.sendPostNotification({
      email: reader.get('email'),
      locale,
      unsubscribe: { kind: UNSUBSCRIBE_KIND.GROUP_EMAIL, groupId: group.id },
      sender: {
        address: replyTo,
        reply_to: replyTo,
        name: senderNameViaHylo(user.get('name'), locale)
      },
      data: {
        announcement: true,
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        group_name: await groupNameForNewPostEmail(group),
        post: post.presentForEmail({ group, clickthroughParams, locale }),
        tracking_pixel_url: Analytics.pixelUrl('Announcement', { userId: reader.id })
      }
    })
  },

  sendPostEmail: async function () {
    const post = this.post()
    const reader = this.reader()
    const user = post.relations.user
    const replyTo = Email.postReplyAddress(post.id, reader.id)

    const locale = this.locale()
    const group = await groupForNotificationForUser(post, this.relations.activity, reader.id)
    if (!group) throw new Error('no member group for reader in activity')

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'post_email',
      cti: reader.id,
      ctcn: group.get('name')
    }).toString()

    return Email.sendPostNotification({
      email: reader.get('email'),
      locale,
      unsubscribe: { kind: UNSUBSCRIBE_KIND.GROUP_EMAIL, groupId: group.id },
      sender: {
        address: replyTo,
        reply_to: replyTo,
        name: senderNameViaHylo(user.get('name'), locale)
      },
      data: {
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        group_name: await groupNameForNewPostEmail(group),
        post: post.presentForEmail({ group, clickthroughParams, locale }),
        tracking_pixel_url: Analytics.pixelUrl('Post', { userId: reader.id })
      }
    })
  },

  sendPostMentionEmail: async function () {
    const post = this.post()
    const reader = this.reader()
    const user = post.relations.user
    const replyTo = Email.postReplyAddress(post.id, reader.id)
    const locale = this.locale()

    const group = await groupForNotificationForUser(post, this.relations.activity, reader.id)
    // Replying by email adds a comment, so someone who isn't in the space gets no reply address
    const canReply = !group || await GroupMembership.hasActiveMembership(reader, group)

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'post_mention_email',
      cti: reader.id,
      ctcn: group?.get('name')
    }).toString()

    return Email.sendPostMentionNotification({
      email: reader.get('email'),
      locale,
      sender: {
        ...(canReply && { address: replyTo, reply_to: replyTo }),
        name: senderNameViaHylo(user.get('name'), locale)
      },
      data: {
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        group_name: group?.get('name'),
        post: post.presentForEmail({ group, clickthroughParams, locale }),
        tracking_pixel_url: Analytics.pixelUrl('Mention in Post', { userId: reader.id })
      }
    })
  },

  sendGroupPeerGroupInviteEmail: async function () {
    const actor = this.actor()
    const reader = this.reader()
    const fromGroup = await this.relations.activity.group().fetch()
    const toGroup = await this.relations.activity.otherGroup().fetch()
    const invite = await GroupRelationshipInvite.forPair(fromGroup, toGroup).fetch()
    const locale = this.locale()

    if (!fromGroup || !toGroup || !invite) throw new Error('Missing group in activity')

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'group_peer_group_invite_email',
      cti: reader.id
    }).toString()

    return Email.sendGroupPeerGroupInviteNotification({
      email: reader.get('email'),
      locale,
      sender: {
        name: senderNameViaHylo(`${actor.get('name')} from ${fromGroup.get('name')}`, locale),
        address: process.env.EMAIL_SENDER
      },
      data: {
        child_group_avatar_url: toGroup.get('avatar_url'),
        child_group_name: toGroup.get('name'),
        child_group_settings_url: Frontend.Route.groupRelationshipInvites(toGroup) + clickthroughParams,
        description: invite.get('message'),
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        inviter_avatar_url: actor.get('avatar_url'),
        inviter_name: actor.get('name'),
        inviter_profile_url: Frontend.Route.profile(actor) + clickthroughParams,
        parent_group_avatar_url: fromGroup.get('avatar_url'),
        parent_group_name: fromGroup.get('name'),
        parent_group_url: Frontend.Route.group(fromGroup) + clickthroughParams
      }
    })
  },

  sendGroupPeerGroupInviteAcceptedEmail: async function () {
    const actor = this.actor()
    const reader = this.reader()
    const fromGroup = await this.relations.activity.group().fetch()
    const toGroup = await this.relations.activity.otherGroup().fetch()
    if (!fromGroup || !toGroup) throw new Error('Missing group in activity')

    const locale = this.locale()
    const reason = this.relations.activity.get('meta').reasons[0]
    const memberOf = reason.split(':')[1]
    const memberType = reason.split(':')[2]

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'group_peer_group_invite_accepted_email',
      cti: reader.id
    }).toString()

    return Email.sendGroupPeerGroupInviteAcceptedNotification({
      email: reader.get('email'),
      locale,
      sender: {
        name: 'The Team at Hylo',
        address: process.env.EMAIL_SENDER
      },
      data: {
        child_group_avatar_url: toGroup.get('avatar_url'),
        child_group_name: toGroup.get('name'),
        child_group_settings_url: Frontend.Route.groupRelationshipInvites(toGroup) + clickthroughParams,
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        inviter_avatar_url: actor.get('avatar_url'),
        inviter_name: actor.get('name'),
        inviter_profile_url: Frontend.Route.profile(actor) + clickthroughParams,
        memberOf,
        memberType,
        parent_group_avatar_url: fromGroup.get('avatar_url'),
        parent_group_name: fromGroup.get('name'),
        parent_group_url: Frontend.Route.group(fromGroup) + clickthroughParams
      }
    })
  },

  sendJoinRequestEmail: async function () {
    const actor = this.actor()
    const reader = this.reader()
    const activity = this.relations.activity
    const locale = this.locale()
    const groupId = activity.get('group_id')
    if (!groupId) throw new Error('no group ids in activity')

    const group = await Group.find(groupId)
    const parentGroup = activity.get('other_group_id')
      ? await activity.otherGroup().fetch()
      : null
    if (parentGroup) group.relations.parentGroup = parentGroup
    const groupLabel = parentGroup
      ? `${group.get('name')} in ${parentGroup.get('name')}`
      : group.get('name')

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'join_request_email',
      cti: reader.id,
      ctcn: groupLabel,
      check_join_requests: 1
    }).toString()

    return Email.sendJoinRequestNotification({
      email: reader.get('email'),
      locale,
      sender: { name: await senderNameForGroup(group, locale) },
      data: {
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        group_avatar_url: group.get('avatar_url'),
        group_name: groupLabel,
        group_url: Frontend.Route.group(group) + clickthroughParams,
        join_question_answers: await GroupJoinQuestionAnswer.latestAnswersFor(group.id, actor.id),
        requester_name: actor.get('name'),
        requester_avatar_url: actor.get('avatar_url'),
        requester_profile_url: Frontend.Route.profile(actor) + clickthroughParams,
        settings_url: Frontend.Route.groupJoinRequests(group) + clickthroughParams
      }
    })
  },

  sendApprovedJoinRequestEmail: async function () {
    const actor = this.actor()
    const reader = this.reader()
    const groupIds = Activity.groupIds(this.relations.activity)
    const locale = this.locale()

    if (isEmpty(groupIds)) throw new Error('no group ids in activity')
    const group = await Group.find(groupIds[0])

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'approved_join_request_email',
      cti: reader.id,
      ctcn: group.get('name')
    }).toString()

    const introduceParams = '?' + new URLSearchParams({
      ctt: 'approved_join_request_introduce_email',
      cti: reader.id,
      ctcn: group.get('name'),
      create: 'post'
    }).toString()

    return Email.sendApprovedJoinRequestNotification({
      email: reader.get('email'),
      locale,
      sender: { name: await senderNameForGroup(group, locale) },
      data: {
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        group_avatar_url: group.get('avatar_url'),
        group_name: group.get('name'),
        group_url: Frontend.Route.groupHome(group) + clickthroughParams,
        introduce_url: Frontend.Route.groupHome(group) + introduceParams,
        approver_name: actor.get('name'),
        approver_avatar_url: actor.get('avatar_url'),
        approver_profile_url: Frontend.Route.profile(actor) + clickthroughParams
      }
    })
  },

  sendGroupChildGroupInviteEmail: async function () {
    const actor = this.actor()
    const reader = this.reader()
    const childGroup = await this.relations.activity.otherGroup().fetch()
    const parentGroup = await this.relations.activity.group().fetch()
    const locale = this.locale()

    if (!childGroup || !parentGroup) throw new Error('Missing group in activity')

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'group_child_group_invite_email',
      cti: reader.id
    }).toString()

    return Email.sendGroupChildGroupInviteNotification({
      email: reader.get('email'),
      locale,
      sender: { name: senderNameViaHylo(`${actor.get('name')} from ${parentGroup.get('name')}`, locale) },
      data: {
        child_group_avatar_url: childGroup.get('avatar_url'),
        child_group_name: childGroup.get('name'),
        child_group_settings_url: Frontend.Route.groupRelationshipInvites(childGroup) + clickthroughParams,
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        inviter_avatar_url: actor.get('avatar_url'),
        inviter_name: actor.get('name'),
        inviter_profile_url: Frontend.Route.profile(actor) + clickthroughParams,
        parent_group_avatar_url: parentGroup.get('avatar_url'),
        parent_group_name: parentGroup.get('name'),
        parent_group_url: Frontend.Route.group(parentGroup) + clickthroughParams
      }
    })
  },

  sendGroupChildGroupInviteAcceptedEmail: async function () {
    const actor = this.actor()
    const reader = this.reader()
    const childGroup = await this.relations.activity.otherGroup().fetch()
    const parentGroup = await this.relations.activity.group().fetch()
    if (!childGroup || !parentGroup) throw new Error('Missing group in activity')
    const reason = this.relations.activity.get('meta').reasons[0]
    const memberOf = reason.split(':')[1]
    const memberType = reason.split(':')[2]
    const locale = this.locale()

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'group_child_group_invite_accepted_email',
      cti: reader.id
    }).toString()

    return Email.sendGroupChildGroupInviteAcceptedNotification({
      email: reader.get('email'),
      locale,
      sender: { name: 'The Team at Hylo' },
      data: {
        accepter_avatar_url: actor.get('avatar_url'),
        accepter_name: actor.get('name'),
        accepter_profile_url: Frontend.Route.profile(actor) + clickthroughParams,
        child_group_avatar_url: childGroup.get('avatar_url'),
        child_group_name: childGroup.get('name'),
        child_group_url: Frontend.Route.group(childGroup) + clickthroughParams,
        child_group_accessibility: childGroup.get('accessibility'),
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        memberOf, // Is the receiver a member of the parent or child group?
        memberType, // 'member' or 'moderator' of the group they are a part of
        parent_group_accessibility: parentGroup.get('accessibility'),
        parent_group_avatar_url: parentGroup.get('avatar_url'),
        parent_group_name: parentGroup.get('name'),
        parent_group_url: Frontend.Route.groupRelationships(parentGroup) + clickthroughParams
      }
    })
  },

  sendGroupParentGroupJoinRequestEmail: async function () {
    const actor = this.actor()
    const reader = this.reader()
    const parentGroup = await this.relations.activity.otherGroup().fetch()
    const childGroup = await this.relations.activity.group().fetch()
    const locale = this.locale()

    if (!childGroup || !parentGroup) throw new Error('Missing group in activity')

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'group_parent_group_join_request_email',
      cti: reader.id
    }).toString()

    return Email.sendGroupParentGroupJoinRequestNotification({
      email: reader.get('email'),
      locale,
      sender: { name: senderNameViaHylo(`${actor.get('name')} from ${childGroup.get('name')}`, locale) },
      data: {
        child_group_avatar_url: childGroup.get('avatar_url'),
        child_group_name: childGroup.get('name'),
        child_group_url: Frontend.Route.group(childGroup) + clickthroughParams,
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        parent_group_avatar_url: parentGroup.get('avatar_url'),
        parent_group_name: parentGroup.get('name'),
        parent_group_settings_url: Frontend.Route.groupRelationshipJoinRequests(parentGroup) + clickthroughParams,
        requester_avatar_url: actor.get('avatar_url'),
        requester_name: actor.get('name'),
        requester_profile_url: Frontend.Route.profile(actor) + clickthroughParams
      }
    })
  },

  sendGroupParentGroupJoinRequestAcceptedEmail: async function () {
    const actor = this.actor()
    const reader = this.reader()
    const childGroup = await this.relations.activity.group().fetch()
    const parentGroup = await this.relations.activity.otherGroup().fetch()
    if (!childGroup || !parentGroup) throw new Error('Missing group in activity')
    const reason = this.relations.activity.get('meta').reasons[0]
    const memberOf = reason.split(':')[1]
    const memberType = reason.split(':')[2]
    const locale = this.locale()

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'group_parent_group_join_request_accepted_email',
      cti: reader.id
    }).toString()

    return Email.sendGroupParentGroupJoinRequestAcceptedNotification({
      email: reader.get('email'),
      locale,
      sender: { name: 'The Team at Hylo' },
      data: {
        accepter_avatar_url: actor.get('avatar_url'),
        accepter_name: actor.get('name'),
        accepter_profile_url: Frontend.Route.profile(actor) + clickthroughParams,
        child_group_accessibility: childGroup.get('accessibility'),
        child_group_avatar_url: childGroup.get('avatar_url'),
        child_group_name: childGroup.get('name'),
        child_group_url: Frontend.Route.group(childGroup) + clickthroughParams,
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        memberOf, // Is the receiver a member of the parent or child group?
        memberType, // 'member' or 'moderator' of the group they are a part of
        parent_group_accessibility: parentGroup.get('accessibility'),
        parent_group_avatar_url: parentGroup.get('avatar_url'),
        parent_group_name: parentGroup.get('name'),
        parent_group_url: Frontend.Route.groupRelationships(parentGroup) + clickthroughParams
      }
    })
  },

  sendDonationToEmail: async function () {
    await this.load(['activity.post', 'activity.projectContribution', 'activity.projectContribution.project', 'activity.projectContribution.user'])
    const projectContribution = this.projectContribution()
    const project = this.post()
    const actor = this.actor()
    const reader = this.reader()
    const locale = this.locale()

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'donation_to_email',
      cti: reader.id
    }).toString()

    return Email.sendDonationToEmail({
      email: reader.get('email'),
      locale,
      sender: { name: senderNameViaHylo(project.summary(), locale) },
      data: {
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        project_title: project.summary(),
        project_url: Frontend.Route.post(project, null, clickthroughParams),
        contribution_amount: projectContribution.get('amount') / 100,
        contributor_name: actor.get('name'),
        contributor_avatar_url: actor.get('avatar_url'),
        contributor_profile_url: Frontend.Route.profile(actor) + clickthroughParams
      }
    })
  },

  sendDonationFromEmail: async function () {
    await this.load(['activity.post', 'activity.projectContribution', 'activity.projectContribution.project', 'activity.projectContribution.user'])
    const projectContribution = this.projectContribution()
    const project = this.post()
    const actor = this.actor()
    const reader = this.reader()
    const locale = this.locale()

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'donation_from_email',
      cti: reader.id
    }).toString()

    return Email.sendDonationFromEmail({
      email: reader.get('email'),
      locale,
      sender: { name: senderNameViaHylo(project.summary(), locale) },
      data: {
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        project_title: project.summary(),
        project_url: Frontend.Route.post(project, null, clickthroughParams),
        contribution_amount: projectContribution.get('amount') / 100,
        contributor_name: actor.get('name'),
        contributor_avatar_url: actor.get('avatar_url'),
        contributor_profile_url: Frontend.Route.profile(actor) + clickthroughParams
      }
    })
  },

  sendEventInvitationEmail: async function () {
    const post = this.post()
    const reader = this.reader()
    const inviter = this.actor()
    const replyTo = Email.postReplyAddress(post.id, reader.id)
    const groupIds = Activity.groupIds(this.relations.activity)
    const locale = this.locale()

    if (isEmpty(groupIds)) throw new Error('no group ids in activity')
    const group = await Group.find(groupIds[0])

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'event_invitation_email',
      cti: reader.id,
      ctcn: group.get('name')
    }).toString()

    return Email.sendEventInvitationEmail({
      email: reader.get('email'),
      locale,
      unsubscribe: { kind: UNSUBSCRIBE_KIND.GROUP_EMAIL, groupId: group.id },
      sender: {
        address: replyTo,
        reply_to: replyTo,
        name: senderNameViaHylo(inviter.get('name'), locale)
      },
      data: {
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        group_name: group.get('name'),
        post: post.presentForEmail({ group, clickthroughParams, locale }),
        tracking_pixel_url: Analytics.pixelUrl('Event Invitation', { userId: reader.id })
      }
    })
  },

  sendMemberJoinedGroupEmail: async function () {
    const actor = this.actor()
    const reader = this.reader()
    const groupIds = Activity.groupIds(this.relations.activity)
    const locale = this.locale()

    if (isEmpty(groupIds)) throw new Error('no group ids in activity')

    const group = await Group.find(groupIds[0])

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'member_joined_group_email',
      cti: reader.id,
      ctcn: group.get('name')
    }).toString()

    return Email.sendMemberJoinedGroupNotification({
      email: reader.get('email'),
      locale,
      sender: { name: senderNameViaHylo(actor.get('name'), locale) },
      data: {
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        group_name: group.get('name'),
        group_url: Frontend.Route.group(group) + clickthroughParams,
        group_avatar_url: group.get('avatar_url'),
        member_name: actor.get('name'),
        member_profile_url: Frontend.Route.profile(actor, group) + clickthroughParams,
        member_avatar_url: actor.get('avatar_url'),
        join_question_answers: await GroupJoinQuestionAnswer.latestAnswersFor(group.id, actor.id)
      }
    })
  },

  sendTrackCompletedEmail: async function () {
    const reader = this.reader()
    const actor = this.actor()
    const track = this.track()
    const locale = this.locale()
    const trackName = await track.displayName()

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'track_completed_email',
      cti: reader.id,
      ctcn: trackName
    }).toString()

    return Email.sendTrackCompletedEmail({
      email: reader.get('email'),
      locale,
      sender: { name: getLocaleStrings(locale).theTeamAtHylo },
      data: {
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        completer_name: actor.get('name'),
        completer_avatar_url: actor.get('avatar_url'),
        completer_profile_url: Frontend.Route.profile(actor) + clickthroughParams,
        track_name: trackName,
        track_url: Frontend.Route.track(track) + clickthroughParams
      }
    })
  },

  sendTrackEnrollmentEmail: async function () {
    const reader = this.reader()
    const actor = this.actor()
    const track = this.track()
    const locale = this.locale()
    const trackName = await track.displayName()

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'track_enrollment_email',
      cti: reader.id,
      ctcn: trackName
    }).toString()

    return Email.sendTrackEnrollmentEmail({
      email: reader.get('email'),
      locale,
      sender: { name: senderNameViaHylo(actor.get('name'), locale) },
      data: {
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        enrollee_name: actor.get('name'),
        enrollee_avatar_url: actor.get('avatar_url'),
        enrollee_profile_url: Frontend.Route.profile(actor) + clickthroughParams,
        track_name: trackName,
        track_url: Frontend.Route.track(track) + clickthroughParams
      }
    })
  },

  sendFundingRoundNewSubmissionPush: async function () {
    const fundingRound = this.fundingRound()
    const post = this.post()
    const actor = this.actor()
    const locale = this.locale()
    const group = await fundingRound.group().fetch({ withRelated: ['parentGroup'] })
    const fundingRoundTitle = group ? group.get('name') : ''
    const path = routeToPath(Frontend.Route.fundingRound(fundingRound, group))
    const alertText = PushNotification.textForFundingRoundNewSubmission(fundingRoundTitle, post, actor, locale)
    return this.pushToReader(alertText, path, group)
  },

  sendFundingRoundNewSubmissionEmail: async function () {
    const fundingRound = this.fundingRound()
    const post = this.post()
    const reader = this.reader()
    const locale = this.locale()
    const group = await fundingRound.group().fetch({ withRelated: ['parentGroup'] })

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'funding_round_new_submission_email',
      cti: reader.id,
      ctcn: group.get('name')
    }).toString()

    return Email.sendFundingRoundNewSubmissionEmail({
      email: reader.get('email'),
      locale,
      sender: { name: await senderNameForGroup(group, locale) },
      data: {
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        funding_round_title: group.get('name'),
        funding_round_url: Frontend.Route.fundingRound(fundingRound, group) + clickthroughParams,
        group_name: group.get('name'),
        group_avatar_url: group.get('avatar_url'),
        post: post.presentForEmail({ fundingRound, group, clickthroughParams, locale }),
        tracking_pixel_url: Analytics.pixelUrl('Post', { userId: reader.id })
      }
    })
  },

  sendFundingRoundPhaseTransitionPush: async function () {
    const fundingRound = this.fundingRound()
    const locale = this.locale()
    const group = await fundingRound.group().fetch({ withRelated: ['parentGroup'] })
    const path = routeToPath(Frontend.Route.fundingRound(fundingRound, group))
    const meta = this.relations.activity.get('meta')
    const phase = meta.phase
    const alertText = PushNotification.textForFundingRoundPhaseTransition(group.get('name'), phase, locale)
    return this.pushToReader(alertText, path, group)
  },

  sendFundingRoundPhaseTransitionEmail: async function () {
    const fundingRound = this.fundingRound()
    const reader = this.reader()
    const locale = this.locale()
    const group = await fundingRound.group().fetch({ withRelated: ['parentGroup'] })
    const meta = this.relations.activity.get('meta')
    const phase = meta.phase

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'funding_round_phase_transition_email',
      cti: reader.id,
      ctcn: group.get('name')
    }).toString()

    // Check if user has appropriate roles for the phase
    const canSubmit = await fundingRound.canUserSubmit(reader.id)
    const canVote = await fundingRound.canUserVote(reader.id)

    const data = {
      email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
      funding_round_title: group.get('name'),
      funding_round_url: Frontend.Route.fundingRound(fundingRound, group) + clickthroughParams,
      group_name: group.get('name'),
      group_avatar_url: group.get('avatar_url')
    }

    const L = getLocaleStrings(locale)
    switch (phase) {
      case 'submissions':
        data.action_url = Frontend.Route.fundingRound(fundingRound, group, canSubmit ? 'submissions' : null) + clickthroughParams
        data.button_text = canSubmit
          ? L.fundingRoundTransitionButtonText({ phase: 'submissions' })
          : L.fundingRoundTransitionButtonText({ phase: 'viewRound' })
        data.transition_text = L.fundingRoundTransitionText({ phase: 'submissions' })
        break
      case 'discussion':
        data.action_url = Frontend.Route.fundingRound(fundingRound, group, 'submissions') + clickthroughParams
        data.button_text = L.fundingRoundTransitionButtonText({ phase: 'discussion' })
        data.transition_text = L.fundingRoundTransitionText({ phase: 'discussion' })
        break
      case 'voting':
        data.action_url = Frontend.Route.fundingRound(fundingRound, group, canVote ? 'voting' : null) + clickthroughParams
        data.button_text = canVote
          ? L.fundingRoundTransitionButtonText({ phase: 'voting' })
          : L.fundingRoundTransitionButtonText({ phase: 'viewRound' })
        data.transition_text = L.fundingRoundTransitionText({ phase: 'voting' })
        break
      case 'completed':
        data.action_url = Frontend.Route.fundingRound(fundingRound, group, 'submissions') + clickthroughParams
        data.button_text = L.fundingRoundTransitionButtonText({ phase: 'completed' })
        data.transition_text = L.fundingRoundTransitionText({ phase: 'completed' })
        break
    }

    return Email.sendFundingRoundPhaseTransitionEmail({
      email: reader.get('email'),
      locale,
      sender: { name: await senderNameForGroup(group, locale) },
      data
    })
  },

  sendFundingRoundReminderPush: async function () {
    const fundingRound = this.fundingRound()
    const locale = this.locale()
    const group = await fundingRound.group().fetch({ withRelated: ['parentGroup'] })
    const path = routeToPath(Frontend.Route.fundingRound(fundingRound, group))
    const meta = this.relations.activity.get('meta')
    const reminderType = meta.reminderType
    const alertText = PushNotification.textForFundingRoundReminder(group.get('name'), reminderType, locale)
    return this.pushToReader(alertText, path, group)
  },

  sendFundingRoundReminderEmail: async function () {
    const fundingRound = this.fundingRound()
    const reader = this.reader()
    const locale = this.locale()
    const group = await fundingRound.group().fetch({ withRelated: ['parentGroup'] })
    const meta = this.relations.activity.get('meta')
    const reminderType = meta.reminderType

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'funding_round_reminder_email',
      cti: reader.id,
      ctcn: group.get('name')
    }).toString()

    const phase = reminderType.startsWith('submissions') ? 'submissions' : 'voting'
    const L = getLocaleStrings(locale)

    return Email.sendFundingRoundReminderEmail({
      email: reader.get('email'),
      locale,
      sender: { name: await senderNameForGroup(group, locale) },
      data: {
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, reader),
        funding_round_title: group.get('name'),
        funding_round_url: Frontend.Route.fundingRound(fundingRound, group) + clickthroughParams,
        group_name: group.get('name'),
        group_avatar_url: group.get('avatar_url'),
        action_url: Frontend.Route.fundingRound(fundingRound, group, 'submissions') + clickthroughParams,
        button_text: L.fundingRoundTransitionButtonText({ phase }),
        transition_text: L.textForFundingRoundReminder({ reminderType })
      }
    })
  },

  // A notification about a post or comment can be queued before the reader leaves the group it
  // was posted in. Don't send it if they've since left all of the post's groups (see
  // Activity.formerMemberIds); new ones are never created for them.
  isForGroupsReaderLeft: async function () {
    const activity = this.relations.activity
    if (!this.get('user_id') || !activity || !(activity.get('post_id') || activity.get('comment_id'))) return false
    const formerMemberIds = await Activity.formerMemberIds([this.get('user_id')], Activity.groupIds(activity))
    return formerMemberIds.size > 0
  },

  shouldBeBlocked: async function () {
    if (!this.get('user_id')) return Promise.resolve(false)

    const blockedUserIds = (await BlockedUser.blockedFor(this.get('user_id'))).rows.map(r => r.user_id)
    if (blockedUserIds.length === 0) return Promise.resolve(false)

    const postCreatorId = get('relations.activity.relations.post.relations.user.id', this)
    const commentCreatorId = get('relations.activity.relations.comment.relations.user.id', this)
    const actorId = get('relations.activity.relations.actor.id', this)

    if (includes(postCreatorId, blockedUserIds) ||
        includes(commentCreatorId, blockedUserIds) ||
        includes(actorId, blockedUserIds)) {
      return Promise.resolve(true)
    }
    return Promise.resolve(false)
  },

  updateUserSocketRoom: async function (userId) {
    const { activity } = this.relations
    const { actor, comment, group, otherGroup, post, track, fundingRound } = activity.relations
    const action = Notification.priorityReason(activity.get('meta').reasons)
    // The web app needs a space's parent to build links to it
    const parentGroup = group?.get('type') === 'space' ? (await ensureGroupParent(group)).relations.parentGroup : null

    const payload = {
      id: '' + this.id,
      activity: Object.assign({},
        refineOne(activity, ['created_at', 'id', 'meta', 'unread']),
        {
          action,
          // The web app shows a toast for replies to the reader, not for every new comment
          replyToYou: action === 'newComment' && isReplyToReader(activity),
          actor: refineOne(actor, ['avatar_url', 'id', 'name']),
          comment: refineOne(comment, ['id', 'text']),
          group: group
            ? {
                ...refineOne(group, ['id', 'name', 'slug', 'home_route', 'type', 'parent_id']),
                parentGroup: refineOne(parentGroup, ['id', 'name', 'slug'])
              }
            : null,
          otherGroup: refineOne(otherGroup, ['id', 'name', 'slug']),
          post: {
            ...refineOne(
              post,
              ['id', 'name', 'description', 'type'],
              { description: 'details', name: 'title' }
            ),
            topics: post?.relations?.tags?.map(t => refineOne(t, ['id', 'name'])) || []
          },
          track: track
            ? { id: String(track.id), space: { name: await track.displayName() } }
            : null,
          fundingRound: fundingRound
            ? { id: String(fundingRound.id), group: { name: await fundingRound.displayName() } }
            : null
        }
      )
    }
    RedisPubSub.publish(`updates:${userId}`, { notification: this })
    broadcast(userRoom(userId), 'newNotification', payload)
  }
}, {
  MEDIUM,
  TYPE,
  EMAIL_SKIPPED,

  find: function (id, options) {
    if (!id) return Promise.resolve(null)
    return Notification.where({ id }).fetch(options)
  },

  /**
   * Atomically claims up to UNSENT_NOTIFICATION_BATCH_SIZE unsent rows per worker (PostgreSQL
   * FOR UPDATE SKIP LOCKED) so concurrent sendUnsent jobs do not duplicate sends.
   * Pushes are only claimed within PUSH_WINDOW_MINUTES of creation, even with includeOld.
   */
  claimUnsentIds: function ({ includeOld = false } = {}) {
    const knex = bookshelf.knex
    const createdClause = includeOld
      ? 'true'
      : "created_at > now() - interval '6 hour'"
    const sql = `
      WITH cte AS (
        SELECT id FROM notifications
        WHERE sent_at IS NULL
        AND CASE WHEN medium = ${MEDIUM.Push}
          THEN created_at > now() - interval '${PUSH_WINDOW_MINUTES} minutes'
            AND (failed_at IS NULL OR failed_at < now() - interval '${PUSH_RETRY_MINUTES} minutes')
          ELSE (${createdClause})
            AND (failed_at IS NULL OR failed_at < now() - interval '1 hour')
        END
        AND (
          processing_started_at IS NULL
          OR processing_started_at < now() - interval '${STALE_NOTIFICATION_CLAIM_MINUTES} minutes'
        )
        ORDER BY id
        FOR UPDATE SKIP LOCKED
        LIMIT ${UNSENT_NOTIFICATION_BATCH_SIZE}
      )
      UPDATE notifications AS n
      SET processing_started_at = now(),
          updated_at = now()
      FROM cte
      WHERE n.id = cte.id
      RETURNING n.id
    `
    return knex.raw(sql).then(result => result.rows.map(r => Number(r.id)))
  },

  // Process a bounded batch of unsent notifications and return.
  // If there may be more to process, re-enqueue another job so we don't
  // hold a Kue worker slot indefinitely.
  sendUnsent: function () {
    // FIXME empty out this withRelated list and just load things on demand when
    // creating push notifications / emails
    const withRelated = [
      'activity',
      'activity.post',
      'activity.post.tags',
      'activity.post.groups',
      'activity.post.user',
      'activity.post.media',
      'activity.comment',
      'activity.comment.media',
      'activity.comment.user',
      'activity.comment.post',
      'activity.comment.post.user',
      'activity.comment.post.relatedUsers',
      'activity.comment.post.groups',
      'activity.parentComment',
      'activity.group',
      'activity.otherGroup',
      'activity.reader',
      'activity.actor',
      'activity.track',
      'activity.fundingRound'
    ]
    return Notification.claimUnsentIds()
      .then(ids => {
        if (!ids.length) return null
        return Notification.query(q => q.whereIn('id', ids)).fetchAll({ withRelated })
      })
      .then(async ns => {
        if (!ns || ns.length === 0) return
        let retryPushes = false
        await Promise.each(ns.models, n =>
          n.send().catch(err => {
            console.error('Error sending notification', err, n.attributes)
            sentry.error(err, null, { notification: n.attributes })
            if (n.canRetryPush()) retryPushes = true
            return n.save({ failed_at: new Date(), processing_started_at: null }, { patch: true })
          })
        )
        // One job retries every push that failed in this batch, sooner than the 10-minute cron would
        if (retryPushes) {
          await Queue.classMethod('Notification', 'sendUnsent', {}, PUSH_RETRY_JOB_DELAY_MS)
            .catch(err => sentry.error(err))
        }
        // If we hit the batch limit, there may be more to process.
        if (ns.length >= UNSENT_NOTIFICATION_BATCH_SIZE) {
          // Re-enqueue another pass shortly.
          Queue.classMethod('Notification', 'sendUnsent', {}, 1000)
        }
      })
  },

  priorityReason: function (reasons) {
    const match = label => reasons.some(r => r.match(new RegExp('^' + label)))
    return PRIORITY_REASONS.find(match) || ''
  },

  removeOldNotifications: function () {
    return Notification.query()
      .whereRaw("created_at < now() - interval '1 month'")
      .del()
  }
})
