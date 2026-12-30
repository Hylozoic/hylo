/* eslint-disable camelcase */
import { escape } from 'lodash'
import { pick, uniq } from 'lodash/fp'
import { TextHelpers } from '@hylo/shared'
import { getLocaleStrings } from '../../lib/i18n/locales'

// Where a report goes: the group's moderation queue, or Hylo staff
const QUEUE_GROUP = 'group'
const QUEUE_STAFF = 'staff'

// Sending the same report again within this time (a retry after a lost response) is not a new report
const REPEATED_REPORT_MINUTES = 10

// 'Name https://hylo.com/members/1', for a direct message
function nameAndProfile (user) {
  return [escape(user.get('name')), Frontend.Route.profile(user)].filter(Boolean).join(' ')
}

function commentSummary (comment) {
  return TextHelpers.presentHTMLToText(comment.text(), { truncate: 80 })
}

module.exports = bookshelf.Model.extend({
  tableName: 'moderation_actions',
  requireFetch: false,
  hasTimestamps: true,

  agreements: function () {
    return this.belongsToMany(Agreement, 'moderation_actions_agreements', 'moderation_action_id', 'agreement_id')
  },

  group: function () {
    return this.belongsTo(Group, 'group_id')
  },

  groupId: function () {
    return this.get('group_id')
  },

  anonymous: function () {
    return this.get('anonymous')
  },

  platformAgreements: function () {
    return this.belongsToMany(PlatformAgreement, 'moderation_actions_platform_agreements', 'moderation_action_id', 'platform_agreement_id')
  },

  post: function () {
    return this.belongsTo(Post, 'post_id')
  },

  // The comment, for a report about one comment (post_id is then the comment's post)
  comment: function () {
    return this.belongsTo(Comment, 'comment_id')
  },

  // The person a staff report is about
  reportedUser: function () {
    return this.belongsTo(User, 'reported_user_id')
  },

  // Everyone who has been in the reported conversation, including anyone who left it
  threadParticipants: function () {
    const threadId = this.get('message_thread_id')
    if (!threadId) return Promise.resolve([])
    return User.query(q => {
      q.join('posts_users', 'posts_users.user_id', 'users.id')
      q.where('posts_users.post_id', threadId)
      q.orderBy('users.id')
    }).fetchAll()
  },

  resolvedBy: function () {
    return this.belongsTo(User, 'resolved_by_id')
  },

  isCommentReport: function () {
    return !!this.get('comment_id')
  },

  reporter: function () {
    return this.belongsTo(User, 'reporter_id')
  },

  async getMessageText ({ group, groupId, anonymous }) {
    const post = await this.post().fetch({ withRelated: ['tags'] })
    const comment = this.isCommentReport() ? await this.comment().fetch({ withRelated: ['post'] }) : null
    const link = comment
      ? await Frontend.Route.comment({ comment, group, post })
      : await Frontend.Route.post(post, group)
    const noun = comment ? 'comment' : 'post'
    if (groupId === group.id) {
      const agreements = this.relations.agreements.models.concat(this.relations.platformAgreements.models)

      return `${this.relations.reporter.get('name')} flagged a ${noun} in ${group.get('name')}\n` +
        `Message: ${this.get('text')}\n` +
        `Broken agreements: ${agreements.map(agreement => agreement.get('title') || agreement.get('text')).join(', ')}\n` +
        `${link}\n\n`
    } else {
      const agreements = this.relations.platformAgreements.models

      return `${anonymous ? 'Anonymous reporter' : this.relations.reporter.get('name')} flagged a ${noun} in another group: ${group.get('name')}\n` +
        `Message: ${this.get('text')}\n` +
        `Broken agreements: ${agreements.map(agreement => agreement.get('text')).join(', ')}\n` +
        `${link}\n\n`
    }
  }
}, {
  QUEUE_GROUP,
  QUEUE_STAFF,

  // Reasons a person can pick when reporting to Hylo staff
  STAFF_CATEGORIES: ['inappropriate', 'spam', 'offensive', 'abusive', 'illegal', 'safety', 'other'],

  create: async function (data, opts) {
    const { agreements, anonymous, commentId, platformAgreements, postId, groupId, reporterId, text } = data

    const modAction = await ModerationAction.forge({
      anonymous,
      post_id: postId,
      comment_id: commentId || null,
      reporter_id: reporterId,
      text,
      status: 'active',
      group_id: groupId,
      queue: QUEUE_GROUP
    })
      .save(null, pick(opts, 'transacting'))
    await modAction.platformAgreements().attach(platformAgreements)
    await modAction.agreements().attach(agreements)
    // A comment report goes to the queue without flagging the whole post
    if (!commentId) await Post.addToFlaggedGroups({ postId, groupId })
    return modAction
  },

  /**
   * A report to Hylo staff about a person or a direct message conversation.
   * It never reaches a group's moderation queue.
   */
  createStaffReport: async function ({ reporterId, reportedUserId, messageThreadId, category, text }) {
    return ModerationAction.forge({
      reporter_id: reporterId,
      reported_user_id: reportedUserId || null,
      message_thread_id: messageThreadId || null,
      category,
      text,
      status: 'active',
      anonymous: 'false',
      queue: QUEUE_STAFF
    }).save()
  },

  /** Saves a staff report, or returns the one this person sent with the same content moments ago. */
  findOrCreateStaffReport: async function (data) {
    const { reporterId, reportedUserId, messageThreadId, category, text } = data
    const existing = await ModerationAction.where({
      reporter_id: reporterId,
      reported_user_id: reportedUserId || null,
      message_thread_id: messageThreadId || null,
      category,
      text: text || null,
      status: 'active',
      queue: QUEUE_STAFF
    })
      .query(q => q.where('created_at', '>', new Date(Date.now() - REPEATED_REPORT_MINUTES * 60000)))
      .fetch()
    return existing || ModerationAction.createStaffReport(data)
  },

  resolveStaffReport: async function ({ id, userId }) {
    const report = await ModerationAction.where({ id, queue: QUEUE_STAFF }).fetch()
    if (!report) throw new Error('Report not found')
    return report.save({ status: 'resolved', resolved_by_id: userId, resolved_at: new Date() }, { patch: true })
  },

  clearAction: async function ({ postId, groupId, moderationActionId }) {
    let action
    try {
      action = await ModerationAction.where({ id: moderationActionId, queue: QUEUE_GROUP }).fetch()
      await action.save({ status: 'cleared' }, { patch: true })
    } catch (error) {
      throw new Error('Moderation action not found')
    }
    if (!action.isCommentReport()) await Post.removeFromFlaggedGroups({ postId, groupId })
    return action
  },

  async sendEmailsForModerationAction ({ reporterId, postId, commentId, groupId, type = 'created' }) {
    // type is 'created' or 'cleared'
    // email reportee and reporter
    const group = await Group.find(groupId)
    const reporter = await User.find(reporterId)
    const post = await Post.find(postId, { withRelated: ['user', 'tags'] })
    const comment = commentId ? await Comment.find(commentId, { withRelated: ['user', 'post'] }) : null
    const reportee = comment ? comment.relations.user : post.relations.user
    const link = comment
      ? await Frontend.Route.comment({ comment, group, post })
      : await Frontend.Route.post(post, group)
    const reporterLocale = reporter.getLocale()
    const reporteeLocale = reportee.getLocale()

    const reporterL = getLocaleStrings(reporterLocale)
    const reporteeL = getLocaleStrings(reporteeLocale)
    const summary = comment ? commentSummary(comment) : null
    let reporterSubject, reporterMessageContent, reporteeSubject, reporteeMessageContent

    if (comment) {
      reporterSubject = type === 'created'
        ? reporterL.moderationYouFlaggedAComment()
        : reporterL.moderationClearedYourFlag()
      reporterMessageContent = type === 'created'
        ? reporterL.moderationYouFlaggedCommentEmailContent({ summary, group })
        : reporterL.moderationReporterClearedCommentEmailContent({ summary, group })
      reporteeSubject = type === 'created'
        ? reporteeL.moderationYourCommentWasFlagged()
        : reporteeL.moderationClearedFlagFromYourComment()
      reporteeMessageContent = type === 'created'
        ? reporteeL.moderationFlaggedCommentEmailContent({ summary, group })
        : reporteeL.moderationClearedCommentEmailContent({ summary, group })
    } else {
      reporterSubject = type === 'created'
        ? reporterL.moderationYouFlaggedAPost()
        : reporterL.moderationClearedYourFlag()
      reporterMessageContent = type === 'created'
        ? `${reporterL.moderationYouFlaggedPostEmailContent({ post, group })}`
        : `${reporterL.moderationReporterClearedPostEmailContent({ post, group })}`
      reporteeSubject = type === 'created'
        ? reporteeL.moderationYourPostWasFlagged()
        : reporteeL.moderationClearedFlagFromYourPost()
      reporteeMessageContent = type === 'created'
        ? `${reporteeL.moderationFlaggedPostEmailContent({ post, group })}`
        : `${reporteeL.moderationClearedPostEmailContent({ post, group })}`
    }

    const emailsEnabled = process.env.EMAIL_NOTIFICATIONS_ENABLED === 'true'

    if (emailsEnabled || (await User.isTester(reporter.id))) {
      Queue.classMethod('Email', 'sendModerationAction', {
        email: reporter.get('email'),
        templateData: {
          subject: reporterSubject,
          body: reporterMessageContent +
          `${link}\n\n`,
          post_url: link
        },
        locale: reporterLocale
      })
    }

    if (emailsEnabled || (await User.isTester(reportee.id))) {
      Queue.classMethod('Email', 'sendModerationAction', {
        email: reportee.get('email'),
        templateData: {
          subject: reporteeSubject,
          body: reporteeMessageContent +
          `${link}\n\n`
        },
        locale: reporteeLocale
      })
    }
  },

  async sendToModerators ({ moderationActionId, postId, groupId, anonymous }) {
    const moderationAction = await ModerationAction.where({ id: moderationActionId }).fetch({ withRelated: ['agreements', 'platformAgreements', 'reporter'] })
    const post = await Post.find(postId)
    const groups = await post.groups().fetch()

    const send = async (group, userIds, anonymous) => {
      const text = await moderationAction.getMessageText({ group, groupId, anonymous })
      return MessagingService.sendMessageFromAxolotl(userIds, text)
    }
    for (const group of groups) {
      const moderators = await group.moderators().fetch()
      await send(group, moderators.map(moderator => moderator.id), anonymous)
    }
    // Staff who wrote what was reported must not learn from the message who reported them
    const comment = moderationAction.isCommentReport() ? await moderationAction.comment().fetch() : null
    const authorId = (comment || post).get('user_id')
    const adminIds = Admin.staffUserIds().filter(id => String(id) !== String(authorId))
    const shouldSendToAdmins = post.isPublic() && adminIds.length > 0 &&
      moderationAction.relations.platformAgreements.length > 0

    if (shouldSendToAdmins) {
      // A comment in a space can be reported to the parent group, which the post itself is not in
      const group = groups.find(g => String(g.id) === String(groupId)) || await Group.find(groupId)
      await send(group, adminIds, false)
    }
  },

  /**
   * Tells Hylo staff (HYLO_ADMINS) about a staff report in one Axolotl direct message.
   * It says who was involved and what the reporter wrote, never what was said in the conversation.
   * Safe to run again: each alert starts with its report's id, and a report that has one gets no other.
   */
  async alertStaff ({ moderationActionId }) {
    const staffIds = Admin.staffUserIds()
    if (staffIds.length === 0) {
      sails.log.warn(`ModerationAction.alertStaff: HYLO_ADMINS is not set, no message sent for report ${moderationActionId}`)
      return false
    }
    const report = await ModerationAction.where({ id: moderationActionId, queue: QUEUE_STAFF })
      .fetch({ withRelated: ['reporter', 'reportedUser'] })
    if (!report) {
      sails.log.warn(`ModerationAction.alertStaff: report ${moderationActionId} not found`)
      return false
    }
    const { reporter, reportedUser } = report.relations
    const participants = await report.threadParticipants()

    // Staff who are the subject of a report must not learn from it who reported them
    const involvedIds = [report.get('reported_user_id'), ...participants.map(p => p.id)]
      .filter(id => id && String(id) !== String(reporter.id))
      .map(String)
    const recipients = await User.query(q => {
      q.whereIn('id', staffIds)
      if (involvedIds.length > 0) q.whereNotIn('id', involvedIds)
      q.orderBy('id')
    }).fetchAll()
    if (recipients.length === 0) {
      sails.log.warn(`ModerationAction.alertStaff: nobody in HYLO_ADMINS can be told about report ${moderationActionId}`)
      return false
    }

    // Everyone reads the same message, so it is only translated when they share a language
    const staffLocales = uniq(recipients.map(user => user.getLocale()))
    const L = getLocaleStrings(staffLocales.length === 1 ? staffLocales[0] : 'en')
    const prefix = `[${report.id}] `
    const text = prefix + [
      L.staffReportTitle(),
      `${L.staffReportReporter()} ${nameAndProfile(reporter)}`,
      reportedUser?.id && `${L.staffReportReportedPerson()} ${nameAndProfile(reportedUser)}`,
      `${L.staffReportReason()} ${L.staffReportCategories[report.get('category')]}`,
      report.get('text') && `${L.staffReportExplanation()} ${escape(report.get('text'))}`,
      report.get('message_thread_id') && `${L.staffReportParticipants()}\n${participants.map(nameAndProfile).join('\n')}`
    ].filter(Boolean).join('\n')

    return bookshelf.transaction(async transacting => {
      await bookshelf.knex.raw('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [`staff-report-alert:${report.id}`])
        .transacting(transacting)
      const alreadySent = await Comment.query(q => {
        q.where('user_id', User.AXOLOTL_ID)
        q.where('created_at', '>=', report.get('created_at'))
        q.whereRaw('starts_with(text, ?)', [prefix])
      }).fetch()
      if (alreadySent) return false
      return MessagingService.sendMessageFromAxolotl(recipients.map(user => user.id), text)
    })
  }
})
