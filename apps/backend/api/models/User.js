import bcrypt from 'bcrypt'
import crypto from 'crypto'
import { has, isEmpty, merge, omit, pick, intersectionBy } from 'lodash'
import { safeFetch } from '../../lib/safeFetch'
import { v4 as uuidv4 } from 'uuid'
import validator from 'validator'
import { GraphQLError } from 'graphql'
import { Validators, cleanAcquisitionSource } from '@hylo/shared'
import { normalizeLocaleToFull } from '../../lib/localeHelpers'
import RedisClient from '../services/RedisClient'
import HasSettings from './mixins/HasSettings'
import { findThread } from './post/findOrCreateThread'
import { generateHyloJWT } from '../../lib/HyloJWT'
import ical from 'ical-generator'
import { withStandardConference } from './event/mixin'
import Frontend from '../services/Frontend'

// Join table for groupRoles(). The view has no id column; Bookshelf joins it on
// user_id and group_role_id, which this view does have.
const GroupMemberEffectiveRole = bookshelf.Model.extend({
  tableName: 'group_member_effective_roles',
  requireFetch: false
})

module.exports = bookshelf.Model.extend(merge({
  tableName: 'users',
  requireFetch: false,
  hasTimestamps: true,

  activity: function () {
    return this.hasMany(Activity, 'reader_id')
  },

  affiliations: function () {
    return this.hasMany(Affiliation).where('is_active', true)
  },

  profileLinks: function () {
    return this.hasMany(UserProfileLink).query(q => {
      q.orderBy('sort_order').orderBy('id')
    })
  },

  blockedUsers: function () {
    return this.belongsToMany(User, 'blocked_users', 'user_id', 'blocked_user_id')
  },

  /**
    * For OIDC
    * @param use - can either be "id_token" or "userinfo", depending on
    *   where the specific claims are intended to be put in.
    * @param scope - the intended scope, while oidc-provider will mask
    *   claims depending on the scope automatically you might want to skip
    *   loading some claims from external resources etc. based on this detail
    *   or not return them in id tokens but only userinfo and so on.
    * @param claims {object} - the part of the claims authorization parameter for either
    *   "id_token" or "userinfo" (depends on the "use" param)
    * @param rejected {Array[String]} - claim names that were rejected by the end-user, you might
    *   want to skip loading some claims from external resources or through db projection
    */
  async claims (use, scope, claims, rejected) { // eslint-disable-line no-unused-vars
    // TODO: allow people to ask for specific claims https://github.com/panva/node-oidc-provider/blob/main/docs/README.md#featuresclaimsparameter
    // TODO: need to handle the use parameter?
    // TODO: track specific claims that are rejected by the user, but allow others

    let returnData = {
      sub: this.accountId || this.id // it is essential to always return a sub claim
    }

    if (scope.includes('address')) {
      const loc = await this.locationObject().fetch()
      returnData.address = {
        country: loc.get('country'),
        formatted: this.get('location'),
        locality: loc.get('city'),
        postal_code: loc.get('postcode'),
        region: loc.get('region'),
        street_address: loc.get('address_number') + ' ' + loc.get('address_street')
      }
    }

    if (scope.includes('profile')) {
      const links = await this.profileLinks().fetch()
      const firstLink = links.models[0]
      returnData = Object.assign(returnData, {
        birthdate: null,
        family_name: null,
        gender: null,
        given_name: null,
        locale: null,
        middle_name: null,
        name: this.get('name'),
        nickname: null,
        picture: this.get('avatar_url'),
        preferred_username: null,
        profile: Frontend.Route.profile(this),
        updated_at: this.get('updated_at'),
        website: firstLink ? firstLink.get('url') : null,
        zoneinfo: null
      })
    }

    if (scope.includes('email')) {
      returnData = Object.assign(returnData, {
        email: this.get('email'),
        email_verified: this.get('email_validated')
      })
    }

    if (scope.includes('phone')) {
      returnData = Object.assign(returnData, {
        phone_number: this.get('contact_phone'),
        phone_number_verified: false
      })
    }

    return returnData
  },

  comments: function () {
    return this.hasMany(Comment)
      .query(q => {
        q.join('posts', 'posts.id', 'comments.post_id')
        q.queryContext({ alreadyJoinedPosts: true })
        q.whereNotIn('posts.user_id', BlockedUser.blockedFor(this.id))
        q.where(function () {
          this.where('posts.type', '!=', Post.Type.THREAD)
            .orWhere('posts.type', null)
        })
      })
  },

  cookieConsent: function () {
    return this.hasOne(CookieConsent, 'user_id')
  },

  contributions: function () {
    return this.hasMany(Contribution)
  },

  eventsAttending: function () {
    return this.belongsToMany(Post, 'event_invitations', 'user_id', 'event_id')
      .where('posts.end_time', '>', new Date())
      .where('event_invitations.response', 'yes')
  },

  eventsInvitedTo: function () {
    return this.belongsToMany(Post).through(EventInvitation)
  },

  followedPosts () {
    return this.belongsToMany(Post).through(PostUser).query(q => q.where({ 'posts_users.following': true, 'posts_users.active': true }))
  },

  followedTags: function () {
    return this.belongsToMany(Tag).through(TagFollow)
  },

  groups: function () {
    return this.belongsToMany(Group).through(GroupMembership)
      .where('groups.active', true)
      .where('group_memberships.active', true)
  },

  groupJoinQuestionAnswers: function () {
    return this.hasMany(GroupJoinQuestionAnswer)
  },

  groupInvitesPending: function () {
    return this.hasMany(Invitation, 'email', 'email')
      .query({ where: { used_by_id: null, expired_by_id: null } })
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
  },

  /**
   * Roles this person holds. Assigned roles come from group_memberships_group_roles.
   * Every active member also holds the group's All Members role, so a responsibility
   * linked to it (Add Members, when everyone can invite) shows up here without an assignment.
   */
  groupRoles () {
    return this.belongsToMany(GroupRole)
      .through(GroupMemberEffectiveRole, 'user_id', 'group_role_id')
      .where('groups_roles.active', true)
  },

  inAppNotifications: function () {
    return this.hasMany(Notification)
      .query({ where: { 'notifications.medium': Notification.MEDIUM.InApp } })
  },

  isTester: async function () {
    return await User.isTester(this.id)
  },

  joinRequests: function () {
    return this.hasMany(JoinRequest)
  },

  linkedAccounts: function () {
    return this.hasMany(LinkedAccount)
  },

  locationObject: function () {
    return this.belongsTo(Location, 'location_id')
  },

  memberships () {
    return this.hasMany(GroupMembership)
      .query(q => q.leftJoin('groups', 'groups.id', 'group_memberships.group_id')
        .where('group_memberships.active', true)
        .where('groups.active', true)
      )
  },

  messageThreads: function () {
    return this.followedPosts().query(q => q.where('type', Post.Type.THREAD))
  },

  moderatedGroupMemberships: function () {
    return this.memberships()
      .query(q => {
        q.join('group_memberships_group_roles as mgr', function () {
          this.on('mgr.group_id', '=', 'group_memberships.group_id')
            .andOn('mgr.user_id', '=', 'group_memberships.user_id')
        })
        q.join('groups_roles as gr', 'gr.id', 'mgr.group_role_id')
        q.where('gr.type', 'system')
        q.whereIn('gr.name', ['Administrator', 'Coordinator'])
        q.where('mgr.active', true)
      })
  },

  posts: function () {
    return this.hasMany(Post).query(q => q.where('type', '!=', Post.Type.THREAD))
  },

  postUsers: function () {
    return this.hasMany(PostUser, 'user_id')
  },

  projects () {
    return this.belongsToMany(Post).through(PostUser).query(q => {
      q.where({
        'posts_users.active': true,
        'posts.type': Post.Type.PROJECT
      })
      q.whereNotNull('posts_users.project_role_id')
    })
  },

  pushNotifications: function () {
    return this.hasMany(PushNotification)
  },

  reactions: function () {
    return this.hasMany(Reaction)
  },

  sentInvitations: function () {
    return this.hasMany(Invitation, 'invited_by_id')
  },

  skills: function () {
    return this.belongsToMany(Skill, 'skills_users').query({ where: { type: Skill.Type.HAS } }).withPivot(['type'])
  },

  skillsToLearn: function () {
    return this.belongsToMany(Skill, 'skills_users').query({ where: { type: Skill.Type.LEARNING } }).withPivot(['type'])
  },

  stripeAccount: function () {
    return this.belongsTo(StripeAccount)
  },

  tagFollows: function () {
    return this.hasMany(TagFollow)
  },

  thanks: function () {
    return this.hasMany(Thank)
  },

  // TODO: do we need this? i think we can see all their tracks by loading all spaces with type track
  tracksEnrolledIn: function () {
    return this.belongsToMany(Track, 'group_memberships', 'user_id', 'group_id', 'id', 'group_id')
      .query(q => {
        q.where('group_memberships.active', true)
        q.whereNull('tracks.deactivated_at')
      })
  },

  intercomHash: function () {
    if (!process.env.INTERCOM_KEY) return null
    return crypto.createHmac('sha256', process.env.INTERCOM_KEY)
      .update(this.id)
      .digest('hex')
  },

  reactivate: function () {
    const invalidReason = Validators.validateUser.name(this.get('name'))
    if (invalidReason) return Promise.reject(new GraphQLError(invalidReason))
    return this.save({ active: true })
  },

  deactivate: async function (sessionId) {
    await ApiKey.revokeAllForUser(this.id)
    Queue.classMethod('User', 'clearSessionsFor', { userId: this.id, sessionId })
    return this.save({ active: false })
  },

  deleteUserMedia: async function () {
    const userId = this.get('id')
    const userUrls = [this.get('banner_url'), this.get('avatar_url')]

    const mediaUrls = await Media.findMediaUrlsForUser(userId)
    const urls = mediaUrls.concat(userUrls)
    Queue.classMethod('Media', 'deleteMediaByUrl', { urls })
  },

  sanelyDeleteUser: async function ({ sessionId, transacting = {} }) {
    /*
      ### List of things to be done on account deletion ###

      - Look up urls for all their possible uploads
      - drop urls from external sources
      - iterate through urls to delete each upload

      - zero out content of their posts and comments
      - remove other references to their user_id
      - wipe their user record!
    */

    await this.deleteUserMedia()
    await ApiKey.revokeAllForUser(this.id)
    Queue.classMethod('User', 'clearSessionsFor', { userId: this.id, sessionId })
    // TODO RESP: will need to add responsibilies, roles, etc to here, where they are missing (some roles are already handled)
    const query = `
    BEGIN;
    UPDATE posts SET name = 'Post by deleted user', description = '', location = NULL, location_id = NULL WHERE user_id = ${this.id};
    DELETE FROM user_connections WHERE (user_id = ${this.id}) OR (other_user_id = ${this.id});

    UPDATE comments SET text = 'Comment by deleted user' WHERE user_id = ${this.id};

    DELETE FROM thanks WHERE comment_id in (select id from comments WHERE user_id = ${this.id});
    DELETE FROM thanks WHERE thanked_by_id = ${this.id};
    DELETE FROM group_memberships_group_roles WHERE user_id = ${this.id};
    DELETE FROM notifications WHERE activity_id in (select id from activities WHERE reader_id = ${this.id});
    DELETE FROM notifications WHERE activity_id in (select id from activities WHERE actor_id = ${this.id});
    DELETE FROM push_notifications WHERE user_id = ${this.id};
    DELETE FROM activities WHERE actor_id = ${this.id};
    DELETE FROM activities WHERE reader_id = ${this.id};

    DELETE FROM contributions WHERE user_id = ${this.id};
    DELETE FROM devices WHERE user_id = ${this.id};
    DELETE FROM group_invites WHERE used_by_id = ${this.id};
    DELETE FROM group_memberships WHERE user_id = ${this.id};
    DELETE FROM linked_account WHERE user_id = ${this.id};
    DELETE FROM group_join_questions_answers WHERE user_id = ${this.id};
    DELETE FROM join_requests WHERE user_id = ${this.id};
    DELETE FROM skills_users WHERE user_id = ${this.id};
    DELETE FROM posts_about_users WHERE user_id = ${this.id};

    DELETE FROM tag_follows WHERE user_id = ${this.id};
    DELETE FROM user_external_data WHERE user_id = ${this.id};
    DELETE FROM user_post_relevance WHERE user_id = ${this.id};
    DELETE FROM activity_days WHERE user_id = ${this.id};
    DELETE FROM activity_events WHERE user_id = ${this.id};
    DELETE FROM user_day_activity WHERE user_id = ${this.id};
    DELETE FROM user_milestones WHERE user_id = ${this.id};
    DELETE FROM anonymous_events WHERE user_id = ${this.id};
    DELETE FROM user_profile_links WHERE user_id = ${this.id};
    UPDATE activity_events SET target_user_id = NULL WHERE target_user_id = ${this.id};
    DELETE FROM posts_tags WHERE post_id in (select id from posts WHERE user_id = ${this.id});
    DELETE FROM reactions WHERE user_id = ${this.id};

    UPDATE users SET
    active = false,
    analytics_anonymous_id = NULL,
    settings = NULL,
    name = 'Deleted User',
    avatar_url = NULL,
    bio = NULL,
    banner_url = NULL,
    location = NULL,
    tagline = NULL,
    location_id = NULL,
    contact_email = NULL,
    contact_phone = NULL,
    email = '${uuidv4()}@hylo.com',
    first_name = NULL,
    last_name = NULL,
    work = NULL,
    intention = NULL,
    extra_info = NULL
    WHERE id = ${this.id};

    COMMIT;
    `
    return bookshelf.knex.raw(query)
  },

  getLocale: function () {
    return normalizeLocaleToFull(this.getSetting('locale') || 'en-US')
  },

  joinGroup: async function (group, { assignAdministrator = false, questionAnswers = [], analyticsSource = null, analyticsProperties = null, transacting = null } = {}) {
    const groupSettings = group.get('settings') || {}
    const defaultDigestFrequency = groupSettings.default_digest_frequency === 'weekly' ? 'weekly' : 'daily'

    const memberships = await group.addMembers([this.id],
      {
        assignAdministrator,
        analyticsSource,
        analyticsProperties,
        settings: {
          // Set joinQuestionsAnsweredAt if user answered questions during the join flow
          joinQuestionsAnsweredAt: questionAnswers.length > 0 ? new Date() : null,
          postNotifications: 'all',
          digestFrequency: defaultDigestFrequency,
          sendEmail: true,
          sendPushNotifications: true,
          showJoinForm: true,
          lastReadAt: null
        }
      },
      { transacting })

    await this.markInvitationsUsed(group.id, transacting)

    // Add join question answers
    for (const qa of questionAnswers) {
      await GroupJoinQuestionAnswer.forge({ group_id: group.id, question_id: qa.questionId, answer: qa.answer, user_id: this.id }).save()
    }

    return memberships[0]
  },

  leaveGroup: async function (group, removedByModerator = false) {
    await group.removeMembers([this.id])

    Queue.classMethod('User', 'afterLeaveGroup', {
      groupId: group.id,
      userId: this.id,
      removedByModerator
    })
  },

  // sanitize certain values before storing them
  setSanely: function (attrs) {
    const saneAttrs = omit(attrs, 'settings')

    if (typeof saneAttrs.name === 'string') saneAttrs.name = saneAttrs.name.trim()

    if (attrs.settings) this.addSetting(attrs.settings)

    return this.set(saneAttrs)
  },

  encryptedEmail: function () {
    return User.encryptEmail(this.get('email'))
  },

  generateTokenContents: function () {
    return `crumbly:${this.id}:${this.get('email')}:${this.get('created_at')}`
  },

  generateJWT: function (data = {}) {
    return generateHyloJWT(this.id, data)
  },

  generateToken: function () {
    const hash = Promise.promisify(bcrypt.hash, bcrypt)
    return hash(this.generateTokenContents(), 10)
  },

  generateTokenSync: function () {
    return bcrypt.hashSync(this.generateTokenContents(), 10)
  },

  checkToken: function (token) {
    const compare = Promise.promisify(bcrypt.compare, bcrypt)
    return compare(this.generateTokenContents(), token)
  },

  sendPushNotification: async function (alert, path) {
    // With the new OneSignal data model (2025), we can send directly to a user by their readerId
    // instead of needing to iterate through individual devices

    const count = await User.unseenThreadCount(this.id)
    const push = await PushNotification.forge({
      alert: alert.substring(0, 255),
      path,
      badge_no: this.get('new_notification_count') + count,
      queued_at: new Date().toISOString(),
      user_id: this.id
    }).save()

    return push.send()
  },

  followDefaultTags: function (groupId, trx) {
    return this.constructor.followDefaultTags(this.id, groupId, trx)
  },

  hasNoAvatar: function () {
    return this.get('avatar_url') === User.gravatar(this.get('email'))
  },

  markInvitationsUsed: function (groupId, trx) {
    const q = Invitation.query()
    if (trx) {
      q.transacting(trx)
    }
    return q.where('group_id', groupId)
      .whereRaw('lower(email) = lower(?)', this.get('email'))
      .update({ used_by_id: this.id, used_at: new Date() })
  },

  setPassword: function (password, sessionId, { transacting } = {}) {
    return LinkedAccount.where({ user_id: this.id, provider_key: 'password' })
      .fetch({ transacting }).then(account => account
        ? account.updatePassword(password, sessionId, { transacting })
        : LinkedAccount.create(this.id, { type: 'password', password, transacting }))
  },

  hasRegistered: async function () {
    await this.load('linkedAccounts')
    return this.relations.linkedAccounts.length > 0
  },

  validateAndSave: function (sessionId, changes) {
    // TODO maybe throw an error if a non-whitelisted field is supplied (besides
    // tags and password, which are used later)
    const whitelist = pick(changes, [
      'avatar_url', 'banner_url', 'bio', 'contact_email', 'contact_phone',
      'extra_info', 'intention', 'is_profile_public', 'location', 'location_id',
      'name', 'password', 'settings', 'tagline', 'work',
      'new_notification_count', 'calendar_token'
    ])

    return bookshelf.transaction(async (transacting) => {
      await validateUserAttributes(whitelist, { existingUser: this, transacting })

      // we refresh the user's data inside the transaction to avoid a race
      // condition between two updates on the same user that depend upon
      // existing data, e.g. when updating settings
      await this.refresh({ transacting })

      this.setSanely(omit(whitelist, 'password'))

      if (changes.password) {
        await this.setPassword(changes.password, sessionId, { transacting })
      }

      if (!isEmpty(this.changed)) {
        // Save the updated fields to send a Zapier trigger for, before we save and lose the changes
        const changedForTrigger = pick(this.changed, [
          'avatar_url', 'bio', 'contact_email', 'contact_phone',
          'location', 'location_id',
          'name', 'tagline'
        ])

        await this.save(Object.assign({ updated_at: new Date() }, this.changed), { patch: true, transacting })

        if (!isEmpty(changedForTrigger)) {
          Queue.classMethod('User', 'afterUpdate', { userId: this.id, changes: changedForTrigger })
        }

        if (changes.settings && changes.settings.signup_in_progress === false) {
          // Send welcome email 2 minutes after signup, to make sure that group membership has been setup if they signup after getting invitation from the group
          Queue.classMethod('User', 'sendWelcomeEmail', { userId: this.id }, 2 * 60 * 1000)
        }
      }
      return this
    })
  },

  enabledNotification: async function (type, medium) {
    let setting

    switch (type) {
      case Notification.TYPE.Message:
        setting = this.getSetting('dm_notifications')
        break
      case Notification.TYPE.Comment:
        setting = this.getSetting('comment_notifications')
        break
      default:
        throw new Error(`unknown notification type: ${type}`)
    }

    if (medium === Notification.MEDIUM.Email && process.env.EMAIL_NOTIFICATIONS_ENABLED === 'true') {
      return setting === 'both' || setting === 'email'
    }

    if (medium === Notification.MEDIUM.Push && process.env.PUSH_NOTIFICATIONS_ENABLED === 'true') {
      return setting === 'both' || setting === 'push'
    }

    const isTester = await User.isTester(this.id)
    return (medium === Notification.MEDIUM.Email &&
             (setting === 'both' || setting === 'email') &&
             (process.env.EMAIL_NOTIFICATIONS_ENABLED === 'true' || isTester)) ||
           (medium === Notification.MEDIUM.Push &&
            (setting === 'both' || setting === 'push') &&
            (process.env.PUSH_NOTIFICATIONS_ENABLED === 'true' || isTester))
  },

  disableAllNotifications () {
    // TODO: turn off notifictions for all groups? or do we have a user level setting too?
    return this.addSetting({
      digest_frequency: 'never',
      comment_notifications: 'none',
      dm_notifications: 'none',
      post_notifications: 'none'
    }, true)
  },

  unlinkAccount (provider) {
    return LinkedAccount.query().where({ user_id: this.id, provider_key: provider }).del()
  },

  getMessageThreadWith (userId) {
    return findThread([this.id, userId])
  },

  unseenThreadCount () {
    return User.unseenThreadCount(this.id)
  },

  async groupsSharedWithPost (post) {
    const myGroups = await this.groups().fetch()
    await post.load('groups')
    return intersectionBy(post.relations.groups.models, myGroups.models, 'id')
  },

  async groupsSharedWithUser (user) {
    const myGroups = await this.groups().fetch()
    const theirGroups = await user.groups().fetch()
    return intersectionBy(myGroups.models, theirGroups.models, 'id')
  },

  async updateStripeAccount (accountId, refreshToken = '') {
    await this.load('stripeAccount')
    const existingAccount = this.relations.stripeAccount
    const newAccount = await StripeAccount.forge({
      stripe_account_external_id: accountId,
      refresh_token: refreshToken
    }).save()
    return this.save({
      stripe_account_id: newAccount.id
    })
      .then(() => {
        if (existingAccount) {
          return existingAccount.destroy()
        }
      })
  },

  hasStripeAccount () {
    return !!this.get('stripe_account_id')
  },

  getRsvpCalendarPath () {
    return `${process.env.UPLOADER_PATH_PREFIX}/user/${this.id}/calendar-${this.get('calendar_token')}.ics`
  },

  rsvpCalendarUrl () {
    return this.get('calendar_token')
      ? `${process.env.AWS_S3_CONTENT_URL}/${this.getRsvpCalendarPath()}`
      : null
  }

}, HasSettings), {
  AXOLOTL_ID: '13986',

  /**
   * Knex query selecting the ids of everyone `viewerId` may start a new message thread
   * with (findOrCreateThread's validateThreadData, Person.canMessage and the web's
   * new-message picker all follow this rule): active users, not the viewer, not blocked in
   * either direction, who are either
   *   - an active member of an active group the viewer is also an active member of, or
   *   - a connection in either direction: the viewer messaged them, or they messaged the
   *     viewer (user_connections rows are written by the sender only).
   * A public profile does not make someone messageable: that only makes them visible
   * (personFilter). Who may message whom was settled in #1815.
   */
  messageableIdsFor (viewerId) {
    const knex = bookshelf.knex
    const sharedGroupMembers = knex('group_memberships as gm_target')
      .join('group_memberships as gm_viewer', 'gm_viewer.group_id', 'gm_target.group_id')
      .join('groups', 'groups.id', 'gm_target.group_id')
      .where({
        'gm_viewer.user_id': viewerId,
        'gm_viewer.active': true,
        'gm_target.active': true,
        'groups.active': true
      })
      .select('gm_target.user_id')
    const connections = knex('user_connections').where('user_id', viewerId).select('other_user_id')
    // Uses user_connections_other_user_id_user_id_index (migration 20261202000000)
    const incomingConnections = knex('user_connections').where('other_user_id', viewerId).select('user_id')
    return knex('users')
      .where('users.active', true)
      .whereNot('users.id', viewerId)
      .whereNotIn('users.id', BlockedUser.blockedFor(viewerId))
      .where(q => q.whereIn('users.id', sharedGroupMembers)
        .orWhereIn('users.id', connections)
        .orWhereIn('users.id', incomingConnections))
      .select('users.id')
  },

  /** Whether `viewerId` may start a direct message with `targetId` (see messageableIdsFor). */
  async canMessage (viewerId, targetId) {
    if (!viewerId || !targetId || String(viewerId) === String(targetId)) return false
    const row = await User.messageableIdsFor(viewerId).where('users.id', targetId).first()
    return Boolean(row)
  },

  // One message for every failure, so login can't be used to find out which emails have accounts.
  // Clients match on this exact string.
  INVALID_LOGIN_ERROR: 'Incorrect email or password',

  authenticate: Promise.method(function (email, password) {
    const compare = Promise.promisify(bcrypt.compare, bcrypt)

    if (!email) throw new GraphQLError('no email provided')
    if (!password) throw new GraphQLError('no password provided')

    return User.query('whereRaw', 'lower(email) = lower(?)', email)
      .fetch({ withRelated: ['linkedAccounts'] })
      .then(function (user) {
        if (!user) throw new GraphQLError(User.INVALID_LOGIN_ERROR)

        const account = user.relations.linkedAccounts.find(a => a.get('provider_key') === 'password')

        if (!account) throw new GraphQLError(User.INVALID_LOGIN_ERROR)

        return compare(password, account.get('provider_user_id')).then(function (match) {
          if (!match) throw new GraphQLError(User.INVALID_LOGIN_ERROR)

          return user
        })
      })
  }),

  clearSessionsFor: async function ({ userId, sessionId }) {
    const redisClient = RedisClient.create()
    let cursor = 0
    do {
      const [nextCursor, keys] = await redisClient.scan(
        cursor,
        'MATCH',
        `sess:${userId}:*`,
        'COUNT',
        '100'
      )
      cursor = parseInt(nextCursor)

      for (const key of keys) {
        if (key !== 'sess:' + sessionId) {
          await redisClient.del(key)
        }
      }
    } while (cursor !== 0)
  },

  // acquisitionSource (untrusted, optional) is where the person first came from. It is saved
  // only here, when the account is created.
  create: function (attributes) {
    const { account, group, assignAdministrator, acquisitionSource } = attributes

    attributes = merge({
      avatar_url: User.gravatar(attributes.email),
      created_at: new Date(),
      updated_at: new Date(),
      settings: {
        signup_in_progress: true,
        dm_notifications: 'both',
        comment_notifications: 'both'
      },
      active: true
    }, omit(attributes, 'account', 'group', 'assignAdministrator', 'role', 'acquisitionSource'))

    const source = cleanAcquisitionSource(acquisitionSource)
    if (source) attributes.settings = { ...attributes.settings, acquisition_source: source }

    if (account) {
      merge(
        attributes,
        LinkedAccount.socialMediaAttributes(account.type, account.profile)
      )
    }

    return bookshelf.transaction(transacting =>
      validateUserAttributes(attributes, { transacting })
        .then(() => new User(attributes).save({}, { transacting }))
        .then(async (user) => {
          await Promise.join(
            account && LinkedAccount.create(user.id, account, { transacting }),
            group && group.addMembers([user.id], { assignAdministrator: !!assignAdministrator, analyticsSource: GroupMembership.JoinSource.ADMIN_ADD }, { transacting }),
            group && user.markInvitationsUsed(group.id, transacting)
          )
          return user
        })
    )
  },

  find: function (idEmailOrName, options, activeFilter = true) {
    if (!idEmailOrName) return Promise.resolve(null)

    let q

    if (isNaN(Number(idEmailOrName))) {
      q = User.query(q => {
        q.where(function () {
          this.whereRaw('lower(email) = lower(?)', idEmailOrName)
            .orWhere({ name: idEmailOrName })
        })
      })
    } else {
      q = User.where({ id: idEmailOrName })
    }

    if (activeFilter) return q.where('users.active', true).fetch(options)

    return q.fetch(options)
  },

  named: function (name) {
    return User.where({ name }).fetch()
  },

  createdInTimeRange: function (collection, startTime, endTime) {
    if (endTime === undefined) {
      endTime = startTime
      startTime = collection
      collection = User
    }
    return collection.query(function (qb) {
      qb.whereRaw('users.created_at between ? and ?', [startTime, endTime])
      qb.where('users.active', true)
    })
  },

  isEmailUnique: function (email, excludeEmail, { transacting } = {}) {
    let query = bookshelf.knex('users')
      .whereRaw('lower(email) = lower(?)', email).count('*')
    if (transacting) query = query.transacting(transacting)
    if (excludeEmail) query = query.andWhere('email', '!=', excludeEmail)
    return query.then(rows => Number(rows[0].count) === 0)
  },

  incNewNotificationCount: function (id) {
    return User.query().where({ id }).increment('new_notification_count', 1)
  },

  isTester: async function (id) {
    // Check env var list
    const testerIds = process.env.HYLO_TESTER_IDS ? process.env.HYLO_TESTER_IDS.split(',') : []
    if (testerIds.includes(String(id))) {
      return true
    }

    // Check database table
    if (!EmailEnabledTester?.findByUserId) {
      return false
    }

    const dbTester = await EmailEnabledTester.findByUserId(id).catch(err => {
      if (err.message && err.message.includes('relation "email_enabled_testers" does not exist')) {
        return null
      }
      throw err
    })
    return !!dbTester
  },

  resetNewNotificationCount: function (id) {
    return User.query().where({ id }).update({ new_notification_count: 0 })
  },

  gravatar: function (email) {
    if (!email) email = ''
    const emailHash = crypto.createHash('md5').update(email).digest('hex')
    return `https://www.gravatar.com/avatar/${emailHash}?d=mm&s=140`
  },

  encryptEmail: function (email) {
    const plaintext = process.env.INBOUND_EMAIL_SALT + email
    return `u=${PlayCrypto.encrypt(plaintext)}@${process.env.INBOUND_EMAIL_DOMAIN}`
  },

  decryptEmail: function (email) {
    const pattern = new RegExp(`u=(\\w+)@${process.env.INBOUND_EMAIL_DOMAIN}`)
    const match = email.match(pattern)
    const hash = match[1]
    const decrypted = PlayCrypto.decrypt(hash)
    const unsalted = decrypted.replace(new RegExp('^' + process.env.INBOUND_EMAIL_SALT), '')
    return unsalted
  },

  sendPushNotification: function (userId, alert, url) {
    return User.find(userId).fetch().sendPushNotification(alert, url)
  },

  followTags: function (userId, groupId, tagIds, trx) {
    return Promise.each(tagIds, id =>
      TagFollow.findOrCreate({
        userId,
        groupId,
        tagId: id
      }, { transacting: trx })
        .catch(err => {
          if (!err.message.match(/duplicate key value/)) throw err
        })
    )
  },

  followDefaultTags: function (userId, groupId, trx) {
    return GroupTag.defaults(groupId, trx)
      .then(defaultTags => defaultTags.models.map(t => t.get('tag_id')))
      .then(ids => User.followTags(userId, groupId, ids, trx))
  },

  resetTooltips: function (userId) {
    return User.find(userId)
      .then(user => user.removeSetting('viewedTooltips', true))
  },

  unseenThreadCount: async function (userId) {
    const lastViewed = await User.where('id', userId).query()
      .select(bookshelf.knex.raw("settings->'last_viewed_messages_at' as time"))
      .then(rows => new Date(rows[0].time))

    return PostUser.whereUnread(userId, { afterTime: lastViewed })
      .query(q => {
        q.where('posts.type', Post.Type.THREAD)
        q.where('num_comments', '>', 0)
      })
      .count().then(c => Number(c))
  },

  // Background jobs

  async afterLeaveGroup ({ removedByModerator, groupId, userId }) {
    const zapierTriggers = await ZapierTrigger.forTypeAndGroups('member_leaves', groupId).fetchAll()
    if (zapierTriggers && zapierTriggers.length > 0) {
      const user = await User.find(userId)
      const group = await Group.find(groupId)
      if (user && group) {
        for (const trigger of zapierTriggers) {
          await safeFetch(trigger.get('target_url'), {
            method: 'post',
            body: JSON.stringify({
              id: user.id,
              name: user.get('name'),
              // Which group were they removed from, since the trigger can be for multiple groups
              group: { id: group.id, name: group.get('name'), url: Frontend.Route.group(group) },
              removedByModerator
            }),
            headers: { 'Content-Type': 'application/json' }
          })
          // TODO: what to do with the response? check if succeeded or not?
        }
      }
    }
  },

  async afterUpdate ({ userId, changes }) {
    const user = await User.find(userId)
    if (user) {
      const memberships = await user.memberships().fetch({ withRelated: 'group' })
      memberships.models.forEach(async (membership) => {
        const zapierTriggers = await ZapierTrigger.forTypeAndGroups('member_updated', membership.get('group_id')).fetchAll()
        for (const trigger of zapierTriggers) {
          await safeFetch(trigger.get('target_url'), {
            method: 'post',
            body: JSON.stringify(Object.assign({ id: user.id, profileUrl: Frontend.Route.profile(user, membership.relations.group) }, changes)),
            headers: { 'Content-Type': 'application/json' }
          })
          // TODO: what to do with the response? check if succeeded or not?
        }
      })
    }
  },

  async sendWelcomeEmail ({ userId }) {
    const user = await User.find(userId)
    if (user) {
      const memberships = await user.memberships().fetch({ withRelated: 'group' })
      const initialGroup = memberships?.models[0]?.relations?.group
      Email.sendWelcomeEmail({
        email: user.get('email'),
        // In the person's language (the template has a version for each locale)
        locale: user.getLocale(),
        data: {
          member_name: user.get('name'),
          group_name: initialGroup?.get('name'),
          group_url: initialGroup ? Frontend.Route.group(initialGroup) : null
        }
      })
    }
  },

  async createRsvpCalendarSubscription ({ userId }) {
    const user = await User.find(userId)
    if (process.env.DEBUG_RSVP_CAL_TEST) {
      console.log('[createRsvpCalendarSubscription]', {
        userId,
        foundUser: !!user,
        calendarToken: user ? !!user.get('calendar_token') : null,
        rsvpCalendarSub: user ? user.get('settings')?.rsvp_calendar_sub : null
      })
    }
    if (!user) return

    // Ensure user enabled RSVP calendar subscription at least once upon a time
    if (!user.get('calendar_token')) return

    // Fetch all EventInvitations for this user with YES or INTERESTED responses
    // but returnempty collection if RSVP calendar subscription is disabled
    const fromDate = Post.eventCalSubDateLimit().toISO()
    const eventInvitations = user.get('settings')?.rsvp_calendar_sub
      ? await EventInvitation
        .query(q => {
          q.join('posts', 'event_invitations.event_id', 'posts.id')
          q.where('event_invitations.user_id', userId)
          q.where('posts.active', true)
          q.where('posts.start_time', '>=', fromDate)
          q.whereIn('event_invitations.response', [
            EventInvitation.RESPONSE.YES,
            EventInvitation.RESPONSE.INTERESTED
          ])
        })
        .fetchAll({ withRelated: 'event' })
      : { models: [] }

    // Create the calendar and add the events
    const cal = ical({
      name: 'My Hylo Events',
      description: 'All the events I have RSVPed to on Hylo',
      scale: 'gregorian'
    })
    for (const eventInvitation of eventInvitations.models) {
      const event = eventInvitation.relations.event
      if (!event.isEvent()) continue

      await event.load('groups')
      const group = event.relations.groups?.first()

      const calEventData = await event.getCalEventData({
        eventInvitation,
        forUserId: userId,
        url: Frontend.Route.post(event, group)
      })

      cal.createEvent(calEventData).uid(calEventData.uid)
    }

    // Write the combined calendar file to S3 (inline require so tests can patch exports.writeStringToS3)
    await require('../../lib/uploader/storage').writeStringToS3(
      withStandardConference(cal.toString()),
      user.getRsvpCalendarPath(), {
        ContentType: 'text/calendar'
      })
  }
})

function validateUserAttributes (attrs, { existingUser, transacting } = {}) {
  if (has(attrs, 'password')) {
    const invalidReason = Validators.validateUser.password(attrs.password)
    if (invalidReason) return Promise.reject(new GraphQLError(invalidReason))
  }

  // Name is required whenever it is being set, or when the user is / will be active.
  // Inactive email-verification stubs may omit name until register() / OAuth fills it in.
  const willBeActive = has(attrs, 'active')
    ? !!attrs.active
    : (existingUser ? !!existingUser.get('active') : true)
  const name = has(attrs, 'name')
    ? attrs.name
    : (existingUser ? existingUser.get('name') : undefined)

  if (has(attrs, 'name') || willBeActive) {
    const invalidReason = Validators.validateUser.name(name)
    if (invalidReason) return Promise.reject(new GraphQLError(invalidReason))
  }

  if (has(attrs, 'tagline')) {
    const invalidReason = Validators.validateUser.tagline(attrs.tagline)
    if (invalidReason) return Promise.reject(new GraphQLError(invalidReason))
  }

  // for an existing user, the email field can be omitted.
  if (existingUser && !has(attrs, 'email')) return Promise.resolve()
  const oldEmail = existingUser ? existingUser.get('email') : null

  if (!validator.isEmail(attrs.email)) {
    return Promise.reject(new GraphQLError('invalid-email'))
  }

  return User.isEmailUnique(attrs.email, oldEmail, { transacting })
    .then(unique => unique || Promise.reject(new GraphQLError('duplicate-email')))
}
