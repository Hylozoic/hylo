import { TextHelpers } from '@hylo/shared'
import { notifyAboutMessage, sendDigests } from './comment/notifications'
import EnsureLoad from './mixins/EnsureLoad'
import { findOutsideMembers } from './group/outsideMentions'
import * as RichText from '../services/RichText'
import emojiLabel from '../../lib/emojiLabel'
import { groupIdsForPost } from '../../lib/analytics/track'

module.exports = bookshelf.Model.extend(Object.assign({
  tableName: 'comments',
  requireFetch: false,
  hasTimestamps: ['created_at', null],

  user: function () {
    return this.belongsTo(User)
  },

  post: function () {
    return this.belongsTo(Post)
  },

  mentions: function () {
    return RichText.getUserMentions(this.text())
  },

  text: function (forUserId) {
    return RichText.processHTML(this.get('text'), { forUserId })
  },

  thanks: function () {
    return this.hasMany(Thank)
  },

  group: async function () {
    if (!this.relations.post) {
      await this.load('post')
    }
    await this.relations.post.load(['groups'])
    return this.relations.post.relations.groups.models[0]
  },

  commentReactions: function () {
    return this.hasMany(Reaction, 'entity_id').where('reactions.entity_type', 'comment')
  },

  reactions: function () {
    return this.hasMany(Reaction, 'entity_id').where('reactions.entity_type', 'comment')
  },

  reactionsForUser: function (userId) {
    return userId
      ? this.reactions().query({ where: { 'reactions.user_id': userId } })
      : this.reactions()
  },

  tags: function () {
    return this.belongsToMany(Tag).through(CommentTag)
  },

  activities: function () {
    return this.hasMany(Activity)
  },

  parentComment: function () {
    return this.belongsTo(Comment).where('comments.active', true)
  },

  addReaction: async function (userId, emojiFull) {
    return bookshelf.transaction(async trx => {
      const userReactionsModels = await this.reactionsForUser(userId).fetch({ transacting: trx })
      const userReactions = userReactionsModels.models
      const userReaction = userReactions.filter(reaction => reaction.attributes?.emoji_full === emojiFull)[0]

      if (!userReaction) {
        await new Reaction({
          date_reacted: new Date(),
          entity_id: this.id,
          user_id: userId,
          emoji_base: emojiFull,
          emoji_full: emojiFull,
          entity_type: 'comment',
          emoji_label: emojiLabel(emojiFull)
        }).save({}, { transacting: trx })

        return this
      }
      return false
    })
  },

  deleteReaction: function (userId, emojiFull) {
    return bookshelf.transaction(async trx => {
      const userReactionsModels = await this.reactionsForUser(userId).fetch({ transacting: trx })
      const userReactions = userReactionsModels.models
      const userReaction = userReactions.filter(reaction => reaction.attributes?.emoji_full === emojiFull)[0]

      if (userReaction) {
        await userReaction.destroy({ transacting: trx })
        return this
      }
      return false
    })
  },
  childComments: function () {
    return this.hasMany(Comment, 'comment_id').query({ where: { 'comments.active': true } })
  },

  media: function (type) {
    const relation = this.hasMany(Media)
    return type ? relation.query({ where: { type } }) : relation
  },

  getTagsInComments: function (opts) {
    // this is part of the 'taggable' interface, shared with Post
    return Promise.resolve([])
  },

  createActivities: async function (trx) {
    const toLoad = ['post']

    await this.ensureLoad(toLoad)
    const actorId = this.get('user_id')
    const followers = await this.relations.post.followers().fetch()
    const group = await this.group()
    const mentionedIds = RichText.getUserMentions(this.get('text'))

    const createActivity = reason => id => ({
      reader_id: id,
      actor_id: actorId,
      comment_id: this.id,
      parent_comment_id: this.get('comment_id') || null,
      post_id: this.relations.post.id,
      group_id: group.id,
      reason
    })

    const newCommentActivities = followers
      .filter(u => String(u.id) !== String(actorId))
      .map(u => u.id)
      .map(createActivity('newComment'))

    const outsideMembers = mentionedIds.length === 0
      ? new Map()
      : await findOutsideMembers({ actorId, groupIds: await groupIdsForPost(this.relations.post.id), userIds: mentionedIds })

    const mentionActivities = mentionedIds
      .filter(id => String(id) !== String(actorId))
      .filter(id => !outsideMembers.get(String(id))?.blocked)
      .map(id => {
        const outside = outsideMembers.get(String(id))
        return {
          ...createActivity('commentMention')(id),
          ...(outside && { group_id: outside.space.id, meta: { outsideSpace: true } })
        }
      })

    return Activity.saveForReasons(
      newCommentActivities.concat(mentionActivities), trx)
  }
}, EnsureLoad), {

  find: function (id, options) {
    return Comment.where({ id: id }).fetch(options)
  },

  createdInTimeRange: function (collection, startTime, endTime) {
    if (endTime === undefined) {
      endTime = startTime
      startTime = collection
      collection = Comment
    }

    return collection.query(function (qb) {
      qb.whereRaw('comments.created_at between ? and ?', [startTime, endTime])
      qb.where('comments.active', true)
    })
  },

  cleanEmailText: (user, text, opts = { useMarkdown: true }) => {
    text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')

    const name = user.get('name').toLowerCase()
    const lines = text.split('\n')

    let cutoff
    lines.forEach((line, index) => {
      if (cutoff) return
      line = line.trim()

      // Check for quoted text (lines starting with >)
      if (line.startsWith('>')) {
        cutoff = index
      } else if (line.length > 0 && name.startsWith(line.toLowerCase().replace(/^[- ]*/, ''))) {
        // line contains only the user's name
        cutoff = index
        // also remove the common pattern of two dashes above the name
        if (index > 0 && lines[index - 1].match(/^-- ?$/)) {
          cutoff = index - 1
        }
      } else if (line.match(/^-{8}/)) {
        // TODO: not sure what our divider is/was
        // line contains our divider, possibly followed by the text, "Only text
        // above the dashed line will be included."
        cutoff = index
      } else if (line.match(/^[-—\s]+$/)) {
        // line contains only emdashes or dashes or spaces
        cutoff = index
      } else if (line.match(/(-{4,}.*dashed.line.*$)/)) {
        // TODO: I dont understand what this is doing, it seems wrong
        // line contains the divider at the end
        cutoff = index + 1
        lines[index] = line.replace(/(-{4,}.*dashed.line.*$)/, '')
      } else if (line.match(/on.*at.*@.*wrote:/i)) {
        // line contains header indicating previous email content
        cutoff = index
      } else if (line.match(/via Hylo/)) {
        // line contains the header from the previous email
        cutoff = index
      }
    })

    const finalText = cutoff ? lines.slice(0, cutoff).join('\n') : text
    return opts.useMarkdown ? TextHelpers.markdown(finalText || '', { disableAutolinking: true }) : finalText
  },

  notifyAboutMessage,
  sendDigests
})
