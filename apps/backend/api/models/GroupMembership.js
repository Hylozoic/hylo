import HasSettings from './mixins/HasSettings'
import { isEmpty } from 'lodash'
import { TYPED_BADGE_VIEW_TYPES } from '@hylo/shared'
import { assistantAgreementRowId } from '../../lib/groupAssistantConsent'
import {
  whereId
} from './group/queryUtils'
import { SENT_FOR_SETTING } from '../../lib/group/digest2/localMorning'

module.exports = bookshelf.Model.extend(Object.assign({
  tableName: 'group_memberships',
  requireFetch: false,
  hasTimestamps: true,

  initialize: function () {
    this.on('saving', function (model, attrs, options) {
      return model.dropRolesOnDeactivate(options)
    })
  },

  /**
   * Saving a membership writes its whole settings object. Keep the digest markers that are in the
   * database, so a save that started before a digest was claimed can't undo the claim.
   */
  format (attrs) {
    if (this.isNew() || !attrs.settings) return attrs
    const markers = Object.values(SENT_FOR_SETTING).map(key => `'${key}', group_memberships.settings->'${key}'`)
    return {
      ...attrs,
      settings: bookshelf.knex.raw(
        `?::jsonb || jsonb_strip_nulls(jsonb_build_object(${markers.join(', ')}))`,
        [JSON.stringify(attrs.settings)]
      )
    }
  },

  /**
   * Delete this member's role assignments on this group when the membership is turned off.
   * Assignments are stored on this membership's group id, so deactivating a space membership
   * leaves roles on the parent group in place.
   */
  async dropRolesOnDeactivate (options = {}) {
    if (!this.hasChanged('active') || this.get('active') !== false) return
    await MemberGroupRole.where({
      user_id: this.get('user_id'),
      group_id: this.get('group_id')
    }).destroy({ require: false, transacting: options.transacting })
  },

  agreements () {
    return this.belongsToMany(Agreement, 'users_groups_agreements', 'group_id', 'agreement_id', 'group_id')
      .through(UserGroupAgreement, 'group_id', 'agreement_id')
      .where({ user_id: this.get('user_id') })
      .withPivot(['accepted'])
  },

  /**
   * Role assignments for this membership. Spaces inherit assignments from the parent group.
   */
  membershipGroupRoles () {
    const groupId = this.get('group_id')
    return this.hasMany(MemberGroupRole, 'user_id', 'user_id')
      .query(q => {
        q.whereIn('group_memberships_group_roles.group_id', function () {
          this.select(bookshelf.knex.raw('COALESCE(parent_id, id)'))
            .from('groups')
            .where('id', groupId)
        })
      })
  },

  group () {
    return this.belongsTo(Group)
  },

  joinQuestionAnswers () {
    return this.hasMany(GroupJoinQuestionAnswer, 'group_id').where({ user_id: this.get('user_id') })
  },

  tagFollows: function () {
    return this.hasMany(TagFollow, 'group_id', 'group_id').where({ user_id: this.get('user_id') })
  },

  user () {
    return this.belongsTo(User)
  },

  async acceptAgreements (transacting) {
    const groupId = this.get('group_id')
    // Spaces inherit parent agreements, so record acceptance against the parent
    const agreementGroupId = await Group.roleScopeId(groupId)
    // The Group Assistant's data-sharing agreement is never accepted along with the others: a member
    // answers it on its own (lib/groupAssistantConsent.js), and may say no and stay in the group
    const assistantAgreementId = await assistantAgreementRowId({ transacting, create: false })
    const allAgreements = await GroupAgreement.where({ group_id: agreementGroupId }).fetchAll({ transacting })
    const groupAgreements = allAgreements.filter(ga => String(ga.get('agreement_id')) !== String(assistantAgreementId))

    // Only set agreementsAcceptedAt if the group actually has agreements
    // This prevents falsely recording acceptance when there's nothing to accept.
    // A group whose only agreement is the assistant's still records it, or the
    // "agreements have changed" prompt would keep coming back after the member answered
    if (allAgreements.length === 0) {
      return
    }

    this.addSetting({ agreementsAcceptedAt: (new Date()).toISOString() })

    for (const ga of groupAgreements) {
      const attrs = { group_id: agreementGroupId, user_id: this.get('user_id'), agreement_id: ga.get('agreement_id') }
      await UserGroupAgreement
        .where(attrs)
        .fetch({ transacting })
        .then(async (uga) => {
          if (uga && !uga.get('accepted')) {
            await uga.save({ accepted: true }, { transacting })
          } else {
            await UserGroupAgreement.forge(attrs).save({}, { transacting })
          }
        })
    }

    // Save the membership to persist the agreementsAcceptedAt setting
    await this.save(null, { transacting })
  },

  /**
   * Record that the member already completed join barriers (agreements and questions).
   * Keeps showJoinForm true so the welcome/purpose modal can still appear.
   */
  async completeJoinBarriers (transacting) {
    await this.acceptAgreements(transacting)
    if (!this.getSetting('joinQuestionsAnsweredAt')) {
      this.addSetting({ joinQuestionsAnsweredAt: new Date().toISOString() })
      await this.save(null, { transacting })
    }
  },

  /** Whether a steward blocked this person from the group. See lib/groupBlocks. */
  isBlocked () {
    return this.hasSetting('blocked')
  },

  async updateAndSave (attrs, { transacting } = {}) {
    for (const key in attrs) {
      if (key === 'settings') {
        this.addSetting(attrs[key])
      } else {
        this.set(key, attrs[key])
      }
    }

    if (!isEmpty(this.changed)) return this.save(null, { transacting })
    return this
  }

}, HasSettings), {
  // Stored as properties.source on group_joined activity events.
  // A join without one is recorded as direct: it happened before sources were labelled, or by an unlabelled path.
  JoinSource: {
    ADMIN_ADD: 'admin_add',
    AUTO_ADD: 'auto_add',
    CREATOR: 'creator',
    EMAIL_INVITE: 'email_invite',
    FUNDING_ROUND: 'funding_round',
    INVITE_LINK: 'invite_link',
    JOIN_REQUEST: 'join_request',
    OPEN: 'open',
    SPACE: 'space',
    TRACK: 'track'
  },

  /**
   * Attribution for a join that a join link or an email invitation let through.
   * The access code wins when both are present, as it does in InvitationService.check.
   * @returns {Promise<{ analyticsSource: string, analyticsProperties?: { invitationId?: string, invitedById?: string } }>}
   */
  async inviteJoinAttribution ({ accessCode, invitationToken } = {}) {
    if (accessCode) return { analyticsSource: GroupMembership.JoinSource.INVITE_LINK }
    const invitation = invitationToken ? await Invitation.find(invitationToken) : null
    return {
      analyticsSource: GroupMembership.JoinSource.EMAIL_INVITE,
      analyticsProperties: {
        invitationId: invitation?.id,
        invitedById: invitation?.get('invited_by_id')
      }
    }
  },

  forPair (userOrId, groupOrId, opts = {}) {
    const userId = userOrId instanceof User ? userOrId.id : userOrId
    const groupId = groupOrId instanceof Group ? groupOrId.id : groupOrId

    if (!userId) {
      throw new Error("Can't call forPair without a user or user id")
    }
    if (!groupId) {
      throw new Error("Can't call forPair without a group or group id")
    }

    return this.forIds(userId, groupId, opts)
  },

  // `usersOrIds` can be a single user or id, a list of either, or null
  forIds (usersOrIds, groupId, opts = {}) {
    const queryRoot = opts.multiple ? this.collection() : this
    return queryRoot.query(q => {
      if (groupId) {
        q.join('groups', 'groups.id', 'group_memberships.group_id')
        whereId(q, groupId, 'groups.id')
      }

      if (usersOrIds) {
        whereId(q, usersOrIds, 'group_memberships.user_id')
      }

      if (!opts.includeInactive) q.where('group_memberships.active', true)
      if (opts.query) opts.query(q)
    })
  },

  /**
   * Merge settings into memberships in the database without reading them first,
   * so concurrent writes to other keys are kept.
   */
  mergeSettings (idOrIds, settings, { transacting } = {}) {
    const query = bookshelf.knex('group_memberships')
      .whereIn('id', Array.isArray(idOrIds) ? idOrIds : [idOrIds])
      .update({ settings: bookshelf.knex.raw('coalesce(settings, \'{}\'::jsonb) || ?::jsonb', [JSON.stringify(settings)]) })
    if (transacting) query.transacting(transacting)
    return query
  },

  /**
   * Which of these people are blocked from a group. A block on a group also covers its spaces.
   * @returns {Promise<string[]>} user ids
   */
  async blockedUserIds (userIds, groupOrId, { transacting } = {}) {
    if (userIds.length === 0) return []
    const groupId = groupOrId instanceof Group ? groupOrId.id : groupOrId
    const query = bookshelf.knex('group_memberships')
      .whereIn('user_id', userIds)
      .whereRaw("settings -> 'blocked' is not null")
      .where(function () {
        this.where('group_id', groupId)
          .orWhere('group_id', bookshelf.knex('groups').where({ id: groupId, type: 'space' }).select('parent_id'))
      })
      .distinct()
      .pluck('user_id')
    if (transacting) query.transacting(transacting)
    return (await query).map(id => String(id))
  },

  async isBlocked (userId, groupOrId, { transacting } = {}) {
    return (await this.blockedUserIds([userId], groupOrId, { transacting })).length > 0
  },

  /**
   * People blocked from a group, latest first. Callers check who may see this.
   * @returns {Promise<Array<{ id: string, person: User, blockedAt: string, blockedBy: User|undefined }>>}
   */
  async blockedMembers (groupId) {
    const rows = await bookshelf.knex('group_memberships')
      .where({ group_id: groupId })
      .whereRaw("settings -> 'blocked' is not null")
      .select('id', 'user_id', bookshelf.knex.raw("settings -> 'blocked' as blocked"))
      .orderByRaw("settings -> 'blocked' ->> 'at' desc")
    if (rows.length === 0) return []

    const userIds = rows.flatMap(row => [row.user_id, row.blocked.byId]).filter(Boolean)
    const users = await User.query(q => q.whereIn('id', userIds)).fetchAll()
    return rows.map(({ id, user_id: userId, blocked }) => ({
      id,
      person: users.get(userId),
      blockedAt: blocked.at,
      blockedBy: users.get(blocked.byId)
    })).filter(({ person }) => person)
  },

  /** Lets a blocked person join again. Doesn't re-add them. */
  async unblock (userId, groupId) {
    return bookshelf.knex('group_memberships')
      .where({ user_id: userId, group_id: groupId })
      .update({ settings: bookshelf.knex.raw("settings - 'blocked'") })
  },

  async hasActiveMembership (userOrId, groupOrId) {
    const gm = await this.forPair(userOrId, groupOrId).fetch()
    return !!gm && gm.get('active')
  },

  async hasResponsibility (userOrId, groupOrId, responsibility, opts = {}) {
    const userId = userOrId instanceof User ? userOrId.id : userOrId
    const groupId = groupOrId instanceof Group ? groupOrId.id : groupOrId
    if (!userId) {
      throw new Error("Can't call forPair without a user or user id")
    }
    if (!groupId) {
      throw new Error("Can't call forPair without a group or group id")
    }
    if (responsibility.length === 0) {
      throw new Error("Can't determine what responsibility is being checked")
    }

    const gm = await this.forPair(userOrId, groupId).fetch(opts)
    const responsibilities = await Responsibility.fetchForUserAndGroupAsStrings(userId, groupId)

    if (!responsibilities.includes(responsibility)) {
      return false
    }
    if (gm) return true

    // Spaces inherit steward access from parent membership
    const roleScopeId = await Group.roleScopeId(groupId)
    if (String(roleScopeId) === String(groupId)) return false
    return this.hasActiveMembership(userOrId, roleScopeId)
  },

  /**
   * Assign the Administrator system role to a member.
   * No-op for spaces — they inherit roles from the parent group.
   */
  async assignAdministratorRole (userId, groupId, { transacting } = {}) {
    const roleScopeId = await Group.roleScopeId(groupId, { transacting })
    if (String(roleScopeId) !== String(groupId)) return

    await GroupRole.setupSystemRoles(groupId, { transacting })
    const administrator = await GroupRole.findSystemRole(groupId, 'Administrator', { transacting })
    if (!administrator) return

    const exists = await MemberGroupRole.where({
      user_id: userId,
      group_id: groupId,
      group_role_id: administrator.id
    }).fetch({ transacting })

    if (!exists) {
      await MemberGroupRole.forge({
        user_id: userId,
        group_id: groupId,
        group_role_id: administrator.id,
        active: true
      }).save(null, { transacting })
    }
  },

  /**
   * Remove the Administrator system role from a member.
   */
  async removeAdministratorRole (userId, groupId, { transacting } = {}) {
    const administrator = await GroupRole.findSystemRole(groupId, 'Administrator', { transacting })
    if (!administrator) return

    await MemberGroupRole.where({
      user_id: userId,
      group_id: groupId,
      group_role_id: administrator.id
    }).destroy({ require: false, transacting })
  },

  /**
   * Remove all group role assignments for a member in a group's role scope.
   */
  async revokeAllGroupRoles (userId, groupId, { transacting } = {}) {
    const roleScopeId = await Group.roleScopeId(groupId)
    await MemberGroupRole.where({
      user_id: userId,
      group_id: roleScopeId
    }).destroy({ require: false, transacting })
  },

  forMember (userOrId) {
    return this.forIds(userOrId, null, { multiple: true })
  },

  async updateLastViewedAt (userOrId, groupOrId) {
    const membership = await GroupMembership.forPair(userOrId, groupOrId).fetch()
    if (membership) {
      membership.addSetting({ lastReadAt: new Date() })
      await membership.save()
      try {
        await GroupMembership.syncBadgeCounts(
          membership.get('group_id'),
          [membership.get('user_id')]
        )
      } catch (err) {
        sails.log.error('syncBadgeCounts failed after updateLastViewedAt:', err)
      }
      return membership.refresh()
    }
    return false
  },

  /**
   * Set membership.new_post_count to the space/group menu badge: unread chats
   * plus 1 per other on-menu typed view that still has unread.
   */
  async syncBadgeCounts (groupId, userIds, { transacting } = {}) {
    if (!groupId) return
    const ids = userIds
      ? userIds.map(id => Number(id)).filter(id => Number.isFinite(id))
      : null
    if (ids && ids.length === 0) return

    const typedTypes = TYPED_BADGE_VIEW_TYPES
    const typedPlaceholders = typedTypes.map(() => '?').join(', ')
    const sql = `
      UPDATE group_memberships AS gm
      SET
        new_post_count = COALESCE(badge.cnt, 0),
        updated_at = NOW()
      FROM (
        SELECT
          gm2.id,
          COALESCE(SUM(
            CASE WHEN gv.type = 'chat' AND gv."order" IS NOT NULL
              THEN COALESCE(gvu.new_post_count, 0) ELSE 0 END
          ), 0)
          + COUNT(*) FILTER (
              WHERE gv.type IN (${typedPlaceholders})
                AND gv."order" IS NOT NULL
                AND COALESCE(gvu.new_post_count, 0) > 0
            ) AS cnt
        FROM group_memberships gm2
        LEFT JOIN group_views gv ON gv.group_id = gm2.group_id
        LEFT JOIN group_views_users gvu
          ON gvu.view_id = gv.id AND gvu.user_id = gm2.user_id
        WHERE gm2.group_id = ?
          AND gm2.active = true
          ${ids ? 'AND gm2.user_id = ANY(?::bigint[])' : ''}
        GROUP BY gm2.id
      ) AS badge
      WHERE gm.id = badge.id
        AND gm.new_post_count IS DISTINCT FROM COALESCE(badge.cnt, 0)
    `
    const bindings = ids
      ? [...typedTypes, groupId, ids]
      : [...typedTypes, groupId]
    const query = bookshelf.knex.raw(sql, bindings)
    await (transacting ? query.transacting(transacting) : query)
  },

  /**
   * Ensures a user is a member of a group
   * Creates membership if it doesn't exist, or reactivates if inactive
   *
   * @param {User|Number} userOrId - User instance or user ID
   * @param {Group|Number} groupOrId - Group instance or group ID
   * @param {Object} [options] - Options
   * @param {Number} [options.role] - Role to assign (defaults to DEFAULT)
   * @param {Boolean} [options.notifyStewards] - false joins a track space without notifying its stewards
   * @param {Object} [options.transacting] - Database transaction
   * @returns {Promise<GroupMembership>} The membership record
   */
  async ensureMembership (userOrId, groupOrId, { assignAdministrator = false, notifyStewards, transacting } = {}) {
    const userId = userOrId instanceof User ? userOrId.id : userOrId
    const groupId = groupOrId instanceof Group ? groupOrId.id : groupOrId

    if (!userId) {
      throw new Error("Can't call ensureMembership without a user or user id")
    }
    if (!groupId) {
      throw new Error("Can't call ensureMembership without a group or group id")
    }

    const existingMembership = await GroupMembership.forPair(userId, groupId, { includeInactive: true }).fetch({ transacting })

    if (existingMembership) {
      if (!existingMembership.get('active')) {
        const group = groupOrId instanceof Group ? groupOrId : await Group.find(groupId, { transacting })
        const memberships = await group.addMembers([userId], { notifyStewards }, { transacting })
        if (assignAdministrator) {
          await GroupMembership.assignAdministratorRole(userId, groupId, { transacting })
        }
        return memberships[0]
      }
      if (assignAdministrator) {
        await GroupMembership.assignAdministratorRole(userId, groupId, { transacting })
      }
      return existingMembership
    }

    const user = userOrId instanceof User ? userOrId : await User.find(userId, { transacting })
    if (!user) {
      throw new Error(`User not found: ${userId}`)
    }

    const group = groupOrId instanceof Group ? groupOrId : await Group.find(groupId, { transacting })
    if (!group) {
      throw new Error(`Group not found: ${groupId}`)
    }

    return user.joinGroup(group, {
      assignAdministrator,
      fromInvitation: true, // This will ensure join questions are still shown
      notifyStewards,
      transacting
    })
  },

  /**
   * Pin a group to the user's global navigation menu
   * Adds it to the bottom of the pinned list
   *
   * @param {User|Number} userOrId - User instance or user ID
   * @param {Group|Number} groupOrId - Group instance or group ID
   * @param {Object} [options] - Options
   * @param {Object} [options.transacting] - Database transaction
   * @returns {Promise<GroupMembership>} The updated membership record
   */
  async pinGroupToNav (userOrId, groupOrId, { transacting } = {}) {
    const userId = userOrId instanceof User ? userOrId.id : userOrId
    const groupId = groupOrId instanceof Group ? groupOrId.id : groupOrId

    if (!userId) {
      throw new Error("Can't call pinGroupToNav without a user or user id")
    }
    if (!groupId) {
      throw new Error("Can't call pinGroupToNav without a group or group id")
    }

    const membership = await GroupMembership.forPair(userId, groupId).fetch({ transacting })
    if (!membership) {
      throw new Error(`Membership not found for user ${userId} and group ${groupId}`)
    }

    // Check if already pinned
    if (membership.get('nav_order') !== null) {
      // Already pinned, no need to do anything
      return membership
    }

    // Find the max nav_order for this user's pinned groups
    const result = await bookshelf.knex('group_memberships')
      .where({ user_id: userId })
      .whereNotNull('nav_order')
      .max('nav_order as max_order')
      .transacting(transacting)
      .first()

    // Set this group's nav_order to max + 1 (or 0 if no pinned groups)
    const maxOrder = result?.max_order
    const newNavOrder = maxOrder !== null && maxOrder !== undefined ? maxOrder + 1 : 0

    await membership.save({ nav_order: newNavOrder }, { patch: true, transacting })

    return membership
  },

  /**
   * Unpin a group from every user's global nav and compact remaining pin order.
   * Spaces do not appear in GlobalNav, so converting a group to a space must drop any pins.
   *
   * @param {Group|Number} groupOrId - Group instance or group ID
   * @param {Object} [options] - Options
   * @param {Object} [options.transacting] - Database transaction
   */
  async unpinGroupFromAllNavs (groupOrId, { transacting } = {}) {
    const groupId = groupOrId instanceof Group ? groupOrId.id : groupOrId

    if (!groupId) {
      throw new Error("Can't call unpinGroupFromAllNavs without a group or group id")
    }

    const pinnedMemberships = await GroupMembership.query(q => {
      q.where({ group_id: groupId })
        .whereNotNull('nav_order')
    }).fetchAll({ transacting })

    for (const membership of pinnedMemberships.models) {
      const userId = membership.get('user_id')
      const currentNavOrder = membership.get('nav_order')

      await bookshelf.knex('group_memberships')
        .where({ user_id: userId })
        .where('nav_order', '>', currentNavOrder)
        .decrement('nav_order', 1)
        .modify(q => { if (transacting) q.transacting(transacting) })

      await membership.save({ nav_order: null }, { patch: true, transacting })
    }
  }
})
