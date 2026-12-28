/* eslint-disable no-unused-expressions */
/* global bookshelf, HyloProSubscription */
import '../../../test/setup'
import factories from '../../../test/setup/factories'
import { joinEventProperties, latestJoinEvent } from '../../../test/setup/helpers'
import {
  addMember,
  createGroup,
  joinGroup,
  updateGroup,
  updateGroupTheme,
  importGroupThemeFromUrl,
  removeMember,
  createGroupInviteLink,
  updateGroupInviteLink,
  deleteGroup,
  deleteGroupTopic,
  invitePeerRelationship,
  updatePeerRelationship,
  deletePeerRelationship,
  acceptGroupRelationshipInvite,
  cancelGroupRelationshipInvite,
  rejectGroupRelationshipInvite
} from './group'
import { addSuggestedSkillToGroup, removeSuggestedSkillFromGroup } from './index'
import { getAiJob, runAiJob, startAiJob } from '../../../lib/aiJobs'
import { runThemeImport } from '../../../lib/aiJobHandlers/groupThemeImport'

describe('mutations/group', () => {
  describe('moderation', () => {
    let user, group

    before(function () {
      user = factories.user()
      group = factories.group()
      return Promise.join(group.save(), user.save())
        .then(() => user.joinGroup(group, { assignAdministrator: true }))
    })

    describe('updateGroup', () => {
      it('rejects if name is blank', () => {
        const data = { name: '   ' }
        return updateGroup(user.id, group.id, data)
          .then(() => expect.fail('should reject'))
          .catch(e => expect(e.message).to.match(/Name cannot be blank/))
      })

      it('rejects if user is not a steward', () => {
        const data = { name: 'whee' }
        return updateGroup('777', group.id, data)
          .then(() => expect.fail('should reject'))
          .catch(e => expect(e.message).to.match(/You don't have the right responsibilities for this group/))
      })
    })

    describe('removeMember', () => {
      it('works', async () => {
        const user2 = await factories.user().save()
        await user2.joinGroup(group, { assignAdministrator: true })
        await removeMember(user.id, user2.id, group.id)

        const membership = await GroupMembership.forPair(user2, group,
          { includeInactive: true }).fetch()
        expect(membership.get('active')).to.be.false

        const roles = await MemberGroupRole.where({ user_id: user2.id, group_id: group.id }).fetchAll()
        expect(roles.length).to.equal(0)
        expect(await GroupMembership.hasResponsibility(user2.id, group, Responsibility.constants.RESP_ADMINISTRATION)).to.be.false
      })
    })

    describe('createGroupInviteLink', () => {
      it('lets an Administrator create another link', async () => {
        const link = await createGroupInviteLink(user.id, group.id, { name: 'Second link', grantAccess: true, accessCode: 'SecondLink' })
        expect(link.get('group_id')).to.equal(group.id)
        expect(link.get('name')).to.equal('Second link')
        expect(link.get('access_code')).to.have.lengthOf(10)
      })

      it('saves role ids on an invite link', async () => {
        const restricted = await factories.group({ accessibility: Group.Accessibility.RESTRICTED }).save()
        await user.joinGroup(restricted, { assignAdministrator: true })
        await GroupRole.setupSystemRoles(restricted.id)
        const hostRole = await GroupRole.findSystemRole(restricted.id, 'Host')
        const link = await createGroupInviteLink(user.id, restricted.id, {
          name: 'Hello link',
          grantAccess: true,
          accessCode: 'RoleLink01',
          grantedRoleIds: [String(hostRole.id)]
        })
        expect(link.grantedRoleIds()).to.deep.equal([Number(hostRole.id)])
        const fresh = await GroupInviteLink.where({ id: link.id }).fetch()
        expect(fresh.grantedRoleIds()).to.deep.equal([Number(hostRole.id)])
      })

      it('lets an Administrator rename a link and turn off grant access on a Restricted group', async () => {
        const restricted = await factories.group({ accessibility: Group.Accessibility.RESTRICTED }).save()
        await user.joinGroup(restricted, { assignAdministrator: true })
        const link = await createGroupInviteLink(user.id, restricted.id, { name: 'Door', grantAccess: true, accessCode: 'UpdateLink' })
        const updated = await updateGroupInviteLink(user.id, link.id, { name: 'Side door', grantAccess: false, grantedRoleIds: [] })
        expect(updated.get('name')).to.equal('Side door')
        expect(updated.get('grant_access')).to.equal(false)
      })

      it('lets an Administrator add another link to a protected Open group', async () => {
        const open = await factories.group({
          accessibility: Group.Accessibility.OPEN,
          visibility: Group.Visibility.PROTECTED
        }).save()
        await user.joinGroup(open, { assignAdministrator: true })
        const link = await createGroupInviteLink(user.id, open.id, { name: 'Second door', grantAccess: true, accessCode: 'OpenProt01' })
        expect(link.get('name')).to.equal('Second door')
        const updated = await updateGroupInviteLink(user.id, link.id, { name: 'Renamed door', grantAccess: true })
        expect(updated.get('name')).to.equal('Renamed door')
      })

      it('lets an Administrator add another link to a hidden Open group', async () => {
        const open = await factories.group({
          accessibility: Group.Accessibility.OPEN,
          visibility: Group.Visibility.HIDDEN
        }).save()
        await user.joinGroup(open, { assignAdministrator: true })
        const link = await createGroupInviteLink(user.id, open.id, { name: 'Side door', grantAccess: true, accessCode: 'OpenHide01' })
        expect(link.get('name')).to.equal('Side door')
      })

      it('does not let a public Open group create another link', async () => {
        const open = await factories.group({
          accessibility: Group.Accessibility.OPEN,
          visibility: Group.Visibility.PUBLIC
        }).save()
        await user.joinGroup(open, { assignAdministrator: true })
        await expect(createGroupInviteLink(user.id, open.id, { grantAccess: true, accessCode: 'OpenPubl01' }))
          .to.be.rejectedWith('Open groups do not have invite links to create')
      })

      it('keeps grant access on for a Closed group', async () => {
        const closed = await factories.group({ accessibility: Group.Accessibility.CLOSED }).save()
        await user.joinGroup(closed, { assignAdministrator: true })
        const link = await createGroupInviteLink(user.id, closed.id, { grantAccess: true, accessCode: 'ClosedLink' })
        const updated = await updateGroupInviteLink(user.id, link.id, { name: '', grantAccess: false })
        expect(updated.get('name')).to.equal(null)
        expect(updated.get('grant_access')).to.equal(true)
      })
    })
  })

  describe('joinGroup', () => {
    it('assigns the invitation group role when joining with an invitation token', async () => {
      const inviter = await factories.user().save()
      const user = await factories.user().save()
      const group = await factories.group().save({ accessibility: Group.Accessibility.RESTRICTED })
      await inviter.joinGroup(group, { assignAdministrator: true })
      await GroupRole.setupSystemRoles(group.id)
      const hostRole = await GroupRole.findSystemRole(group.id, 'Host')

      const invitation = await Invitation.create({
        userId: inviter.id,
        groupId: group.id,
        email: user.get('email'),
        groupRoleId: hostRole.id
      })

      await joinGroup(group.id, user.id, [], null, invitation.get('token'), false, {})

      const memberRole = await MemberGroupRole.where({
        user_id: user.id,
        group_id: group.id,
        group_role_id: hostRole.id,
        active: true
      }).fetch()
      expect(memberRole).to.exist

      const canAddMembers = await GroupMembership.hasResponsibility(
        user.id,
        group,
        Responsibility.constants.RESP_ADD_MEMBERS
      )
      expect(canAddMembers).to.be.true
    })

    it('adds the user to the space after joining the parent with a space invitation', async () => {
      const inviter = await factories.user().save()
      const user = await factories.user().save()
      const parent = await factories.group().save({ accessibility: Group.Accessibility.RESTRICTED })
      const space = await factories.group({ type: 'space', parent_id: parent.id }).save()
      await inviter.joinGroup(parent, { assignAdministrator: true })

      const invitation = await Invitation.create({
        userId: inviter.id,
        groupId: space.id,
        email: user.get('email')
      })

      await joinGroup(parent.id, user.id, [], null, invitation.get('token'), false, {})

      const parentMembership = await GroupMembership.forPair(user, parent).fetch()
      const spaceMembership = await GroupMembership.forPair(user, space).fetch()
      expect(parentMembership).to.exist
      expect(spaceMembership).to.exist

      await invitation.refresh()
      expect(invitation.get('used_by_id')).to.equal(user.id)
    })

    describe('with an email invitation', () => {
      let sponsor

      const memberInvitation = (group, email) =>
        Invitation.create({ userId: sponsor.id, groupId: group.id, email })

      const expectNotJoined = async (user, group) =>
        expect(await GroupMembership.forPair(user, group, { includeInactive: true }).fetch()).to.not.exist

      before(async () => {
        sponsor = await factories.user().save()
      })

      it('pre-approves a Restricted or Closed group', async () => {
        for (const accessibility of [Group.Accessibility.RESTRICTED, Group.Accessibility.CLOSED]) {
          const user = await factories.user().save()
          const group = await factories.group({ accessibility }).save()
          const invitation = await memberInvitation(group, user.get('email'))

          const membership = await joinGroup(group.id, user.id, [], null, invitation.get('token'), false, {})
          expect(membership.get('group_id')).to.equal(group.id)
          await invitation.refresh()
          expect(invitation.get('used_by_id')).to.equal(user.id)
        }
      })

      it('joins an Open group and marks the invitation used', async () => {
        const user = await factories.user().save()
        const group = await factories.group({ accessibility: Group.Accessibility.OPEN }).save()
        const invitation = await memberInvitation(group, 'another-address@member-invite.com')

        const membership = await joinGroup(group.id, user.id, [], null, invitation.get('token'), false, {})
        expect(membership.get('group_id')).to.equal(group.id)
        await invitation.refresh()
        expect(invitation.get('used_by_id')).to.equal(user.id)
      })

      it('never uses it to join its own group while joining another one', async () => {
        const user = await factories.user().save()
        const invitedTo = await factories.group({ accessibility: Group.Accessibility.RESTRICTED }).save()
        const invitation = await memberInvitation(invitedTo, user.get('email'))
        const withJoinLink = await factories.group({ accessibility: Group.Accessibility.RESTRICTED }).save()
        const open = await factories.group({ accessibility: Group.Accessibility.OPEN }).save()

        await joinGroup(withJoinLink.id, user.id, [], withJoinLink.get('access_code'), invitation.get('token'), false, {})
        await joinGroup(open.id, user.id, [], null, invitation.get('token'), false, {})

        expect(await GroupMembership.forPair(user, withJoinLink).fetch()).to.exist
        expect(await GroupMembership.forPair(user, open).fetch()).to.exist
        await expectNotJoined(user, invitedTo)
        await invitation.refresh()
        expect(invitation.get('used_by_id')).to.be.null
      })

      it('lets a space invitation pre-approve its parent', async () => {
        const user = await factories.user().save()
        const parent = await factories.group({ accessibility: Group.Accessibility.RESTRICTED }).save()
        const space = await factories.group({ type: 'space', parent_id: parent.id, accessibility: Group.Accessibility.OPEN }).save()
        const invitation = await memberInvitation(space, user.get('email'))

        const membership = await joinGroup(parent.id, user.id, [], null, invitation.get('token'), false, {})
        expect(membership.get('group_id')).to.equal(parent.id)
        expect(await GroupMembership.forPair(user, space).fetch()).to.exist
      })
    })

    describe('join attribution', () => {
      let inviter, group

      before(async () => {
        inviter = await factories.user().save()
        group = await factories.group().save({ accessibility: Group.Accessibility.OPEN })
        await inviter.joinGroup(group, { assignAdministrator: true })
      })

      it('records open when joining without a code or invitation', async () => {
        const user = await factories.user().save()
        await joinGroup(group.id, user.id, [], null, null, false, {})
        expect(joinEventProperties(await latestJoinEvent(user.id, group.id)).source).to.equal('open')
      })

      it('records invite_link when joining with the access code', async () => {
        const user = await factories.user().save()
        await joinGroup(group.id, user.id, [], group.get('access_code'), null, false, {})
        expect(joinEventProperties(await latestJoinEvent(user.id, group.id)).source).to.equal('invite_link')
      })

      it('records the invitation and inviter when joining with an invitation token', async () => {
        const user = await factories.user().save()
        const invitation = await Invitation.create({ userId: inviter.id, groupId: group.id, email: user.get('email') })
        await joinGroup(group.id, user.id, [], null, invitation.get('token'), false, {})
        const properties = joinEventProperties(await latestJoinEvent(user.id, group.id))
        expect(properties.source).to.equal('email_invite')
        expect(String(properties.invitationId)).to.equal(String(invitation.id))
        expect(String(properties.invitedById)).to.equal(String(inviter.id))
      })
    })
  })

  describe('addMember', () => {
    it('records admin_add as the join source', async () => {
      const user = await factories.user().save()
      const group = await factories.group().save()
      const result = await addMember(user.id, group.id)
      expect(result.success).to.be.true
      expect(joinEventProperties(await latestJoinEvent(user.id, group.id)).source).to.equal('admin_add')
    })
  })

  describe('createGroup', () => {
    let user, starterGroup

    before(async () => {
      starterGroup = await factories.group().save({ slug: 'starter-posts', access_code: 'aasdfkjh3##Sasdfsdfedss', accessibility: Group.Accessibility.OPEN })
      const starterPost = await factories.post().save()
      await starterGroup.posts().attach(starterPost.id)
      user = await factories.user().save()
      await starterGroup.addMembers([user])
    })

    it('setups up the new administrator membership correctly', async () => {
      const group = await createGroup(user.id, {
        name: 'Foo',
        slug: 'foob',
        description: 'Here be foo'
      })

      const membership = await group.memberships().fetchOne()

      expect(group).to.exist
      expect(group.get('slug')).to.equal('foob')
      expect(membership).to.exist
      // TODO: improve this test
      const hasAdministration = await GroupMembership.hasResponsibility(user.id, group, Responsibility.constants.RESP_ADMINISTRATION)
      expect(hasAdministration).to.be.true
      expect(joinEventProperties(await latestJoinEvent(user.id, group.id)).source).to.equal('creator')

      const chatView = await GroupView.where({ group_id: group.id, type: GroupView.Type.CHAT }).fetch()
      expect(chatView).to.exist
    })

    it('does not turn on project posts for a new group, and will not add them later', async () => {
      const group = await createGroup(user.id, {
        name: 'No Project Option',
        slug: `noproj-${Date.now()}`,
        accepted_post_types: ['discussion', 'project', 'task']
      })
      expect((await Group.find(group.id)).get('accepted_post_types')).to.deep.equal(['discussion', 'task'])

      await updateGroup(user.id, group.id, { acceptedPostTypes: ['discussion', 'project', 'task'] })
      expect((await Group.find(group.id)).get('accepted_post_types')).to.deep.equal(['discussion', 'task'])
    })

    it('keeps project posts on a group that already accepts them', async () => {
      const legacy = await factories.group({ accepted_post_types: JSON.stringify(['discussion', 'project']) }).save()
      await GroupRole.setupSystemRoles(legacy.id)
      await legacy.addMembers([user], { assignAdministrator: true })
      await updateGroup(user.id, legacy.id, { acceptedPostTypes: ['discussion', 'project', 'event'] })
      expect((await Group.find(legacy.id)).get('accepted_post_types')).to.deep.equal(['discussion', 'project', 'event'])
    })

    it('creates inside a parent group if user can moderate the parent or parent is open', () => {
      const childGroup = { name: 'goose', slug: 'goose', parent_ids: [starterGroup.id] }
      return createGroup(user.id, childGroup)
        .then(async (group) => {
          expect(group).to.exist
          expect(Number((await group.parentGroups().fetch()).length)).to.equal(1)

          const newChildGroup = { name: 'gander', slug: 'gander', parent_ids: [group.id] }
          createGroup(user.id, newChildGroup).then(async (g2) => {
            expect(g2).to.exist
            expect(Number((await g2.parentGroups().fetch()).length)).to.equal(1)
          })
        })
    })
  })

  describe('deleteGroupTopic', () => {
    let user, group

    before(function () {
      user = factories.user()
      group = factories.group()
      return Promise.join(group.save(), user.save())
        .then(() => user.joinGroup(group, { assignAdministrator: true }))
    })

    it('deletes the topic', async () => {
      const topic = await factories.tag().save()
      const groupTopic = await GroupTag.create({
        group_id: group.id,
        tag_id: topic.id
      })
      await deleteGroupTopic(user.id, groupTopic.id)
      const searched = await GroupTag.where({ id: groupTopic.id }).fetch()
      expect(searched).not.to.exist
    })
  })

  describe('deleteGroup', () => {
    let user, group

    before(async () => {
      user = await factories.user().save()
      group = await factories.group().save()
      await user.joinGroup(group, { assignAdministrator: true })
    })

    it('makes the group inactive', async () => {
      await deleteGroup(user.id, group.id)

      const foundGroup = await Group.find(group.id)
      expect(foundGroup.get('active')).to.be.false
    })
  })

  describe('peer-to-peer relationships', () => {
    let adminUser, memberUser, fromGroup, toGroup, otherGroup

    before(async () => {
      // Clean up any existing relationships that might be left over from previous test runs
      await bookshelf.knex('group_relationships').where('id', '>', 0).del()
      await bookshelf.knex('group_relationship_invites').where('id', '>', 0).del()

      adminUser = await factories.user().save()
      memberUser = await factories.user().save()
      fromGroup = await factories.group().save()
      toGroup = await factories.group().save()
      otherGroup = await factories.group().save()

      // Make adminUser an administrator of both fromGroup and toGroup
      await adminUser.joinGroup(fromGroup, { assignAdministrator: true })
      await adminUser.joinGroup(toGroup, { assignAdministrator: true })

      // Make memberUser a regular member of fromGroup only
      await memberUser.joinGroup(fromGroup, { assignAdministrator: false })
    })

    beforeEach(async () => {
      await bookshelf.knex('group_relationships').where('id', '>', 0).del()
      await bookshelf.knex('group_relationship_invites').where('id', '>', 0).del()
    })

    describe('invitePeerRelationship', () => {
      it('creates direct relationship when user is admin of both groups', async () => {
        const result = await invitePeerRelationship(adminUser.id, fromGroup.id, toGroup.id, 'Alliance partnership')

        expect(result.success).to.be.true
        expect(result.groupRelationship).to.exist
        expect(result.groupRelationship.get('parent_group_id')).to.equal(fromGroup.id)
        expect(result.groupRelationship.get('child_group_id')).to.equal(toGroup.id)
        expect(result.groupRelationship.get('relationship_type')).to.equal(Group.RelationshipType.PEER_TO_PEER)
        expect(result.groupRelationship.get('description')).to.equal('Alliance partnership')
        expect(result.groupRelationship.get('active')).to.be.true
      })

      it('creates invitation when user is admin of only one group', async () => {
        const result = await invitePeerRelationship(adminUser.id, fromGroup.id, otherGroup.id, 'Partnership request')

        expect(result.success).to.be.true
        expect(result.groupRelationshipInvite).to.exist
        expect(result.groupRelationshipInvite.get('from_group_id')).to.equal(fromGroup.id)
        expect(result.groupRelationshipInvite.get('to_group_id')).to.equal(otherGroup.id)
        expect(result.groupRelationshipInvite.get('type')).to.equal(GroupRelationshipInvite.TYPE.PeerToPeer)
        expect(result.groupRelationshipInvite.get('message')).to.equal('Partnership request')
        expect(result.groupRelationshipInvite.get('status')).to.equal(GroupRelationshipInvite.STATUS.Pending)
      })

      it('rejects when trying to create relationship with same group', async () => {
        try {
          await invitePeerRelationship(adminUser.id, fromGroup.id, fromGroup.id)
          expect.fail('should have thrown an error')
        } catch (error) {
          expect(error.message).to.match(/Cannot create peer relationship between the same group/)
        }
      })

      it('rejects when user is not an admin of the from group', async () => {
        try {
          await invitePeerRelationship(memberUser.id, fromGroup.id, otherGroup.id)
          expect.fail('should have thrown an error')
        } catch (error) {
          expect(error.message).to.match(/You don't have the right responsibilities for this group/)
        }
      })

      it('rejects when target group does not exist', async () => {
        try {
          await invitePeerRelationship(adminUser.id, fromGroup.id, 99999)
          expect.fail('should have thrown an error')
        } catch (error) {
          expect(error.message).to.match(/Target group not found/)
        }
      })

      it('rejects when groups are already related', async () => {
        // First create a parent-child relationship
        await GroupRelationship.forge({
          parent_group_id: fromGroup.id,
          child_group_id: otherGroup.id,
          relationship_type: Group.RelationshipType.PARENT_CHILD,
          active: true
        }).save()

        try {
          await invitePeerRelationship(adminUser.id, fromGroup.id, otherGroup.id)
          expect.fail('should have thrown an error')
        } catch (error) {
          expect(error.message).to.match(/Groups are already related/)
        }

        // Clean up
        await GroupRelationship.where({
          parent_group_id: fromGroup.id,
          child_group_id: otherGroup.id
        }).destroy()
      })

      it('returns existing pending invite if one exists', async () => {
        // Create a pending invite
        const existingInvite = await GroupRelationshipInvite.create({
          userId: adminUser.id,
          fromGroupId: fromGroup.id,
          toGroupId: otherGroup.id,
          type: GroupRelationshipInvite.TYPE.PeerToPeer,
          message: 'Existing invite'
        })

        const result = await invitePeerRelationship(adminUser.id, fromGroup.id, otherGroup.id)

        expect(result.success).to.be.false
        expect(result.groupRelationshipInvite).to.exist
        expect(result.groupRelationshipInvite.get('from_group_id')).to.equal(existingInvite.get('from_group_id'))
        expect(result.groupRelationshipInvite.get('to_group_id')).to.equal(existingInvite.get('to_group_id'))
        expect(result.groupRelationshipInvite.get('status')).to.equal(GroupRelationshipInvite.STATUS.Pending)

        // Clean up
        await existingInvite.destroy()
      })
    })

    describe('updatePeerRelationship', () => {
      let peerRelationship

      beforeEach(async () => {
        // Create a peer relationship for testing
        peerRelationship = await GroupRelationship.forge({
          parent_group_id: fromGroup.id,
          child_group_id: toGroup.id,
          relationship_type: Group.RelationshipType.PEER_TO_PEER,
          description: 'Original description',
          active: true
        }).save()
      })

      afterEach(async () => {
        // Clean up
        if (peerRelationship) {
          await peerRelationship.destroy()
        }
      })

      it('updates description when user is admin of parent group', async () => {
        const updatedRelationship = await updatePeerRelationship(
          adminUser.id,
          peerRelationship.id,
          'Updated alliance description'
        )

        expect(updatedRelationship.get('description')).to.equal('Updated alliance description')
      })

      it('updates description when user is admin of child group', async () => {
        const updatedRelationship = await updatePeerRelationship(
          adminUser.id,
          peerRelationship.id,
          'Partnership updated'
        )

        expect(updatedRelationship.get('description')).to.equal('Partnership updated')
      })

      it('rejects when user is not admin of either group', async () => {
        try {
          await updatePeerRelationship(memberUser.id, peerRelationship.id, 'Unauthorized update')
          expect.fail('should have thrown an error')
        } catch (error) {
          expect(error.message).to.match(/You must be an administrator of one of the groups/)
        }
      })

      it('rejects when relationship does not exist', async () => {
        try {
          await updatePeerRelationship(adminUser.id, 99999, 'Non-existent relationship')
          expect.fail('should have thrown an error')
        } catch (error) {
          expect(error.message).to.match(/Relationship not found/)
        }
      })

      it('rejects when trying to update non-peer relationship', async () => {
        // Create a parent-child relationship
        const parentChildRelationship = await GroupRelationship.forge({
          parent_group_id: fromGroup.id,
          child_group_id: otherGroup.id,
          relationship_type: Group.RelationshipType.PARENT_CHILD,
          active: true
        }).save()

        try {
          await updatePeerRelationship(adminUser.id, parentChildRelationship.id, 'Should fail')
          expect.fail('should have thrown an error')
        } catch (error) {
          expect(error.message).to.match(/Can only update peer-to-peer relationships/)
        }

        // Clean up
        await parentChildRelationship.destroy()
      })
    })

    describe('deletePeerRelationship', () => {
      let peerRelationship

      beforeEach(async () => {
        // Create a peer relationship for testing
        peerRelationship = await GroupRelationship.forge({
          parent_group_id: fromGroup.id,
          child_group_id: toGroup.id,
          relationship_type: Group.RelationshipType.PEER_TO_PEER,
          description: 'To be deleted',
          active: true
        }).save()
      })

      it('deletes relationship when user is admin of parent group', async () => {
        const result = await deletePeerRelationship(adminUser.id, peerRelationship.id)

        expect(result.success).to.be.true

        // Verify relationship is deactivated
        await peerRelationship.refresh()
        expect(peerRelationship.get('active')).to.be.false
      })

      it('deletes relationship when user is admin of child group', async () => {
        const result = await deletePeerRelationship(adminUser.id, peerRelationship.id)

        expect(result.success).to.be.true

        // Verify relationship is deactivated
        await peerRelationship.refresh()
        expect(peerRelationship.get('active')).to.be.false
      })

      it('rejects when user is not admin of either group', async () => {
        try {
          await deletePeerRelationship(memberUser.id, peerRelationship.id)
          expect.fail('should have thrown an error')
        } catch (error) {
          expect(error.message).to.match(/You must be an administrator of one of the groups/)
        }
      })

      it('rejects when relationship does not exist', async () => {
        try {
          await deletePeerRelationship(adminUser.id, 99999)
          expect.fail('should have thrown an error')
        } catch (error) {
          expect(error.message).to.match(/Relationship not found/)
        }
      })

      it('rejects when trying to delete non-peer relationship', async () => {
        // Create a parent-child relationship
        const parentChildRelationship = await GroupRelationship.forge({
          parent_group_id: fromGroup.id,
          child_group_id: otherGroup.id,
          relationship_type: Group.RelationshipType.PARENT_CHILD,
          active: true
        }).save()

        try {
          await deletePeerRelationship(adminUser.id, parentChildRelationship.id)
          expect.fail('should have thrown an error')
        } catch (error) {
          expect(error.message).to.match(/Can only delete peer-to-peer relationships/)
        }

        // Clean up
        await parentChildRelationship.destroy()
      })

      it('rejects when relationship is already inactive', async () => {
        // Deactivate the relationship first
        await peerRelationship.save({ active: false })

        try {
          await deletePeerRelationship(adminUser.id, peerRelationship.id)
          expect.fail('should have thrown an error')
        } catch (error) {
          expect(error.message).to.match(/Relationship not found/)
        }
      })
    })
  })

  describe('updateGroupTheme', () => {
    let admin, member, group

    const savedSettings = async () => (await Group.find(group.id)).get('settings')

    before(async () => {
      admin = await factories.user().save()
      member = await factories.user().save()
      group = await factories.group().save()
      await admin.joinGroup(group, { assignAdministrator: true })
      await member.joinGroup(group)
    })

    // Themes are a Hylo Pro feature; most tests run with Pro and the ones about the gate remove it
    const grantPro = () => HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active' }).save()
    const removePro = () => bookshelf.knex('hylo_pro_subscriptions').where('group_id', group.id).del()

    beforeEach(async () => {
      await removePro()
      await grantPro()
    })

    beforeEach(() => bookshelf.knex('groups').where('id', group.id)
      .update({ settings: JSON.stringify({ allow_group_invites: true, show_welcome_page: false }) }))

    it('saves a theme without changing token names or other settings', async () => {
      const theme = {
        light: { background: '150 22% 86%', 'card-foreground': '160 28% 11%' },
        dark: { background: '160 18% 12%' },
        radius: 'xl'
      }
      const updated = await updateGroupTheme(admin.id, group.id, theme)

      expect(updated.get('settings').theme).to.deep.equal(theme)
      const settings = await savedSettings()
      expect(settings.theme).to.deep.equal(theme)
      expect(settings.allow_group_invites).to.equal(true)
      expect(settings.show_welcome_page).to.equal(false)
    })

    it('replaces the theme whole, so removed overrides are gone', async () => {
      await updateGroupTheme(admin.id, group.id, {
        light: { background: '150 22% 86%', accent: '43 74% 49%' },
        dark: { background: '160 18% 12%' },
        radius: 'xl'
      })
      await updateGroupTheme(admin.id, group.id, { light: { background: '10 20% 30%' } })

      const settings = await savedSettings()
      expect(settings.theme).to.deep.equal({ light: { background: '10 20% 30%' } })
      expect(settings.allow_group_invites).to.equal(true)
    })

    it('clears the theme with null and leaves other settings alone', async () => {
      await updateGroupTheme(admin.id, group.id, { light: { background: '150 22% 86%' } })
      const updated = await updateGroupTheme(admin.id, group.id, null)

      expect(updated.get('settings')).to.not.have.property('theme')
      const settings = await savedSettings()
      expect(settings).to.not.have.property('theme')
      expect(settings).to.deep.equal({ allow_group_invites: true, show_welcome_page: false })
    })

    it('stores valid values in canonical form', async () => {
      await updateGroupTheme(admin.id, group.id, { light: { background: ' 150  22%  86% ' } })
      expect((await savedSettings()).theme).to.deep.equal({ light: { background: '150 22% 86%' } })
    })

    it('rejects a member without the Administration responsibility', async () => {
      await expect(updateGroupTheme(member.id, group.id, { light: { background: '150 22% 86%' } }))
        .to.be.rejectedWith(/You don't have the right responsibilities for this group/)
      await expect(updateGroupTheme(member.id, group.id, null))
        .to.be.rejectedWith(/You don't have the right responsibilities for this group/)
      expect(await savedSettings()).to.not.have.property('theme')
    })

    it('rejects an unknown token', async () => {
      await expect(updateGroupTheme(admin.id, group.id, { light: { background: '150 22% 86%', 'not-a-token': '1 2% 3%' } }))
        .to.be.rejectedWith(/Invalid theme: Unknown token "not-a-token" in light/)
      expect(await savedSettings()).to.not.have.property('theme')
    })

    it('rejects a value that is not an HSL triple', async () => {
      for (const value of ['red', '#ff0000', '150 22% 86%; background: url(x)', '400 22% 86%', 12]) {
        await expect(updateGroupTheme(admin.id, group.id, { dark: { card: value } }))
          .to.be.rejectedWith(/Invalid theme: Invalid value for dark.card/)
      }
      expect(await savedSettings()).to.not.have.property('theme')
    })

    it('rejects an unknown radius', async () => {
      await expect(updateGroupTheme(admin.id, group.id, { radius: '9999px' }))
        .to.be.rejectedWith(/Invalid theme: Unknown radius "9999px"/)
      await expect(updateGroupTheme(admin.id, group.id, { radius: 'toString' }))
        .to.be.rejectedWith(/Invalid theme: Unknown radius/)
    })

    it('stores a border width and rejects an unknown one', async () => {
      await updateGroupTheme(admin.id, group.id, { borderWidth: 'thick' })
      expect((await savedSettings()).theme).to.deep.equal({ borderWidth: 'thick' })
      await expect(updateGroupTheme(admin.id, group.id, { borderWidth: '5px' }))
        .to.be.rejectedWith(/Invalid theme: Unknown borderWidth "5px"/)
    })

    it('stores fonts and rejects names that are not plain family names', async () => {
      await updateGroupTheme(admin.id, group.id, { fontBody: 'Inter', fontHeading: 'Playfair Display' })
      expect((await savedSettings()).theme).to.deep.equal({ fontBody: 'Inter', fontHeading: 'Playfair Display' })
      await expect(updateGroupTheme(admin.id, group.id, { fontBody: "Inter'; color: red" }))
        .to.be.rejectedWith(/Invalid theme: Invalid fontBody/)
    })

    describe('without the groupThemes Pro feature', () => {
      const theme = { light: { background: '150 22% 86%' } }

      it('refuses to save a theme', async () => {
        await removePro()
        await expect(updateGroupTheme(admin.id, group.id, theme)).to.be.rejectedWith(/part of Hylo Pro/)
        expect(await savedSettings()).to.not.have.property('theme')
      })

      it('keeps a theme saved while the group had Pro, and still lets it be cleared', async () => {
        await updateGroupTheme(admin.id, group.id, theme)
        await removePro()
        expect((await savedSettings()).theme).to.deep.equal(theme)

        await expect(updateGroupTheme(admin.id, group.id, { light: { background: '1 2% 3%' } }))
          .to.be.rejectedWith(/part of Hylo Pro/)
        expect((await savedSettings()).theme).to.deep.equal(theme)

        await updateGroupTheme(admin.id, group.id, null)
        expect(await savedSettings()).to.not.have.property('theme')
      })

      it('keeps a lapsed group\'s theme and lets it be removed, but refuses changes and imports', async () => {
        await updateGroupTheme(admin.id, group.id, theme)
        await removePro()
        await HyloProSubscription.forge({
          group_id: group.id, source: 'stripe', status: 'canceled', stripe_subscription_id: 'sub_theme_lapsed', ended_at: new Date(Date.now() - 86400000)
        }).save()
        expect(await group.proState()).to.equal('lapsed')
        expect((await savedSettings()).theme).to.deep.equal(theme)

        const error = await updateGroupTheme(admin.id, group.id, { light: { background: '1 2% 3%' } }).catch(err => err)
        expect(error.extensions).to.deep.include({ code: 'HYLO_PRO_REQUIRED', feature: 'groupThemes' })
        expect((await savedSettings()).theme).to.deep.equal(theme)
        await expect(importGroupThemeFromUrl(admin.id, group.id, 'https://example.org', {
          isConfigured: () => true, withinLimit: async () => true, startJob: async () => { throw new Error('no job should start') }
        })).to.be.rejectedWith(/part of Hylo Pro/)

        await updateGroupTheme(admin.id, group.id, null)
        expect(await savedSettings()).to.not.have.property('theme')
      })

      it('keeps a refunded group\'s theme (hidden on the web) and lets it be removed, but refuses changes', async () => {
        await updateGroupTheme(admin.id, group.id, theme)
        await removePro()
        await HyloProSubscription.forge({
          group_id: group.id,
          source: 'stripe',
          status: 'canceled',
          stripe_subscription_id: 'sub_theme_refunded',
          ended_at: new Date(Date.now() - 86400000),
          refunded_at: new Date(Date.now() - 86400000)
        }).save()
        expect(await group.proState()).to.equal('refunded')
        expect((await savedSettings()).theme).to.deep.equal(theme)

        const error = await updateGroupTheme(admin.id, group.id, { light: { background: '1 2% 3%' } }).catch(err => err)
        expect(error.extensions).to.deep.include({ code: 'HYLO_PRO_REQUIRED', feature: 'groupThemes' })
        expect((await savedSettings()).theme).to.deep.equal(theme)

        await updateGroupTheme(admin.id, group.id, null)
        expect(await savedSettings()).to.not.have.property('theme')
      })

      it('still lets a group in its payment grace period save a theme', async () => {
        await removePro()
        await HyloProSubscription.forge({
          group_id: group.id,
          source: 'stripe',
          status: 'past_due',
          stripe_subscription_id: 'sub_theme_grace',
          current_period_start: new Date(Date.now() - 86400000),
          current_period_end: new Date('2099-01-01T00:00:00Z')
        }).save()
        expect(await group.proState()).to.equal('grace')
        await updateGroupTheme(admin.id, group.id, theme)
        expect((await savedSettings()).theme).to.deep.equal(theme)
      })

      it('still lets a group whose subscription is set to cancel save a theme', async () => {
        await removePro()
        await HyloProSubscription.forge({
          group_id: group.id,
          source: 'stripe',
          status: 'active',
          stripe_subscription_id: 'sub_theme_cancelling',
          cancel_at_period_end: true,
          current_period_start: new Date(Date.now() - 86400000),
          current_period_end: new Date('2099-01-01T00:00:00Z')
        }).save()
        expect(await group.proState()).to.equal('cancelled')
        await updateGroupTheme(admin.id, group.id, theme)
        expect((await savedSettings()).theme).to.deep.equal(theme)
      })

      it('refuses to import a theme, before doing any work', async () => {
        await removePro()
        let called = false
        await expect(importGroupThemeFromUrl(admin.id, group.id, 'https://example.org', {
          isConfigured: () => true,
          withinLimit: async () => true,
          startJob: async () => { called = true }
        })).to.be.rejectedWith(/part of Hylo Pro/)
        expect(called).to.equal(false)
      })

      it('does not accept an expired grant', async () => {
        await removePro()
        await HyloProSubscription.forge({
          group_id: group.id, source: 'manual', status: 'active', expires_at: new Date(Date.now() - 86400000)
        }).save()
        await expect(updateGroupTheme(admin.id, group.id, theme)).to.be.rejectedWith(/part of Hylo Pro/)
      })

      it('refuses a Pro plan that leaves out groupThemes, with the feature error code', async () => {
        await removePro()
        await HyloProSubscription.forge({
          group_id: group.id, source: 'manual', status: 'active', features: { groupThemes: false }
        }).save()
        const error = await updateGroupTheme(admin.id, group.id, theme).catch(err => err)
        expect(error.extensions).to.deep.include({ code: 'HYLO_PRO_FEATURE_REQUIRED', feature: 'groupThemes' })
        expect(await savedSettings()).to.not.have.property('theme')
        await expect(importGroupThemeFromUrl(admin.id, group.id, 'https://example.org', {
          isConfigured: () => true, withinLimit: async () => true, startJob: async () => { throw new Error('no job should start') }
        })).to.be.rejectedWith(/doesn't include groupThemes/)
      })

      describe('for Hylo staff', () => {
        let staff, oldAdmins

        before(async () => {
          staff = await factories.user().save()
          await staff.joinGroup(group, { assignAdministrator: true })
          oldAdmins = process.env.HYLO_ADMINS
          process.env.HYLO_ADMINS = String(staff.id)
        })

        after(() => {
          if (oldAdmins === undefined) delete process.env.HYLO_ADMINS
          else process.env.HYLO_ADMINS = oldAdmins
        })

        it('lets staff save and import a theme on a group without Pro', async () => {
          await removePro()
          await updateGroupTheme(staff.id, group.id, theme)
          expect((await savedSettings()).theme).to.deep.equal(theme)

          const suggestion = { roles: { light: {}, dark: {} } }
          const queued = []
          const job = await importGroupThemeFromUrl(staff.id, group.id, 'https://example.org', {
            isConfigured: () => true,
            withinLimit: async () => true,
            startJob: input => startAiJob(input, { enqueue: async data => { queued.push(data) } })
          })
          expect(job.status).to.equal('pending')
          await runAiJob(queued[0], { handlers: { groupThemeImport: (input, context) => runThemeImport(input, context, { importTheme: async () => suggestion }) } })
          expect((await getAiJob({ userId: staff.id, id: job.id })).result).to.deep.equal(suggestion)
        })

        it('still refuses a non-staff steward, who can only remove the staff-saved theme', async () => {
          await removePro()
          await updateGroupTheme(staff.id, group.id, theme)

          const error = await updateGroupTheme(admin.id, group.id, { light: { background: '1 2% 3%' } }).catch(err => err)
          expect(error.extensions).to.deep.include({ code: 'HYLO_PRO_REQUIRED', feature: 'groupThemes' })
          expect((await savedSettings()).theme).to.deep.equal(theme)

          await updateGroupTheme(admin.id, group.id, null)
          expect(await savedSettings()).to.not.have.property('theme')
        })

        it('still needs the Administration responsibility', async () => {
          await removePro()
          const outsider = await factories.user().save()
          process.env.HYLO_ADMINS = `${staff.id},${outsider.id}`
          try {
            await expect(updateGroupTheme(outsider.id, group.id, theme)).to.be.rejectedWith(/right responsibilities/)
          } finally {
            process.env.HYLO_ADMINS = String(staff.id)
          }
        })
      })
    })

    describe('importGroupThemeFromUrl', () => {
      const suggestion = { roles: { light: {}, dark: {} }, usage: { model: 'claude-x', inputTokens: 10, outputTokens: 5 } }
      let queued, imported
      const deps = overrides => ({
        isConfigured: () => true,
        withinLimit: async () => true,
        startJob: input => startAiJob(input, { enqueue: async data => { queued.push(data) } }),
        ...overrides
      })
      // Runs the queued import as the worker would, with the browser and model replaced
      const runQueued = (importTheme = async url => { imported.push(url); return suggestion }) =>
        runAiJob(queued[queued.length - 1], { handlers: { groupThemeImport: (input, context) => runThemeImport(input, context, { importTheme }) } })

      beforeEach(async () => {
        queued = []
        imported = []
        await bookshelf.knex('usage_events').where('group_id', group.id).del()
      })

      it('returns a pending job at once, without reading the site', async () => {
        const job = await importGroupThemeFromUrl(admin.id, group.id, 'https://example.org', deps())
        expect(job).to.deep.include({ kind: 'groupThemeImport', status: 'pending', result: null })
        expect(queued).to.have.length(1)
        expect(queued[0]).to.deep.include({ jobId: job.id, kind: 'groupThemeImport', groupId: String(group.id), input: { url: 'https://example.org' } })
        expect(imported).to.have.length(0)
      })

      it('gives the suggestion to the steward once the job has run, records its usage once, and saves nothing', async () => {
        const job = await importGroupThemeFromUrl(admin.id, group.id, 'https://example.org', deps())
        await runQueued()
        expect(imported).to.deep.equal(['https://example.org'])
        expect(await getAiJob({ userId: admin.id, id: job.id })).to.deep.include({ status: 'done', result: suggestion })
        expect(await getAiJob({ userId: member.id, id: job.id })).to.be.null
        expect(await savedSettings()).to.not.have.property('theme')
        await runQueued()
        const events = await bookshelf.knex('usage_events').where({ group_id: group.id, feature: 'group_theme_import' })
        expect(events).to.have.length(1)
        expect(Number(events[0].quantity)).to.equal(15)
      })

      it('rejects members without the Administration responsibility', async () => {
        await expect(importGroupThemeFromUrl(member.id, group.id, 'https://example.org', deps())).to.be.rejected
        expect(queued).to.have.length(0)
      })

      it('refuses private addresses and non-web URLs before doing any work', async () => {
        for (const url of ['http://127.0.0.1:3001', 'http://169.254.169.254/', 'file:///etc/passwd', 'not a url']) {
          await expect(importGroupThemeFromUrl(admin.id, group.id, url, deps())).to.be.rejectedWith(/full web address/)
        }
        expect(queued).to.have.length(0)
      })

      it('reports when the server has no API key or the limit is reached, before starting a job', async () => {
        await expect(importGroupThemeFromUrl(admin.id, group.id, 'https://example.org', deps({ isConfigured: () => false })))
          .to.be.rejectedWith(/not set up/)
        await expect(importGroupThemeFromUrl(admin.id, group.id, 'https://example.org', deps({ withinLimit: async () => false })))
          .to.be.rejectedWith(/try again later/)
        expect(queued).to.have.length(0)
      })

      it('tells the steward why, in the job, when the import fails', async () => {
        const job = await importGroupThemeFromUrl(admin.id, group.id, 'https://example.org', deps())
        await runQueued(async () => { throw new Error('The page could not be loaded (HTTP 404)') })
        expect(await getAiJob({ userId: admin.id, id: job.id })).to.deep.include({
          status: 'failed',
          error: 'Could not read a theme from that site: The page could not be loaded (HTTP 404)'
        })
        expect(await bookshelf.knex('usage_events').where('group_id', group.id)).to.have.length(0)
      })
    })

    it('rejects unknown top-level keys and non-object themes', async () => {
      await expect(updateGroupTheme(admin.id, group.id, { light: {}, css: 'body { display: none }' }))
        .to.be.rejectedWith(/Invalid theme: Unknown theme key "css"/)
      await expect(updateGroupTheme(admin.id, group.id, 'forest'))
        .to.be.rejectedWith(/Invalid theme: Theme must be an object/)
    })

    it('does not overwrite an existing theme when the new one is rejected', async () => {
      const theme = { light: { background: '150 22% 86%' } }
      await updateGroupTheme(admin.id, group.id, theme)
      await expect(updateGroupTheme(admin.id, group.id, { light: { background: 'red' } })).to.be.rejected
      expect((await savedSettings()).theme).to.deep.equal(theme)
    })
  })

  describe('permission checks for non-admins', () => {
    let steward, outsider, fromGroup, toGroup, invite

    before(async () => {
      steward = await factories.user().save()
      outsider = await factories.user().save()
      fromGroup = await factories.group().save()
      toGroup = await factories.group().save()
      await steward.joinGroup(fromGroup, { assignAdministrator: true })
      await steward.joinGroup(toGroup, { assignAdministrator: true })
      await outsider.joinGroup(fromGroup)
      await outsider.joinGroup(toGroup)
      invite = await GroupRelationshipInvite.create({
        userId: steward.id,
        fromGroupId: fromGroup.id,
        toGroupId: toGroup.id,
        type: GroupRelationshipInvite.TYPE.ParentToChild
      })
    })

    after(() => bookshelf.knex('groups_suggested_skills').where('group_id', fromGroup.id).del())

    it('does not let a non-admin accept, reject or cancel a group relationship invite', async () => {
      for (const fn of [acceptGroupRelationshipInvite, rejectGroupRelationshipInvite, cancelGroupRelationshipInvite]) {
        await expect(fn(outsider.id, invite.id)).to.be.rejectedWith(/permission/)
      }
      await invite.refresh()
      expect(invite.get('status')).to.equal(GroupRelationshipInvite.STATUS.Pending)
    })

    it('does not let a non-admin add or remove suggested skills', async () => {
      await expect(addSuggestedSkillToGroup(outsider.id, fromGroup.id, 'gardening')).to.be.rejectedWith(/permission/)
      await expect(removeSuggestedSkillFromGroup(outsider.id, fromGroup.id, 'gardening')).to.be.rejectedWith(/permission/)
    })

    it('still lets an admin add suggested skills', async () => {
      const skill = await addSuggestedSkillToGroup(steward.id, fromGroup.id, 'beekeeping')
      expect(skill.get('name')).to.equal('beekeeping')
    })
  })

  describe('invite policy', () => {
    let administrator, host, member

    const uniqueSlug = prefix => `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`

    before(async () => {
      administrator = await factories.user().save()
      host = await factories.user().save()
      member = await factories.user().save()
    })

    describe('createGroup', () => {
      it('applies each policy inside the create', async () => {
        const everyone = await createGroup(administrator.id, { name: 'Everyone Invites', slug: uniqueSlug('everyone'), invitePolicy: 'everyone' })
        expect(await GroupRole.getInvitePolicy(everyone.id)).to.equal('everyone')

        const stewards = await createGroup(administrator.id, { name: 'Stewards Invite', slug: uniqueSlug('stewards'), invitePolicy: 'stewards' })
        expect(await GroupRole.getInvitePolicy(stewards.id)).to.equal('stewards')
      })

      it('creates no group when the policy is invalid', async () => {
        const slug = uniqueSlug('invalid-policy')
        await expect(createGroup(administrator.id, { name: 'Invalid Policy', slug, invitePolicy: 'anyone' })).to.be.rejected
        expect(await Group.find(slug)).to.not.exist
      })

      it('uses DEFAULT_NEW_GROUP_INVITE_POLICY when no policy is given', async () => {
        const defaultPolicy = GroupRole.DEFAULT_NEW_GROUP_INVITE_POLICY
        const created = await createGroup(administrator.id, { name: 'Default Policy', slug: uniqueSlug('default') })
        expect(await GroupRole.getInvitePolicy(created.id)).to.equal(defaultPolicy)

        GroupRole.DEFAULT_NEW_GROUP_INVITE_POLICY = 'everyone'
        try {
          const flipped = await createGroup(administrator.id, { name: 'Flipped Default', slug: uniqueSlug('flipped') })
          expect(await GroupRole.getInvitePolicy(flipped.id)).to.equal('everyone')
        } finally {
          GroupRole.DEFAULT_NEW_GROUP_INVITE_POLICY = defaultPolicy
        }
      })
    })

    describe('updateGroup', () => {
      let group

      before(async () => {
        group = await factories.group().save()
        await administrator.joinGroup(group, { assignAdministrator: true })
        await host.joinGroup(group)
        await member.joinGroup(group)
        const hostRole = await GroupRole.findSystemRole(group.id, 'Host')
        await MemberGroupRole.forge({ user_id: host.id, group_id: group.id, group_role_id: hostRole.id, active: true }).save()
      })

      afterEach(() => GroupRole.setInvitePolicy(group.id, 'stewards'))

      it('lets an Administrator set each policy', async () => {
        await updateGroup(administrator.id, group.id, { invitePolicy: 'everyone' })
        expect(await GroupRole.getInvitePolicy(group.id)).to.equal('everyone')

        await updateGroup(administrator.id, group.id, { invitePolicy: 'stewards' })
        expect(await GroupRole.getInvitePolicy(group.id)).to.equal('stewards')
      })

      it('rejects a Host', async () => {
        await expect(updateGroup(host.id, group.id, { invitePolicy: 'everyone' }))
          .to.be.rejectedWith("You don't have the right responsibilities for this group")
        expect(await GroupRole.getInvitePolicy(group.id)).to.equal('stewards')
      })

      it('saves none of the other changes when the policy is invalid', async () => {
        const name = group.get('name')
        await expect(updateGroup(administrator.id, group.id, { name: 'Renamed', invitePolicy: 'anyone' }))
          .to.be.rejectedWith('Unknown invite policy')

        const stored = await Group.find(group.id)
        expect(stored.get('name')).to.equal(name)
        expect(await GroupRole.getInvitePolicy(group.id)).to.equal('stewards')
      })

      it('leaves the policy alone when none is given', async () => {
        await GroupRole.setInvitePolicy(group.id, 'everyone')
        await updateGroup(administrator.id, group.id, { description: 'Still everyone' })
        expect(await GroupRole.getInvitePolicy(group.id)).to.equal('everyone')
      })

      it('does not let Add Members create an invite link', async () => {
        await GroupRole.setInvitePolicy(group.id, 'everyone')
        expect(await GroupMembership.hasResponsibility(member.id, group, Responsibility.constants.RESP_ADD_MEMBERS)).to.be.true

        await expect(createGroupInviteLink(member.id, group.id, { grantAccess: true }))
          .to.be.rejectedWith("You don't have the right responsibilities for this group")
      })
    })
  })
})
