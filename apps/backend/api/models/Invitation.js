import { v4 as uuidv4 } from 'uuid'
import EnsureLoad from './mixins/EnsureLoad'
import { EVENT_TYPES } from '../../lib/analytics/trackActivity'
import { track } from '../../lib/analytics/track'
import { notifyInviter } from './invitation/notifyInviter'

module.exports = bookshelf.Model.extend(Object.assign({
  tableName: 'group_invites',
  requireFetch: false,
  hasTimestamps: ['created_at', null],

  group: function () {
    return this.belongsTo(Group)
  },

  creator: function () {
    return this.belongsTo(User, 'invited_by_id')
  },

  tag: function () {
    return this.belongsTo(Tag)
  },

  user: function () {
    return this.belongsTo(User, 'used_by_id')
  },

  expiredBy: function () {
    return this.belongsTo(User, 'expired_by_id')
  },

  // The group-specific role to assign when this invitation is used
  groupRole: function () {
    return this.belongsTo(GroupRole, 'group_role_id')
  },

  isUsed: function () {
    return !!this.get('used_by_id')
  },

  isExpired: function () {
    return !!this.get('expired_by_id')
  },

  tagName: function () {
    return this.get('tag_id')
      ? Tag.find({ id: this.get('tag_id') }).then(t => t.get('name'))
      : Promise.resolve()
  },

  // this should always return the membership, regardless of whether the
  // invitation is unused, whether the membership already exists, and whether
  // the tag follow already exists
  // wasMember: whether the person was in the group before accepting. Pass it when they were
  // added to the group just before this call; otherwise it is read from their membership.
  async use (userId, { transacting, wasMember } = {}) {
    const user = await User.find(userId, { transacting })
    const group = await this.group().fetch({ transacting })
    const existingMembership = await GroupMembership.forPair(user, group).fetch({ transacting })
    const membership =
      existingMembership ||
      await user.joinGroup(group, {
        analyticsSource: GroupMembership.JoinSource.EMAIL_INVITE,
        analyticsProperties: {
          invitationId: this.id,
          invitedById: this.get('invited_by_id')
        },
        transacting
      })

    // Assign group role if specified on the invitation
    const groupRoleId = this.get('group_role_id')
    if (groupRoleId) {
      try {
        await MemberGroupRole.forge({
          user_id: userId,
          group_id: this.get('group_id'),
          group_role_id: groupRoleId,
          active: true
        }).save(null, { transacting })
      } catch (err) {
        // Ignore duplicate key errors - user may already have this role
        if (!err.message || !err.message.includes('duplicate key value')) {
          throw err
        }
      }
    }

    // TODO: we are not using this right now, but we could use to invite to a chat room
    if (!this.isUsed() && this.get('tag_id')) {
      try {
        await TagFollow.findOrCreate({
          tagId: this.get('tag_id'),
          userId,
          groupId: this.get('group_id')
        }, { transacting })
      } catch (err) {
        // do nothing if the tag follow already exists
        if (!err.message || !err.message.includes('duplicate key value')) {
          throw err
        }
      }
    }

    if (!this.isUsed()) {
      const usedAt = new Date()
      await this.save({ used_by_id: userId, used_at: usedAt }, { patch: true, transacting })
      track({
        type: EVENT_TYPES.INVITATION_ACCEPTED,
        userId,
        groupIds: [this.get('group_id')],
        object: { type: 'invitation', id: this.id },
        targetUserId: this.get('invited_by_id'),
        occurredAt: usedAt
      })
      if (!(wasMember ?? !!existingMembership)) await notifyInviter(this, userId, { transacting })
    }

    return membership
  },

  expire: function (userId, opts = {}) {
    const { transacting } = opts
    return this.save({ expired_by_id: userId, expired_at: new Date() },
      { patch: true, transacting })
  },

  send: function () {
    return this.ensureLoad(['creator', 'group', 'tag'])
      .then(() => {
        const { creator, group } = this.relations
        const email = this.get('email')

        const data = {
          subject: this.get('subject'),
          message: this.get('message'),
          inviter_avatar_url: creator.get('avatar_url'),
          inviter_name: creator.get('name'),
          inviter_email: creator.get('email'),
          locale: creator.getLocale(),
          group_name: group.get('name'),
          group_avatar_url: group.get('avatar_url'),
          group_url: Frontend.Route.group(group),
          invite_link: Frontend.Route.useInvitation(this.get('token'), email),
          tracking_pixel_url: Analytics.pixelUrl('Invitation', {
            recipient: email,
            group: group.get('name')
          })
        }
        return this.save({
          sent_count: this.get('sent_count') + 1,
          last_sent_at: new Date()
        })
          .then(() => {
            if (this.get('tag_id')) {
              throw new Error('need to re-implement tag invitations')
            } else {
              return Email.sendInvitation(email, data)
            }
          })
      })
  }

}, EnsureLoad), {
  find: (idOrToken, opts) => {
    if (!idOrToken) return Promise.resolve(null)
    const attr = isNaN(Number(idOrToken)) ? 'token' : 'id'
    return Invitation.where(attr, idOrToken).fetch(opts)
  },

  create: async function (opts, { transacting } = {}) {
    let groupRoleId = opts.groupRoleId || null
    if (opts.assignAdministrator && !groupRoleId) {
      await GroupRole.setupSystemRoles(opts.groupId)
      const administrator = await GroupRole.findSystemRole(opts.groupId, 'Administrator')
      groupRoleId = administrator ? administrator.id : null
    }

    return new Invitation({
      invited_by_id: opts.userId,
      group_id: opts.groupId,
      email: opts.email.toLowerCase(),
      tag_id: opts.tagId,
      group_role_id: groupRoleId,
      token: uuidv4(),
      created_at: new Date(),
      subject: opts.subject,
      message: opts.message
    }).save(null, { transacting }).then(invitation => {
      track({
        type: EVENT_TYPES.INVITATION_SENT,
        userId: invitation.get('invited_by_id'),
        groupIds: [invitation.get('group_id')],
        object: { type: 'invitation', id: invitation.id },
        occurredAt: invitation.get('created_at') || new Date()
      })
      return invitation
    })
  },

  createAndSend: function ({ invitation }) {
    return Invitation.find(invitation.id)
      .then(invitation =>
        invitation.send()
      )
  },

  // Member invitations are left to the automatic reminders
  reinviteAll: function (opts) {
    const { groupId } = opts
    return Invitation.where({ group_id: groupId, used_by_id: null, expired_by_id: null })
      .fetchAll({ withRelated: ['creator', 'group', 'tag'] })
      .then(invitations =>
        Promise.map(invitations.models, invitation => invitation.send()))
  },

  /**
   * Send the automatic reminders that are due.
   */
  async resendAllReady () {
    const invitations = await Invitation.query(q => {
      const whereClause = "((sent_count=1 and last_sent_at < now() - interval '4 day') or " +
        "(sent_count=2 and last_sent_at < now() - interval '9 day'))"
      q.whereRaw(whereClause)
      q.whereNull('used_by_id')
      q.whereNull('expired_by_id')
    }).fetchAll({ withRelated: ['creator', 'group', 'tag'] })

    await Promise.map(invitations.models, invitation => invitation.send())
    return invitations.map(invitation => invitation.id)
  }

})
