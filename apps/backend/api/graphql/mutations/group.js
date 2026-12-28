import { GraphQLError } from 'graphql'
import { validateGroupTheme } from '@hylo/shared'
import GroupService from '../../services/GroupService'
import InvitationService from '../../services/InvitationService'
import HyloProService from '../../services/HyloProService'
import { joinSpace } from './spaces'
import convertGraphqlData from './convertGraphqlData'
import underlyingDeleteGroupTopic from '../../models/group/deleteGroupTopic'
import {
  publishGroupUpdate,
  publishGroupMembershipUpdate,
  publishGroupRelationshipUpdate
} from '../../../lib/groupSubscriptionPublisher'
import { publishAsync } from '../../../lib/subscriptionUtils'
import { isThemeImportConfigured } from '../../../lib/groupThemeImport'
import { assertPublicUrl } from '../../../lib/safeFetch'
import { requireAllowance } from '../../../lib/metering'
import { startAiJob } from '../../../lib/aiJobs'
import RedisClient from '../../services/RedisClient'
import { joinAsSteward } from '../../../lib/groupBlocks'

// Util function
async function getStewardedGroup (userId, groupId, additionalResponsibility = '', opts = {}) {
  const group = await Group.find(groupId, opts)
  if (!group) {
    throw new GraphQLError('Group not found')
  }

  const isSteward = await GroupMembership.hasResponsibility(userId, group, additionalResponsibility, opts)
  if (!isSteward) {
    throw new GraphQLError("You don't have the right responsibilities for this group")
  }

  return group
}

// Group Mutations

export async function createGroup (userId, data) {
  return Group.create(userId, convertGraphqlData(data))
}

export async function deleteGroup (userId, groupId) {
  await getStewardedGroup(userId, groupId, Responsibility.constants.RESP_ADMINISTRATION)

  await Group.deactivate(groupId)
  return { success: true }
}

export async function deleteGroupTopic (userId, groupTopicId) {
  const groupTopic = await GroupTag.where({ id: groupTopicId }).fetch()

  await getStewardedGroup(userId, groupTopic.get('group_id'), Responsibility.constants.RESP_MANAGE_CONTENT)

  await underlyingDeleteGroupTopic(groupTopic)
  return { success: true }
}

export async function deleteGroupRelationship (userId, parentId, childId, context) {
  const groupRelationship = await GroupRelationship.forPair(parentId, childId).fetch()
  if (!groupRelationship) {
    return { success: true }
  }
  let childGroup, parentGroup
  try {
    childGroup = await getStewardedGroup(userId, groupRelationship.get('child_group_id'), Responsibility.constants.RESP_ADMINISTRATION)
  } catch (e) {}
  try {
    parentGroup = await getStewardedGroup(userId, groupRelationship.get('parent_group_id'), Responsibility.constants.RESP_ADMINISTRATION)
  } catch (e) {}

  if (childGroup || parentGroup) {
    // the logged in user is a steward of one of the groups and so can delete the relationship
    await groupRelationship.save({ active: false })

    // Publish group relationship updates to all members of both groups (non-blocking)
    publishAsync(publishGroupRelationshipUpdate, context, {
      parentGroupId: parentId,
      childGroupId: childId,
      action: 'relationship_removed',
      relationship: null
    })

    return { success: true }
  }
  throw new GraphQLError("You don't have permission to do this")
}

/**
 * Join a group. For Open groups, anyone can join directly.
 * For Restricted or Closed groups, a valid accessCode that grants access, or an
 * invitationToken, is required (pre-approved). A link that does not grant
 * access only lets the person see the group.
 * @param groupId {string} the group to join
 * @param userId {string} the user joining
 * @param questionAnswers {array} answers to join questions
 * @param accessCode {string} optional access code for pre-approved join
 * @param invitationToken {string} optional invitation token for pre-approved join
 * @param acceptAgreements {boolean} if true, record that user has accepted group agreements
 * @param context {object} GraphQL context
 */
export async function joinGroup (groupId, userId, questionAnswers, accessCode, invitationToken, acceptAgreements, context) {
  const user = await User.find(userId)
  if (!user) throw new GraphQLError(`User id ${userId} not found`)
  const group = await Group.find(groupId)
  if (!group) throw new GraphQLError(`Group id ${groupId} not found`)

  // Check if user has a valid invitation for pre-approved join. A space invite
  // also authorizes joining that space's parent group.
  let inviteCheck = null
  if (accessCode || invitationToken) {
    inviteCheck = await InvitationService.check(invitationToken, accessCode)
  }
  const checkedInvitation = inviteCheck?.valid && !accessCode ? await Invitation.find(invitationToken) : null
  const inviteApproves = !!inviteCheck?.valid && (
    (!!accessCode && inviteCheck.grantAccess) ||
    (!accessCode && await InvitationService.preApproves(checkedInvitation, group))
  )
  const inviteIsForThisGroup = inviteApproves && inviteCheck.groupSlug === group.get('slug')
  const inviteIsForChildSpace = inviteApproves && inviteCheck.parentGroupSlug === group.get('slug')
  const hasValidInvitation = inviteIsForThisGroup || inviteIsForChildSpace

  // For non-Open groups, require a valid invitation
  if (group.get('accessibility') !== Group.Accessibility.OPEN && !hasValidInvitation) {
    throw new GraphQLError('You do not have permission to do that')
  }

  // TODO STRIPE: We need to think through how this joinGroup mutation will be impacted by paywall
  // Make sure user is first a member of all prerequisite groups
  const prerequisiteGroups = await group.prerequisiteGroups().fetch()
  await Promise.map(prerequisiteGroups.models, async (prereq) => {
    const isMemberOfPrereq = await GroupMembership.forPair(userId, prereq.id).fetch()
    if (!isMemberOfPrereq) {
      throw new GraphQLError(`You must be a member of group ${prereq.get('name')} first`)
    }
  })

  const wasMember = !!(await GroupMembership.forPair(userId, group.id).fetch())
  const wasSpaceMember = inviteIsForChildSpace && !!(await GroupMembership.forPair(userId, inviteCheck.groupId).fetch())
  const joinAttribution = hasValidInvitation
    ? await GroupMembership.inviteJoinAttribution({ accessCode, invitationToken })
    : { analyticsSource: GroupMembership.JoinSource.OPEN }
  const membership = await user.joinGroup(group, {
    questionAnswers,
    ...joinAttribution
  })
  if (accessCode && inviteCheck?.grantAccess && inviteIsForThisGroup && !wasMember) {
    const link = await GroupInviteLink.findActiveByCode(accessCode)
    if (link && String(link.get('group_id')) === String(group.id)) {
      await GroupInviteLink.recordJoin(link, userId)
    }
  }

  // Record agreement acceptance if user accepted agreements during join flow.
  // Keep showJoinForm true so the Welcome/purpose modal still shows, but mark
  // join questions complete so that modal does not re-ask barriers already done.
  if (acceptAgreements && membership) {
    await membership.completeJoinBarriers()
  }

  // Token invitations can attach a group role (e.g. Host). joinGroup marks invites used by
  // email but does not assign roles — invitation.use() handles role assignment.
  // A space invite also joins that space (view unread rows included via joinSpace).
  // A member invitation is only used here for the group just joined: using it
  // joins its own group, which may need approval.
  if (inviteIsForChildSpace && inviteCheck.groupId) {
    await joinSpace(userId, inviteCheck.groupId, accessCode, invitationToken, { wasMember: wasSpaceMember })
  } else if (invitationToken && hasValidInvitation) {
    const invitation = checkedInvitation || await Invitation.find(invitationToken)
    if (invitation && String(invitation.get('group_id')) === String(group.id)) {
      await invitation.use(userId, { wasMember })
    }
  }

  // Subscription publishing for group joins is handled in the background job Group.afterAddMembers

  return membership
}

export async function createGroupInviteLink (userId, groupId, data) {
  const group = await getStewardedGroup(userId, groupId, Responsibility.constants.RESP_ADMINISTRATION)
  return GroupInviteLink.createForGroup(group.id, {
    userId,
    accessCode: data.accessCode,
    name: data.name,
    grantAccess: data.grantAccess,
    grantedRoleIds: data.grantedRoleIds
  })
}

export async function updateGroupInviteLink (userId, id, data) {
  const link = await GroupInviteLink.where({ id }).fetch({ require: false })
  if (!link || link.get('deleted_at')) throw new GraphQLError('Invite link not found')
  await getStewardedGroup(userId, link.get('group_id'), Responsibility.constants.RESP_ADMINISTRATION)
  return GroupInviteLink.updateLink(link, {
    name: data.name,
    grantAccess: data.grantAccess,
    grantedRoleIds: data.grantedRoleIds
  })
}

export async function deleteGroupInviteLink (userId, id) {
  const link = await GroupInviteLink.where({ id }).fetch({ require: false })
  if (!link || link.get('deleted_at')) throw new GraphQLError('Invite link not found')
  await getStewardedGroup(userId, link.get('group_id'), Responsibility.constants.RESP_ADMINISTRATION)
  await GroupInviteLink.softDelete(link, userId)
  return { success: true }
}

/**
 * As a host, removes member from a group. With block, they also can't join again until unblocked.
 */
export async function removeMember (loggedInUserId, userIdToRemove, groupId, context, { block = false } = {}) {
  const group = await getStewardedGroup(loggedInUserId, groupId, Responsibility.constants.RESP_REMOVE_MEMBERS)
  const memberToRemove = await User.find(userIdToRemove)

  if (block && String(userIdToRemove) === String(loggedInUserId)) throw new GraphQLError("You can't block yourself")

  await GroupService.removeMember(userIdToRemove, groupId, { blockedById: block ? loggedInUserId : null })

  publishAsync(publishGroupMembershipUpdate, context, groupId, {
    group,
    member: memberToRemove,
    action: 'left'
  }, {
    additionalUserIds: [userIdToRemove]
  })

  return group
}

/**
 * Lets a blocked person join the group again. Doesn't re-add them.
 */
export async function unblockMember (loggedInUserId, groupId, personId) {
  const group = await getStewardedGroup(loggedInUserId, groupId, Responsibility.constants.RESP_REMOVE_MEMBERS)
  await GroupMembership.unblock(personId, group.id)
  return group
}

export async function updateGroup (userId, groupId, changes, context) {
  const group = await getStewardedGroup(userId, groupId, Responsibility.constants.RESP_ADMINISTRATION)

  const updatedGroup = await group.update(convertGraphqlData(changes), userId)

  publishAsync(publishGroupUpdate, context, groupId, updatedGroup)

  return updatedGroup
}

/**
 * Group themes are the `groupThemes` Hylo Pro feature: changing a theme and
 * importing one need it now. A theme saved while the group had it keeps showing
 * after it lapses, and can still be removed (as designed views do).
 * Hylo staff (HYLO_ADMINS) can save and import themes without the feature.
 */
async function requireGroupThemes (userId, group) {
  if (await Admin.isSuperAdmin(userId)) return
  return HyloProService.requireProFeature(group, 'groupThemes')
}

/**
 * Saves a group's theme (design tokens) to settings.theme, or clears it when
 * theme is null.
 *
 * Deliberately bypasses updateGroup: convertGraphqlData would snake-case token
 * names ('card-foreground' -> 'card_foreground') and Group.update deep-merges
 * settings, so a removed override would never go away. Here the theme is
 * replaced whole and every other settings key is left alone.
 *
 * Input that the shared sanitizer would change is rejected with the list of
 * problems, so a steward is never told a save worked when parts were dropped.
 * Formatting differences in valid values (e.g. extra whitespace) are not
 * errors; the canonical form is stored.
 */
export async function updateGroupTheme (userId, groupId, theme, context) {
  const group = await getStewardedGroup(userId, groupId, Responsibility.constants.RESP_ADMINISTRATION)

  const { theme: cleanTheme, errors } = validateGroupTheme(theme)
  if (errors.length > 0) {
    throw new GraphQLError(`Invalid theme: ${errors.join('; ')}`)
  }

  // Clearing a theme (null) is always allowed, so a group whose Pro lapsed can go back to the default look
  if (cleanTheme) await requireGroupThemes(userId, group)

  // Update only the theme key in one statement, so a concurrent change to
  // another setting is not overwritten with a stale copy.
  const settingsSql = cleanTheme
    ? bookshelf.knex.raw("jsonb_set(COALESCE(settings, '{}'::jsonb), '{theme}', ?::jsonb)", [JSON.stringify(cleanTheme)])
    : bookshelf.knex.raw("COALESCE(settings, '{}'::jsonb) - 'theme'")
  await bookshelf.knex('groups').where('id', group.id).update({ settings: settingsSql, updated_at: new Date() })

  const updatedGroup = await group.refresh()

  publishAsync(publishGroupUpdate, context, groupId, updatedGroup)

  return updatedGroup
}

// Group to group relationship mutations
export async function inviteGroupToGroup (userId, fromId, toId, type, questionAnswers = [], opts = {}) {
  const toGroup = await Group.find(toId, opts)
  if (!toGroup) {
    throw new GraphQLError('Group not found')
  }

  if (!Object.values(GroupRelationshipInvite.TYPE).includes(type)) {
    throw new GraphQLError('Invalid group relationship type')
  }

  const fromGroup = await getStewardedGroup(userId, fromId, Responsibility.constants.RESP_ADMINISTRATION, opts)

  if (await GroupRelationship.forPair(fromGroup, toGroup).fetch(opts)) {
    throw new GraphQLError('Groups are already related')
  }

  // If current user is an administrator of both the from group and the to group they can automatically join the groups together
  if (await GroupMembership.hasResponsibility(userId, toGroup, Responsibility.constants.RESP_ADMINISTRATION, opts)) {
    if (type === GroupRelationshipInvite.TYPE.ParentToChild) {
      return { success: true, groupRelationship: await fromGroup.addChild(toGroup, opts) }
    } if (type === GroupRelationshipInvite.TYPE.ChildToParent) {
      return { success: true, groupRelationship: await fromGroup.addParent(toGroup, opts) }
    }
  } else {
    const existingInvite = GroupRelationshipInvite.forPair(fromGroup, toGroup).fetch(opts)

    if (existingInvite && existingInvite.status === GroupRelationshipInvite.STATUS.Pending) {
      return { success: false, groupRelationshipInvite: existingInvite }
    }

    // If there's an existing processed invite then let's leave it and create a new one
    // TODO: what if the last one was rejected, do we let them create a new one?
    const invite = await GroupRelationshipInvite.create({
      userId,
      fromGroupId: fromId,
      toGroupId: toId,
      type
    }, opts)

    for (const qa of questionAnswers) {
      await GroupToGroupJoinRequestQuestionAnswer.forge({ join_request_id: invite.id, question_id: qa.questionId, answer: qa.answer }).save({}, opts)
    }
    return { success: true, groupRelationshipInvite: invite }
  }
}

export async function acceptGroupRelationshipInvite (userId, groupRelationshipInviteId, context) {
  const invite = await GroupRelationshipInvite.where({ id: groupRelationshipInviteId }).fetch()
  if (invite) {
    if (await GroupMembership.hasResponsibility(userId, invite.get('to_group_id'), Responsibility.constants.RESP_ADMINISTRATION)) {
      const groupRelationship = await invite.accept(userId)

      if (groupRelationship) {
        publishAsync(publishGroupRelationshipUpdate, context, {
          parentGroupId: invite.get('type') === GroupRelationshipInvite.TYPE.ParentToChild ? invite.get('from_group_id') : invite.get('to_group_id'),
          childGroupId: invite.get('type') === GroupRelationshipInvite.TYPE.ParentToChild ? invite.get('to_group_id') : invite.get('from_group_id'),
          action: 'invite_accepted',
          relationship: groupRelationship
        })
      }

      return { success: !!groupRelationship, groupRelationship }
    } else {
      throw new GraphQLError('You do not have permission to do this')
    }
  } else {
    throw new GraphQLError('Invalid parameters to accept invite')
  }
}

export async function cancelGroupRelationshipInvite (userId, groupRelationshipInviteId) {
  const invite = await GroupRelationshipInvite.where({ id: groupRelationshipInviteId }).fetch()
  if (invite) {
    if (await GroupMembership.hasResponsibility(userId, invite.get('from_group_id'), Responsibility.constants.RESP_ADMINISTRATION)) {
      return { success: await invite.cancel(userId) }
    } else {
      throw new GraphQLError('You do not have permission to do this')
    }
  } else {
    throw new GraphQLError('Invalid parameters to cancel invite')
  }
}

export async function rejectGroupRelationshipInvite (userId, groupRelationshipInviteId) {
  const invite = await GroupRelationshipInvite.where({ id: groupRelationshipInviteId }).fetch()
  if (invite) {
    if (await GroupMembership.hasResponsibility(userId, invite.get('to_group_id'), Responsibility.constants.RESP_ADMINISTRATION)) {
      return { success: await invite.reject(userId) }
    } else {
      throw new GraphQLError('You do not have permission to do this')
    }
  } else {
    throw new GraphQLError('Invalid parameters to reject invite')
  }
}

// API only Group Mutations
export async function addMember (userId, groupId, assignAdministrator = false) {
  const group = await Group.find(groupId)
  if (!group) {
    return { success: false, error: 'Group not found' }
  }

  await joinAsSteward(() =>
    group.addMembers([userId], { assignAdministrator: !!assignAdministrator, analyticsSource: GroupMembership.JoinSource.ADMIN_ADD }, {}))
  return { success: true }
}

export async function invitePeerRelationship (userId, fromGroupId, toGroupId, description = null, opts = {}) {
  if (fromGroupId === toGroupId) {
    throw new GraphQLError('Cannot create peer relationship between the same group')
  }

  const fromGroup = await getStewardedGroup(userId, fromGroupId, Responsibility.constants.RESP_ADMINISTRATION, opts)
  const toGroup = await Group.find(toGroupId, opts)

  if (!toGroup) {
    throw new GraphQLError('Target group not found')
  }

  let relationship

  // Look for existing parent-child or peer to peer
  relationship = await GroupRelationship.forPair(fromGroup, toGroup, false).fetch(opts)
  if (!relationship) {
    // Look for existing child to parent
    relationship = await GroupRelationship.forPair(toGroup, fromGroup, false).fetch(opts)
  }

  if (relationship && relationship.get('active')) {
    throw new GraphQLError('Groups are already related')
  }

  // Check if current user is an administrator of both groups
  const isAdminOfToGroup = await GroupMembership.hasResponsibility(userId, toGroup, Responsibility.constants.RESP_ADMINISTRATION, opts)

  if (isAdminOfToGroup) {
    // If relationship doesn't exist, create it
    if (!relationship) {
      relationship = new GroupRelationship()
    }

    // If relationship already exists (any type) and is not active, make it active and set to be peer to peer
    await relationship.save({
      parent_group_id: fromGroup.id,
      child_group_id: toGroup.id,
      active: true,
      relationship_type: Group.RelationshipType.PEER_TO_PEER,
      description
    }, opts)

    publishAsync(publishGroupRelationshipUpdate, opts, {
      parentGroupId: fromGroup.id,
      childGroupId: toGroup.id,
      action: 'peer_relationship_created',
      relationship
    })

    return { success: true, groupRelationship: relationship }
  } else {
    // Create an invitation
    const existingInvite = await GroupRelationshipInvite.forPair(fromGroup, toGroup).fetch(opts)

    if (existingInvite && existingInvite.get('status') === GroupRelationshipInvite.STATUS.Pending) {
      return { success: false, groupRelationshipInvite: existingInvite }
    }

    const invite = await GroupRelationshipInvite.create({
      userId,
      fromGroupId,
      toGroupId,
      type: GroupRelationshipInvite.TYPE.PeerToPeer,
      message: description
    }, opts)

    return { success: true, groupRelationshipInvite: invite }
  }
}

export async function updatePeerRelationship (userId, relationshipId, description, opts = {}) {
  console.log('🔄 updatePeerRelationship called:', { userId, relationshipId, description })
  const relationship = await GroupRelationship.where({ id: relationshipId, active: true }).fetch(opts)
  if (!relationship) {
    throw new GraphQLError('Relationship not found')
  }

  if (relationship.get('relationship_type') !== Group.RelationshipType.PEER_TO_PEER) {
    throw new GraphQLError('Can only update peer-to-peer relationships')
  }

  // Check that user is an admin of one of the groups
  const parentGroupId = relationship.get('parent_group_id')
  const childGroupId = relationship.get('child_group_id')

  const hasPermissionA = await GroupMembership.hasResponsibility(userId, parentGroupId, Responsibility.constants.RESP_ADMINISTRATION, opts)
  const hasPermissionB = await GroupMembership.hasResponsibility(userId, childGroupId, Responsibility.constants.RESP_ADMINISTRATION, opts)

  if (!hasPermissionA && !hasPermissionB) {
    throw new GraphQLError('You must be an administrator of one of the groups to update this relationship')
  }

  // Update both directions of the peer relationship
  await relationship.save({ description }, opts)

  // Find and update the reciprocal relationship
  const reciprocalRelationship = await GroupRelationship.where({
    parent_group_id: childGroupId,
    child_group_id: parentGroupId,
    relationship_type: Group.RelationshipType.PEER_TO_PEER,
    active: true
  }).fetch(opts)

  if (reciprocalRelationship) {
    await reciprocalRelationship.save({ description }, opts)
  }

  return relationship
}

export async function deletePeerRelationship (userId, relationshipId, opts = {}) {
  console.log('🔄 deletePeerRelationship called:', { userId, relationshipId })
  const relationship = await GroupRelationship.where({ id: relationshipId, active: true }).fetch(opts)
  if (!relationship) {
    throw new GraphQLError('Relationship not found')
  }

  if (relationship.get('relationship_type') !== Group.RelationshipType.PEER_TO_PEER) {
    throw new GraphQLError('Can only delete peer-to-peer relationships')
  }

  // Check that user is an admin of one of the groups
  const parentGroupId = relationship.get('parent_group_id')
  const childGroupId = relationship.get('child_group_id')

  const hasPermissionA = await GroupMembership.hasResponsibility(userId, parentGroupId, Responsibility.constants.RESP_ADMINISTRATION, opts)
  const hasPermissionB = await GroupMembership.hasResponsibility(userId, childGroupId, Responsibility.constants.RESP_ADMINISTRATION, opts)

  if (!hasPermissionA && !hasPermissionB) {
    throw new GraphQLError('You must be an administrator of one of the groups to delete this relationship')
  }

  // Delete the peer relationship
  await relationship.save({ active: false }, opts)

  publishAsync(publishGroupRelationshipUpdate, opts, {
    parentGroupId,
    childGroupId,
    action: 'peer_relationship_removed',
    relationship
  })

  return { success: true }
}

// Each import runs a headless browser and a paid model call
const THEME_IMPORTS_PER_GROUP_PER_HOUR = 20

/**
 * Counts one theme import for a group and reports whether it is within the
 * hourly limit. Fails open if Redis is unavailable.
 */
async function withinThemeImportLimit (groupId) {
  try {
    const redis = RedisClient.create()
    const key = `ratelimit:importGroupTheme:group:${groupId}`
    const count = await redis.incr(key)
    if (count === 1) await redis.expire(key, 60 * 60)
    return count <= THEME_IMPORTS_PER_GROUP_PER_HOUR
  } catch (err) {
    sails.log.error(`withinThemeImportLimit failed: ${err.message}`)
    return true
  }
}

/**
 * Suggests a theme for a group from a website's look. Saves nothing. Reading a
 * site and asking the model takes longer than a web request may, so this
 * checks the request and returns a background job at once (lib/aiJobs.js);
 * the job's result is the suggested color roles, radius, border width and
 * fonts, plus the model's token usage and estimated cost, for the steward to
 * review in the editor (lib/aiJobHandlers/groupThemeImport.js).
 * Requires the Administration responsibility and the groupThemes Pro feature.
 */
export async function importGroupThemeFromUrl (userId, groupId, url, deps = {}) {
  const group = await getStewardedGroup(userId, groupId, Responsibility.constants.RESP_ADMINISTRATION)

  await requireGroupThemes(userId, group)

  if (!(deps.isConfigured || isThemeImportConfigured)()) {
    throw new GraphQLError('Importing a theme from a website is not set up on this server')
  }

  try {
    assertPublicUrl(url)
  } catch (err) {
    throw new GraphQLError('Enter a full web address, starting with http:// or https://')
  }

  if (!(await (deps.withinLimit || withinThemeImportLimit)(group.id))) {
    throw new GraphQLError('This group has imported a lot of themes in the last hour. Please try again later.')
  }

  await requireAllowance(group.id, 'ai_tokens')

  return (deps.startJob || startAiJob)({ kind: 'groupThemeImport', userId, groupId: group.id, input: { url } })
}
