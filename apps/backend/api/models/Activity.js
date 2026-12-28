import { values, omit, filter, find, includes, isEmpty, get } from 'lodash'
import { EMAIL_REASONS } from './notification/emailReasons'
import { isMentionActivity, outsideSpaceForMention } from './group/outsideMentions'

const isNewPost = activity => {
  const reasons = activity.get('meta').reasons
  return filter(reasons, reason => reason.match(/^newPost/)).length > 0
}

const isMention = activity => {
  const reasons = activity.get('meta').reasons
  return filter(reasons, reason => reason.match(/^mention/)).length > 0
}

const isAnnouncement = activity => {
  const reasons = activity.get('meta').reasons
  return filter(reasons, reason => reason.match(/^announcement/)).length > 0
}

const isChat = activity => {
  const reasons = activity.get('meta').reasons
  const t = filter(reasons, reason => reason.match(/^chat/)).length > 0
  return t
}

// TODO: Remove this unused helper after confirming tag activity handling no longer needs it.
/* eslint-disable-next-line no-unused-vars */
const isTopic = activity => {
  const reasons = activity.get('meta').reasons
  const t = filter(reasons, reason => reason.match(/^tag/)).length > 0
  return t
}

const mergeByReader = activities => {
  const fields = ['actor_id', 'group_id', 'other_group_id']
  const merged = activities.reduce((acc, activity) => {
    const current = acc[activity.reader_id]
    if (acc[activity.reader_id]) {
      fields.forEach(f => {
        if (activity[f]) current[f] = activity[f]
      })
      current.reasons.push(activity.reason)
    } else {
      acc[activity.reader_id] = Object.assign(
        { reasons: [activity.reason] }, omit(activity, 'reason'))
    }
    return acc
  }, {})
  return values(merged)
}

const removeForRelation = (model) => (id, trx) => {
  const trxOpt = { transacting: trx, require: false }
  return Activity.where(`${model}_id`, id).query()
    .pluck('id').transacting(trx)
    .then(ids => {
      // TODO: New Activity count needs to be decremented
      // if inApp medium is used-- see User#decNewNotificationCount
      return Notification.where('activity_id', 'in', ids).destroy(trxOpt)
        .then(() => Activity.where('id', 'in', ids).destroy(trxOpt))
    })
}

module.exports = bookshelf.Model.extend({
  tableName: 'activities',
  requireFetch: false,
  hasTimestamps: true,

  actor: function () {
    return this.belongsTo(User, 'actor_id')
  },

  reader: function () {
    return this.belongsTo(User, 'reader_id')
  },

  comment: function () {
    return this.belongsTo(Comment)
  },

  contribution: function () {
    return this.belongsTo(Contribution, 'contribution_id')
  },

  projectContribution: function () {
    return this.belongsTo(ProjectContribution, 'project_contribution_id')
  },

  post: function () {
    return this.belongsTo(Post)
  },

  parentComment: function () {
    return this.belongsTo(Comment, 'parent_comment_id')
  },

  group: function () {
    return this.belongsTo(Group)
  },

  otherGroup: function () {
    return this.belongsTo(Group, 'other_group_id')
  },

  track: function () {
    return this.belongsTo(Track, 'track_id')
  },

  fundingRound: function () {
    return this.belongsTo(FundingRound, 'funding_round_id')
  },

  notifications: function () {
    return this.hasMany(Notification)
  },

  createNotifications: async function (trx) {
    const relations = ['reader']
    if (this.get('post_id')) {
      relations.splice(0, 0, 'post', 'post.groups')
    }
    if (this.get('contribution_id')) {
      relations.splice(0, 0, 'contribution', 'contribution.post', 'contribution.user')
    }
    if (this.get('comment_id')) {
      relations.splice(0, 0, 'comment', 'comment.post', 'comment.post.groups')
    }
    if (this.get('group_id')) {
      relations.push('group')
    }
    if (this.get('other_group_id')) {
      relations.push('otherGroup')
    }
    if (this.get('track_id')) {
      relations.push('track')
    }
    if (this.get('funding_round_id')) {
      relations.push('fundingRound')
    }
    await this.load(relations, { transacting: trx })
    const notificationData = await Activity.generateNotificationMedia(this)

    return Promise.map(notificationData, medium =>
      new Notification({
        activity_id: this.id,
        created_at: new Date(),
        medium,
        user_id: this.get('reader_id')
      }).save({}, { transacting: trx }))
  },

  contributionAmount: async function () {
    await this.load('projectContribution')
    if (!this.relations.projectContribution) return null
    return this.relations.projectContribution.get('amount')
  }

}, {
  Reason: {
    Mention: 'mention', // you are mentioned in a post or comment
    Chat: 'chat', // someone makes a new chat in a chat room you subscribe to
    Comment: 'comment', // someone makes a comment on a post you follow
    Contribution: 'contribution', // someone add you as a contributor to a #request
    FollowAdd: 'followAdd', // you are added as a follower
    Follow: 'follow', // someone follows your post
    Unfollow: 'unfollow', // someone leaves your post
    Announcement: 'announcement',
    ApprovedJoinRequest: 'approvedJoinRequest',
    JoinRequest: 'joinRequest',
    GroupInvitation: 'groupInvitation',
    MemberJoinedGroup: 'memberJoinedGroup',
    GroupAssistantAgreement: 'groupAssistantAgreement', // the group's agreements now ask about sharing with its AI assistant
    InvitationAccepted: 'invitationAccepted', // someone joined with the email invitation you sent
    GroupChildGroupInvite: 'groupChildGroupInvite',
    GroupChildGroupInviteAccepted: 'groupChildGroupInviteAccepted',
    GroupParentGroupJoinRequest: 'groupParentGroupJoinRequest',
    GroupParentGroupJoinRequestAccepted: 'groupParentGroupJoinRequestAccepted',
    GroupPeerGroupInvite: 'groupPeerGroupInvite',
    GroupPeerGroupInviteAccepted: 'groupPeerGroupInviteAccepted',
    TrackCompleted: 'trackCompleted',
    TrackEnrollment: 'trackEnrollment',
    PostFulfilled: 'postFulfilled',
    PostUnfulfilled: 'postUnfulfilled',
    TaskAssigned: 'taskAssigned', // someone else put you on a task
    TaskStatusChanged: 'taskStatusChanged', // a task you are on or created moved to another column
    TaskDueSoon: 'taskDueSoon', // a task you are on is due tomorrow or today
    FundingRoundNewSubmission: 'fundingRoundNewSubmission', // New submission to a funding round
    FundingRoundPhaseTransition: 'fundingRoundPhaseTransition', // Phase transition in a funding round
    FundingRoundReminder: 'fundingRoundReminder', // Reminder for funding round deadline
    UsageAlmostOut: 'usageAlmostOut' // A group is almost out of something Hylo Pro meters (to its stewards)
  },

  find: function (id, options) {
    return this.where({ id }).fetch(options)
  },

  filterInactiveContent: q => {
    q.whereRaw('(comments.active = true or comments.id is null)')
      .leftJoin('comments', function () {
        this.on('comments.id', '=', 'activities.comment_id')
      })

    q.whereRaw('(posts.active = true or posts.id is null)')
      .leftJoin('posts', function () {
        this.on('posts.id', '=', 'activities.post_id')
      })
  },

  joinWithGroup: (groupId, q) => {
    q.where('groups_posts.group_id', groupId)
      .join('groups_posts', function () {
        this.on('comments.post_id', 'groups_posts.post_id')
          .orOn('posts.id', 'groups_posts.post_id')
      })
  },

  forComment: function (comment, userId, action) {
    if (!action) {
      action = includes(comment.mentions(), userId.toString())
        ? this.Reason.Mention
        : this.Reason.Comment
    }

    return new Activity({
      reader_id: userId,
      actor_id: comment.get('user_id'),
      comment_id: comment.id,
      post_id: comment.get('post_id'),
      meta: { reasons: [action] },
      created_at: comment.get('created_at')
    })
  },

  forPostMention: function (post, userId) {
    return new Activity({
      reader_id: userId,
      actor_id: post.get('user_id'),
      post_id: post.id,
      meta: { reasons: [this.Reason.Mention] },
      created_at: post.get('created_at')
    })
  },

  forFollowAdd: function (follow, userId) {
    return new Activity({
      reader_id: userId,
      actor_id: follow.get('added_by_id'),
      post_id: follow.get('post_id'),
      meta: { reasons: [this.Reason.FollowAdd] },
      created_at: follow.get('added_at')
    })
  },

  forFollow: function (follow, userId) {
    return new Activity({
      reader_id: userId,
      actor_id: follow.get('user_id'),
      post_id: follow.get('post_id'),
      meta: { reasons: [this.Reason.Follow] },
      created_at: follow.get('added_at')
    })
  },

  forUnfollow: function (post, unfollowerId) {
    return new Activity({
      reader_id: post.get('user_id'),
      actor_id: unfollowerId,
      post_id: post.id,
      meta: { reasons: [this.Reason.Unfollow] },
      created_at: new Date()
    })
  },

  unreadCountForUser: function (user) {
    return Activity.query().where({ reader_id: user.id, unread: true }).count()
      .then(rows => rows[0].count)
  },

  saveForReasonsOpts: function ({ activities }) {
    return Activity.saveForReasons(activities)
  },

  saveForReasons: function (activities, trx) {
    return Promise.map(mergeByReader(activities), activity => {
      const attrs = Object.assign(
        {},
        omit(activity, 'reasons'),
        { meta: { reasons: activity.reasons, ...activity.meta } }
      )

      return Activity.createWithNotifications(attrs, trx)
    })
      .tap(() => Queue.classMethod('Notification', 'sendUnsent'))
  },

  /**
   * Of the given users, returns the ids (as strings) of those who used to be members of these
   * groups but have left them all: an inactive membership in at least one and an active
   * membership in none. Former members can't be mentioned or invited to events in those groups,
   * and aren't notified about their posts or comments. People who were never members aren't
   * included (e.g. someone following a public post).
   */
  formerMemberIds: async function (userIds, groupIds, trx) {
    if (isEmpty(userIds) || isEmpty(groupIds)) return new Set()
    const query = bookshelf.knex('group_memberships')
      .whereIn('user_id', userIds)
      .whereIn('group_id', groupIds)
      .select('user_id', 'active')
    if (trx) query.transacting(trx)
    const memberships = await query
    const activeMemberIds = new Set(memberships.filter(m => m.active).map(m => String(m.user_id)))
    return new Set(memberships
      .filter(m => !m.active && !activeMemberIds.has(String(m.user_id)))
      .map(m => String(m.user_id)))
  },

  groupIds: function (activity) {
    if (activity.get('post_id')) {
      return get(activity, 'relations.post.relations.groups', []).map(g => g.id)
    } else if (activity.get('comment_id')) {
      return get(activity, 'relations.comment.relations.post.relations.groups', []).map(g => g.id)
    } else if (activity.get('group_id')) {
      // For group to group join requests/invites other group is the one related to the reader of the notification
      return activity.get('other_group_id') ? [activity.relations.group.id, activity.relations.otherGroup.id] : [activity.relations.group.id]
    }
    return []
  },

  generateNotificationMedia: async function (activity) {
    const reasons = activity.get('meta').reasons || []
    const reason = reasons[0]
    const skipPostLoad = [
      this.Reason.ApprovedJoinRequest,
      this.Reason.JoinRequest,
      this.Reason.GroupInvitation,
      this.Reason.UsageAlmostOut
    ].includes(reason)
    if (!skipPostLoad) await activity.load('post.groups')

    // Shown in Hylo only for now: there is no push text or email for it yet
    if (reason === this.Reason.UsageAlmostOut) return [Notification.MEDIUM.InApp]

    // Invitees are not members yet, so skip membership-based email.
    // Invitation.send already emails them; in-app (and push) are for existing Hylo users.
    if (reason === this.Reason.GroupInvitation) {
      return [Notification.MEDIUM.InApp, Notification.MEDIUM.Push]
    }

    // TODO: rename 'notifications' to 'media'
    const notifications = []
    const groups = Activity.groupIds(activity)

    const user = activity.relations.reader

    const memberships = await user.memberships().fetch({ withRelated: 'group' })

    let relevantMemberships = filter(memberships.models, mem =>
      includes(groups, mem.related('group').id))
    // People who left every group this post is in get no notifications about it or its comments.
    // Post.createActivities already drops mentions and event invites for them, but this is the
    // one place every post and comment notification passes through: new comments on posts they
    // still follow, mentions added when a post is edited, event invites sent later, vote resets.
    if (relevantMemberships.length === 0 && (await Activity.formerMemberIds([user.id], groups)).size > 0) {
      return []
    }
    // Mentioned in an Open space they aren't in: their parent-group settings apply
    if (relevantMemberships.length === 0 && isMentionActivity(activity)) {
      const space = await outsideSpaceForMention(activity, activity.relations.post)
      if (space) {
        relevantMemberships = filter(memberships.models, mem =>
          String(mem.related('group').id) === String(space.get('parent_id')))
      }
    }

    // Spaces have no channel settings of their own in the UI; they follow the parent group's
    const channelSetting = (mem, key) => {
      const group = mem.related('group')
      const parentId = group.get('type') === 'space' && group.get('parent_id')
      const parentMembership = parentId &&
        find(memberships.models, m => String(m.related('group').id) === String(parentId))
      return (parentMembership || mem).getSetting(key)
    }

    const membershipsPermitting = key =>
      filter(relevantMemberships, mem => channelSetting(mem, key))

    let emailable = membershipsPermitting('sendEmail')
    const pushable = membershipsPermitting('sendPushNotifications')

    // Send notifications if not just about a new post, or notifications for all new posts are on, or notifications for important posts are on and its an announcement or mention
    let sendNotification = true
    if (isChat(activity)) {
      emailable = false // XXX: we don't send emails for chats, they go out in an hourly digest
    }

    if (isChat(activity) || isNewPost(activity)) {
      // Chat rooms are GroupViews now; use the same membership postNotifications setting as posts
      const newPostsSetting = relevantMemberships.reduce((acc, mem) => {
        const setting = mem.getSetting('postNotifications')
        if (setting === 'all') return 'all'
        if (setting === 'important' && acc !== 'all') return 'important'
        return acc
      }, 'none')

      sendNotification = newPostsSetting === 'all' || (newPostsSetting === 'important' && (isAnnouncement(activity) || isMention(activity)))
    }

    const hasEmail = EMAIL_REASONS.has(Notification.priorityReason(reasons))

    if (!isEmpty(emailable) && sendNotification && hasEmail) {
      // TODO: make sure email shows its from the first group that has sendEmail set to true, or maybe show all groups on it?
      notifications.push(Notification.MEDIUM.Email)
    }

    if (!isEmpty(pushable) && sendNotification) {
      notifications.push(Notification.MEDIUM.Push)
    }

    if (sendNotification) {
      notifications.push(Notification.MEDIUM.InApp)
    }

    return notifications
  },

  createWithNotifications: function (attributes, trx) {
    return new Activity(Object.assign({ created_at: new Date() }, attributes))
      .save({}, { transacting: trx })
      .tap(activity => activity.createNotifications(trx))
  },

  removeForComment: removeForRelation('comment'),

  removeForPost: removeForRelation('post'),

  removeForContribution: removeForRelation('contribution')

})
