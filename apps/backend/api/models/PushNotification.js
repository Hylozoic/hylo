import decode from 'ent/decode'
import { TextHelpers } from '@hylo/shared'
import { getLocaleStrings } from '../../lib/i18n/locales'
import { firstLine } from './notification/pushGrouping'

// The first line of a post's title, or of its text when it has none
const postFirstLine = post =>
  firstLine(decode(post.get('name') || TextHelpers.presentHTMLToText(post.details(), {
    providedConvertHtmlToTextOptions: { wordwrap: false }
  })))

module.exports = bookshelf.Model.extend({
  tableName: 'push_notifications',
  requireFetch: false,

  user: function () {
    return this.belongsTo(User)
  },

  // delivery: { heading, groupKey, collapseKey, idempotencyKey } (see notification/pushGrouping).
  // Passed on to OneSignal, not stored.
  send: async function (options, delivery = {}) {
    const alert = this.get('alert')
    const path = this.get('path')
    const badgeNo = this.get('badge_no')
    const user = await User.find(this.get('user_id'))

    if (!user) {
      // If no user, mark as disabled and return
      await this.save({ sent_at: new Date().toISOString(), disabled: true }, options)
      return this
    }

    const readerId = user.id
    let disabled = false

    if (process.env.PUSH_NOTIFICATIONS_ENABLED !== 'true') {
      const isTester = await User.isTester(user.id)
      disabled = process.env.PUSH_NOTIFICATIONS_TESTING_ENABLED !== 'true' || !isTester
    }

    if (!disabled) {
      const result = await OneSignal.notify({
        readerId, alert, path, badgeNo, ...delivery
      })
      if (result === false) return false
    }
    await this.save({ sent_at: new Date().toISOString(), disabled }, options)
    return this
  },

  getPlatform: function () {
    const platform = this.get('platform')
    if (platform) {
      return platform
    } else {
      return 'ios_macos'
    }
  }

}, {
  textForContribution: function (contribution, locale) {
    const post = contribution.relations.post

    return getLocaleStrings(locale).textForContribution(post)
  },

  textForComment: function (comment, version, locale = 'en') {
    const person = comment.relations.user.get('name')
    const { media } = comment.relations
    if (media && media.length !== 0) {
      // return `${person} sent an image` // Question: do we want to start adding more text detail here?
      return getLocaleStrings(locale).textForCommentImage(person)
    }
    const blurb = TextHelpers.presentHTMLToText(comment.text(), { truncate: 140 })
    const postName = comment.relations.post.summary()

    return version === 'mention'
      ? getLocaleStrings(locale).textForCommentMention({ person, blurb, postName })
      : getLocaleStrings(locale).textForComment({ person, blurb, postName })
  },

  textForPost: function (post, group, version, locale) {
    const person = post.relations.user.get('name')
    const L = getLocaleStrings(locale)

    if (version === 'voteReset') {
      return L.textForVoteReset({ person, postName: decode(post.summary()), groupName: group.get('name') })
    }

    // The push's heading names the group, so these don't
    const postName = postFirstLine(post)
    if (version === 'mention') return L.textForPostMention({ person, postName })
    if (version === 'chat') {
      const hasImage = post.relations.media?.some(m => m.get('type') === 'image')
      return !postName && hasImage ? L.textForCommentImage(person) : L.textForChatPost({ person, postName })
    }
    return L.textForPost({ person, postName })
  },

  textForAnnouncement: function (post, locale) {
    const person = post.relations.user.get('name')

    return getLocaleStrings(locale).textForAnnouncement({ person, postName: postFirstLine(post) })
  },

  textForEventInvitation: function (post, actor, locale) {
    const postName = decode(post.summary())

    return getLocaleStrings(locale).textForEventInvitation({ actor, postName })
  },

  textForJoinRequest: function (group, actor, locale, parentGroup) {
    return getLocaleStrings(locale).textForJoinRequest({
      actor,
      groupName: group.get('name'),
      parentGroupName: parentGroup ? parentGroup.get('name') : null
    })
  },

  textForGroupInvitation: function (group, actor, locale, parentGroup) {
    return getLocaleStrings(locale).textForGroupInvitation({
      actor,
      groupName: group.get('name'),
      parentGroupName: parentGroup ? parentGroup.get('name') : null
    })
  },

  textForApprovedJoinRequest: function (group, actor, locale) {
    return getLocaleStrings(locale).textForApprovedJoinRequest({ actor, groupName: group.get('name') })
  },

  textForGroupChildGroupInvite: function (parentGroup, childGroup, actor, locale) {
    return getLocaleStrings(locale).textForGroupChildGroupInvite({ actor, parentGroup, childGroup })
  },

  textForGroupChildGroupInviteAcceptedParentModerator: function (parentGroup, childGroup, actor, locale) {
    return getLocaleStrings(locale).textForGroupChildGroupInviteAcceptedParentModerator({ actor, parentGroup, childGroup })
  },

  textForGroupChildGroupInviteAcceptedParentMember: function (parentGroup, childGroup, actor, locale) {
    return getLocaleStrings(locale).textForGroupChildGroupInviteAcceptedParentMember({ parentGroup, childGroup })
  },

  textForGroupChildGroupInviteAcceptedChildModerator: function (parentGroup, childGroup, actor, locale) {
    return getLocaleStrings(locale).textForGroupChildGroupInviteAcceptedChildModerator({ parentGroup, childGroup })
  },

  textForGroupChildGroupInviteAcceptedChildMember: function (parentGroup, childGroup, actor, locale) {
    return getLocaleStrings(locale).textForGroupChildGroupInviteAcceptedChildMember({ parentGroup, childGroup })
  },

  textForGroupParentGroupJoinRequest: function (parentGroup, childGroup, actor, locale) {
    return getLocaleStrings(locale).textForGroupParentGroupJoinRequest({ actor, parentGroup, childGroup })
  },

  textForGroupParentGroupJoinRequestAcceptedParentModerator: function (parentGroup, childGroup, actor, locale) {
    return getLocaleStrings(locale).textForGroupParentGroupJoinRequestAcceptedParentModerator({ parentGroup, childGroup, actor })
  },

  textForGroupParentGroupJoinRequestAcceptedParentMember: function (parentGroup, childGroup, locale) {
    return getLocaleStrings(locale).textForGroupParentGroupJoinRequestAcceptedParentMember({ parentGroup, childGroup })
  },

  textForGroupParentGroupJoinRequestAcceptedChildModerator: function (parentGroup, childGroup, actor, locale) {
    return getLocaleStrings(locale).textForGroupParentGroupJoinRequestAcceptedChildModerator({ parentGroup, childGroup, actor })
  },

  textForGroupParentGroupJoinRequestAcceptedChildMember: function (parentGroup, childGroup, locale) {
    return getLocaleStrings(locale).textForGroupParentGroupJoinRequestAcceptedChildMember({ parentGroup, childGroup })
  },

  textForGroupPeerGroupInvite: function (fromGroup, toGroup, actor, locale) {
    return getLocaleStrings(locale).textForGroupPeerGroupInvite({ actor, fromGroup, toGroup })
  },

  textForGroupPeerGroupInviteAccepted: function (fromGroup, toGroup, actor, locale) {
    return getLocaleStrings(locale).textForGroupPeerGroupInviteAccepted({ actor, fromGroup, toGroup })
  },

  textForDonationTo: function (contribution, locale) {
    const project = contribution.relations.project
    const postName = decode(project.summary())
    const amount = contribution.get('amount') / 100

    return getLocaleStrings(locale).textForDonationTo({ postName, amount })
  },

  textForDonationFrom: function (contribution, locale) {
    const actor = contribution.relations.user
    const project = contribution.relations.project
    const postName = decode(project.summary())

    const amount = contribution.get('amount') / 100
    return getLocaleStrings(locale).textForDonationFrom({ actor, postName, amount })
  },

  textForGroupAssistantAgreement: function (group, locale) {
    return getLocaleStrings(locale).textForGroupAssistantAgreement({ group })
  },

  textForInvitationAccepted: function (group, actor, locale) {
    return getLocaleStrings(locale).textForInvitationAccepted({ group, actor })
  },

  textForMemberJoinedGroup: function (group, actor, locale) {
    return getLocaleStrings(locale).textForMemberJoinedGroup({ group, actor })
  },

  textForPostModeratedFulfillment: function (post, actor, reason, locale) {
    return getLocaleStrings(locale).textForPostModeratedFulfillment({ post, actor, reason })
  },

  textForTask: function (post, actor, reason, meta, locale) {
    return getLocaleStrings(locale).textForTask({ post, actor, reason, meta })
  },

  textForTrackCompleted: function (trackName, actor, locale) {
    return getLocaleStrings(locale).textForTrackCompleted({ actor, trackName })
  },

  textForTrackEnrollment: function (trackName, actor, locale) {
    return getLocaleStrings(locale).textForTrackEnrollment({ actor, trackName })
  },

  textForFundingRoundNewSubmission: function (fundingRoundTitle, post, actor, locale) {
    return getLocaleStrings(locale).textForFundingRoundNewSubmission({ fundingRoundTitle, post, actor })
  },

  textForFundingRoundPhaseTransition: function (fundingRoundTitle, phase, locale) {
    return getLocaleStrings(locale).textForFundingRoundPhaseTransition({ fundingRoundTitle, phase })
  },

  textForFundingRoundReminder: function (fundingRoundTitle, reminderType, locale) {
    return fundingRoundTitle + ': ' + getLocaleStrings(locale).textForFundingRoundReminder({ reminderType })
  }
})
