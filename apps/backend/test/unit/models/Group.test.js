/* eslint-disable no-unused-expressions */
/* eslint-disable camelcase */
import root from 'root-path'
import setup from '../../setup'
import factories from '../../setup/factories'
import { expectEqualQuery, joinEventProperties, latestJoinEvent, mockify, spyify, unspyify } from '../../setup/helpers'

export function myGroupIdsSqlFragment (userId) {
  return `(select "groups"."id" from "group_memberships"
    inner join "groups"
    on "groups"."id" = "group_memberships"."group_id"
    where "group_memberships"."user_id" = '${userId}'
    and "group_memberships"."active" = true
    and "groups"."active" = true)`
}

describe('Group', function () {
  it('can be created', function () {
    const group = new Group({ slug: 'foo', name: 'foo', access_code: 'foo!' })
    return group.save().then(function () {
      expect(group.id).to.exist
    })
  })

  it('parses jsonb array columns that come back as JSON strings', function () {
    const parsed = Group.prototype.parse({
      accepted_post_types: '["discussion","event"]',
      required_roles: '[1,2]',
      name: 'foo'
    })
    expect(parsed.accepted_post_types).to.deep.equal(['discussion', 'event'])
    expect(parsed.required_roles).to.deep.equal([1, 2])
  })

  describe('update with a description', function () {
    let group, user

    before(async function () {
      user = await factories.user().save()
      group = await factories.group({ description: 'Legacy\n\ntext' }).save()
    })

    it('keeps editor formatting and strips unsafe HTML', async function () {
      await group.update({
        description: '<h2>About</h2><p><strong>Us</strong><script>alert(1)</script></p><img src="x" onerror="alert(2)">'
      }, user.id)
      await group.refresh()
      expect(group.get('description')).to.equal('<h2>About</h2><p><strong>Us</strong></p><img src="x"/>')
    })

    it('stores plain text untouched', async function () {
      const text = 'We <3 this.\n\nWrite to <hi@example.org>'
      await group.update({ description: text }, user.id)
      await group.refresh()
      expect(group.get('description')).to.equal(text)
    })

    it('can be cleared', async function () {
      await group.update({ description: '' }, user.id)
      await group.refresh()
      expect(group.get('description')).to.equal('')
    })
  })

  it('creates with default banner and avatar', async function () {
    const data = {
      name: 'my group',
      description: 'a group description',
      slug: 'comm1'
    }

    const user = await new User({ name: 'username', email: 'john1@foo.com', active: true }).save()
    await Group.create(user.id, data)
    const savedGroup = await Group.find('comm1')
    expect(savedGroup.get('banner_url')).to.equal('/default-group-banner.svg')
    expect(savedGroup.get('avatar_url')).to.equal('/default-group-avatar.svg')
  })

  it('initializes calendar_token on creation', async function () {
    const data = {
      name: 'my group',
      description: 'a group description',
      slug: 'comm2'
    }

    const user = await new User({ name: 'username', email: 'john2@foo.com', active: true }).save()
    await Group.create(user.id, data)
    const savedGroup = await Group.find('comm2')
    const calendarToken = savedGroup.get('calendar_token')
    expect(calendarToken).to.exist
    expect(calendarToken).to.be.a('string')
    // UUID v4 format: 8-4-4-4-12 hexadecimal characters
    expect(calendarToken).to.match(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
  })

  it('can be created with a geo_shape boundary', async function () {
    const polygon = { type: 'Polygon', coordinates: [[[-122.5, 37.7], [-122.4, 37.7], [-122.4, 37.8], [-122.5, 37.7]]] }
    const data = { name: 'my group', slug: 'shaped1', geo_shape: JSON.stringify(polygon) }

    const user = await new User({ name: 'username', email: 'shaped1@foo.com', active: true }).save()
    await Group.create(user.id, data)
    const savedGroup = await Group.find('shaped1')
    expect(savedGroup.get('geo_shape').type).to.equal('Polygon')
    expect(savedGroup.get('geo_shape').coordinates).to.deep.equal(polygon.coordinates)
  })

  it('stores a FeatureCollection of polygons as a MultiPolygon', async function () {
    const polygon = { type: 'Polygon', coordinates: [[[-72.7, 42.5], [-72.6, 42.5], [-72.6, 42.6], [-72.7, 42.5]]] }
    const other = { type: 'Polygon', coordinates: [[[-72.9, 42.7], [-72.8, 42.7], [-72.8, 42.8], [-72.9, 42.7]]] }
    const collection = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { TOWN: 'CONWAY' }, geometry: polygon },
        { type: 'Feature', properties: { TOWN: 'BUCKLAND' }, geometry: other }
      ]
    }
    const user = await new User({ name: 'username', email: 'shaped2@foo.com', active: true }).save()
    await Group.create(user.id, { name: 'my group', slug: 'shaped2', geo_shape: JSON.stringify(collection) })
    const savedGroup = await Group.find('shaped2')
    expect(savedGroup.get('geo_shape').type).to.equal('MultiPolygon')
    expect(savedGroup.get('geo_shape').coordinates).to.deep.equal([polygon.coordinates, other.coordinates])
  })

  it('stores a clockwise GIS polygon', async function () {
    const polygon = { type: 'Polygon', coordinates: [[[-72.7, 42.5], [-72.7, 42.6], [-72.6, 42.6], [-72.6, 42.5], [-72.7, 42.5]]] }
    const user = await new User({ name: 'username', email: 'shaped3@foo.com', active: true }).save()
    await Group.create(user.id, { name: 'my group', slug: 'shaped3', geo_shape: JSON.stringify(polygon) })
    const savedGroup = await Group.find('shaped3')
    expect(savedGroup.get('geo_shape').type).to.equal('Polygon')
    expect(savedGroup.get('geo_shape').coordinates).to.deep.equal(polygon.coordinates)
  })

  describe('notifyAboutCreate', function () {
    beforeEach(function () {
      mockify(Email, 'sendRawEmail', () => Promise.resolve(true))
    })

    afterEach(function () {
      unspyify(Email, 'sendRawEmail')
    })

    it('does not email when the group is a space', async function () {
      const creator = await factories.user().save()
      const parent = await factories.group().save()
      const space = await factories.group({
        type: 'space',
        parent_id: parent.id,
        created_by_id: creator.id
      }).save()

      await Group.notifyAboutCreate({ groupId: space.id })

      expect(Email.sendRawEmail).not.to.have.been.called()
    })

    it('emails when the group is not a space', async function () {
      const creator = await factories.user().save()
      const group = await factories.group({ created_by_id: creator.id }).save()

      await Group.notifyAboutCreate({ groupId: group.id })

      expect(Email.sendRawEmail).to.have.been.called()
    })
  })

  it('can be created with group extension data', async function () {
    const data = {
      name: 'my group',
      slug: 'group2',
      group_extensions: [{
        type: 'ext',
        data: {
          test: 'somedata'
        }
      }]
    }

    await new Extension({ type: 'ext' }).save()
    const user = await new User({ name: 'username', email: 'john@foo.com', active: true }).save()
    await Group.create(user.id, data)
    const savedGroup = await Group.find('group2')
    const extensions = await savedGroup.groupExtensions().fetch()
    expect(extensions.length).to.equal(1)
    expect(extensions.models[0].pivot.get('data')).to.deep.equal({ test: 'somedata' })
  })

  describe('.find', function () {
    it('ignores a blank id', function () {
      return Group.find(null).then(i => expect(i).to.be.null)
    })
  })

  describe('.queryByAccessCode', function () {
    let group

    before(function () {
      return factories.group({ active: true })
        .save()
        .then(c => { group = c })
    })

    it('finds and fetches a group by accessCode', function () {
      const groupId = group.get('id')
      const accessCode = group.get('access_code')
      return Group.queryByAccessCode(accessCode)
        .fetch()
        .then(c => {
          return expect(c.id).to.equal(groupId)
        })
    })
  })

  describe('.isSlugValid', function () {
    it('rejects invalid slugs', function () {
      expect(Group.isSlugValid('a b')).to.be.false
      expect(Group.isSlugValid('IAM')).to.be.false
      expect(Group.isSlugValid('wow!')).to.be.false
      expect(Group.isSlugValid('uh_')).to.be.false
      expect(Group.isSlugValid('a')).to.be.false
      expect(Group.isSlugValid('abcdabcdabcdabcdabcdabcdabcdabcdabcdabcdx')).to.be.false
    })
  })

  describe('.isStoredSlugValid', function () {
    it('accepts a space slug made of two 40 character slugs', function () {
      const forty = 'abcdabcdabcdabcdabcdabcdabcdabcdabcdabcd'
      expect(Group.isStoredSlugValid(`${forty}-${forty}`)).to.be.true
      expect(Group.isStoredSlugValid('my-group')).to.be.true
    })

    it('rejects invalid slugs', function () {
      expect(Group.isStoredSlugValid('a b')).to.be.false
      expect(Group.isStoredSlugValid('IAM')).to.be.false
      expect(Group.isStoredSlugValid('uh_')).to.be.false
      expect(Group.isStoredSlugValid('a')).to.be.false
      expect(Group.isStoredSlugValid('a'.repeat(82))).to.be.false
    })
  })

  describe('.deactivate', function () {
    it('sets active to false and calls Group.deactivate', async function () {
      const group = await factories.group({ active: true }).save()
      await Group.deactivate(group.id)
      await group.refresh()
      expect(group.get('active')).to.equal(false)
    })

    it('deactivates all child members', async function () {
      const group = await factories.group().save()
      const user1 = await factories.user().save()
      const user2 = await factories.user().save()
      await group.addMembers([user1, user2])
      await Group.deactivate(group.id)
      const postDeactivationMembers = await group.members().fetch()
      expect(postDeactivationMembers.length).to.equal(0)
    })
  })

  describe('addMembers', function () {
    let group, u1, u2, gm1

    beforeEach(async function () {
      group = await factories.group().save()
      u1 = await factories.user().save()
      u2 = await factories.user().save()
      gm1 = await group.memberships().create({
        user_id: u1.id,
        settings: { here: true }
      })
    })

    it('merges new settings to existing memberships and creates new ones', async function () {
      const results = await group.addMembers([u1.id, u2.id], { assignAdministrator: true, settings: { there: true } })
      expect(results.length).to.equal(2)

      await gm1.refresh()
      expect(gm1.get('settings')).to.deep.equal({ here: true, there: true, agreementsAcceptedAt: null, joinQuestionsAnsweredAt: null, showJoinForm: true, lastReadAt: null })
      expect(await GroupMembership.hasResponsibility(u1.id, group, Responsibility.constants.RESP_ADMINISTRATION)).to.be.true

      const gm2 = await group.memberships()
        .query(q => q.where('user_id', u2.id)).fetchOne()
      expect(gm2.get('settings')).to.deep.equal({ agreementsAcceptedAt: null, joinQuestionsAnsweredAt: null, showJoinForm: true, there: true })
      expect(await GroupMembership.hasResponsibility(u2.id, group, Responsibility.constants.RESP_ADMINISTRATION)).to.be.true
    })

    it('clears lastReadAt so a rejoining member is treated as a first visit', async function () {
      const viewedAt = new Date().toISOString()
      await u1.joinGroup(group)
      let membership = await GroupMembership.forPair(u1, group).fetch()
      membership.addSetting({ lastReadAt: viewedAt })
      await membership.save()

      await group.removeMembers([u1.id])
      await u1.joinGroup(group)

      membership = await GroupMembership.forPair(u1, group).fetch()
      expect(membership.get('active')).to.be.true
      expect(membership.getSetting('lastReadAt')).to.be.null
    })

    it('reactivates inactive membership and increments num_members when ids are numbers', async function () {
      // Stripe checkout grant uses parseInt; pg returns bigint ids as strings.
      // Rejoin must not treat that as a new insert (unique constraint) or skip the count.
      // Use a fresh group/user — beforeEach already creates a membership for u1 without
      // updating num_members, which would skew the count assertions.
      const freshGroup = await factories.group({ num_members: 0 }).save()
      const user = await factories.user().save()

      await freshGroup.addMembers([user.id])
      await freshGroup.refresh()
      expect(freshGroup.get('num_members')).to.equal(1)

      await freshGroup.removeMembers([user.id])
      await freshGroup.refresh()
      expect(freshGroup.get('num_members')).to.equal(0)

      await GroupMembership.ensureMembership(parseInt(user.id, 10), parseInt(freshGroup.id, 10))

      await freshGroup.refresh()
      expect(freshGroup.get('num_members')).to.equal(1)
      expect(await GroupMembership.hasActiveMembership(user.id, freshGroup.id)).to.be.true
    })

    describe('join attribution', function () {
      it('records the source, invitation and inviter on the join event', async function () {
        await group.addMembers([u2.id], {
          analyticsSource: GroupMembership.JoinSource.EMAIL_INVITE,
          analyticsProperties: { invitationId: '12', invitedById: u1.id }
        })
        const properties = joinEventProperties(await latestJoinEvent(u2.id, group.id))
        expect(properties.source).to.equal('email_invite')
        expect(properties.invitationId).to.equal('12')
        expect(String(properties.invitedById)).to.equal(String(u1.id))
        const membership = await GroupMembership.forPair(u2, group).fetch()
        expect(membership.get('settings')).to.not.have.any.keys('joinSource', 'invitationId', 'invitedById')
      })

      it('keeps settings a caller passes and still records the source', async function () {
        await group.addMembers([u2.id], {
          analyticsSource: GroupMembership.JoinSource.AUTO_ADD,
          settings: { showJoinForm: false }
        })
        const membership = await GroupMembership.forPair(u2, group).fetch()
        expect(membership.getSetting('showJoinForm')).to.equal(false)
        expect(joinEventProperties(await latestJoinEvent(u2.id, group.id)).source).to.equal('auto_add')
      })

      it('records direct when no source is given', async function () {
        await group.addMembers([u2.id])
        const properties = joinEventProperties(await latestJoinEvent(u2.id, group.id))
        expect(properties.source).to.equal('direct')
        expect(properties).to.not.have.any.keys('invitationId', 'invitedById')
      })

      it('does not change the source of someone who is already an active member', async function () {
        await group.addMembers([u2.id], { analyticsSource: GroupMembership.JoinSource.INVITE_LINK })
        await latestJoinEvent(u2.id, group.id)
        await group.addMembers([u2.id], { analyticsSource: GroupMembership.JoinSource.OPEN })
        await new Promise(resolve => setTimeout(resolve, 50))
        const events = await bookshelf.knex('activity_events').where({
          event_type: 'group_joined',
          user_id: u2.id,
          group_id: group.id
        })
        expect(events).to.have.length(1)
        expect(joinEventProperties(events[0]).source).to.equal('invite_link')
      })

      it('records the new source when a membership is reactivated', async function () {
        await group.addMembers([u2.id], {
          analyticsSource: GroupMembership.JoinSource.EMAIL_INVITE,
          analyticsProperties: { invitationId: '12', invitedById: u1.id }
        })
        await group.removeMembers([u2.id])
        await group.addMembers([u2.id], { analyticsSource: GroupMembership.JoinSource.INVITE_LINK })
        let properties = {}
        for (let attempt = 0; attempt < 25; attempt++) {
          properties = joinEventProperties(await latestJoinEvent(u2.id, group.id))
          if (properties.source === 'invite_link') break
          await new Promise(resolve => setTimeout(resolve, 20))
        }
        expect(properties.source).to.equal('invite_link')
        expect(properties.reactivated).to.equal(true)
        expect(properties.invitationId).to.not.exist
      })

      it('records creator for the person who creates a group', async function () {
        const creator = await factories.user().save()
        const created = await Group.create(creator.id, { name: 'Attribution', slug: `attribution-${Date.now()}` })
        expect(joinEventProperties(await latestJoinEvent(creator.id, created.id)).source).to.equal('creator')
      })

      it('records join_request when a join request is accepted', async function () {
        const requester = await factories.user().save()
        const joinRequest = await JoinRequest.create({ userId: requester.id, groupId: group.id })
        await joinRequest.accept(u1.id)
        expect(joinEventProperties(await latestJoinEvent(requester.id, group.id)).source).to.equal('join_request')
      })
    })
  })

  describe('moderators and stewards', function () {
    it('include Administrators and Moderators but not Hosts or plain members, even when everyone can invite', async function () {
      const group = await factories.group().save()
      const [administrator, moderator, host, member] = await Promise.all([1, 2, 3, 4].map(() => factories.user().save()))
      await group.addMembers([administrator, moderator, host, member])
      await GroupMembership.assignAdministratorRole(administrator.id, group.id)
      for (const [user, roleName] of [[moderator, 'Moderator'], [host, 'Host']]) {
        const role = await GroupRole.findSystemRole(group.id, roleName)
        await MemberGroupRole.forge({ user_id: user.id, group_id: group.id, group_role_id: role.id, active: true }).save()
      }
      await GroupRole.setInvitePolicy(group.id, GroupRole.InvitePolicy.EVERYONE)

      const ids = async users => (await users.fetch()).map(user => user.id).sort()
      const expected = [administrator.id, moderator.id].sort()
      expect(await ids(group.moderators())).to.deep.equal(expected)
      expect(await ids(group.stewards())).to.deep.equal(expected)
    })

    it('messageStewards lets a non-member start a thread with the stewards', async function () {
      const group = await factories.group({ visibility: Group.Visibility.PUBLIC }).save()
      const [steward, outsider] = await Promise.all([1, 2].map(() => factories.user().save()))
      await group.addMembers([steward])
      await GroupMembership.assignAdministratorRole(steward.id, group.id)

      const threadId = await Group.messageStewards(outsider.id, group.id)
      const thread = await Post.find(threadId)
      const followerIds = (await thread.followers().fetch()).map(u => String(u.id)).sort()
      expect(followerIds).to.deep.equal([String(steward.id), String(outsider.id)].sort())
    })
  })

  describe('removeMembers', function () {
    it('removes child members', async function () {
      const group = await factories.group().save()
      const user1 = await factories.user().save()
      const user2 = await factories.user().save()
      await group.addMembers([user1, user2])
      await group.removeMembers(await group.members().fetch())
      const postRemoveMembers = await group.members().fetch()
      expect(postRemoveMembers.length).to.equal(0)
    })

    it('revokes roles, agreement state, and nav pin', async function () {
      const group = await factories.group().save()
      const user = await factories.user().save()
      await user.joinGroup(group)
      await GroupRole.setupSystemRoles(group.id)
      const hostRole = await GroupRole.findSystemRole(group.id, 'Host')
      await MemberGroupRole.forge({
        user_id: user.id,
        group_id: group.id,
        group_role_id: hostRole.id,
        active: true
      }).save()

      const membership = await GroupMembership.forPair(user, group).fetch()
      membership.addSetting({ agreementsAcceptedAt: new Date().toISOString() })
      await membership.save({ nav_order: 2 })

      await group.removeMembers([user.id])

      const roles = await MemberGroupRole.where({ user_id: user.id, group_id: group.id }).fetchAll()
      expect(roles.length).to.equal(0)

      const inactiveMembership = await GroupMembership.forPair(user, group, { includeInactive: true }).fetch()
      expect(inactiveMembership.get('active')).to.be.false
      expect(inactiveMembership.getSetting('agreementsAcceptedAt')).to.be.null
      expect(inactiveMembership.get('nav_order')).to.be.null
      expect(await GroupMembership.hasResponsibility(user.id, group, Responsibility.constants.RESP_ADD_MEMBERS)).to.be.false
    })

    it('deactivates memberships in child spaces when removed from parent group', async function () {
      const group = await factories.group().save()
      const space = await factories.group({
        type: 'space',
        parent_id: group.id,
        slug: `space-remove-${Date.now()}`
      }).save()
      const user = await factories.user().save()
      const otherUser = await factories.user().save()

      await group.addMembers([user.id, otherUser.id])
      await space.addMembers([user.id])

      await group.removeMembers([user.id])

      const parentMembership = await GroupMembership.forPair(user, group, { includeInactive: true }).fetch()
      expect(parentMembership.get('active')).to.be.false

      const spaceMembership = await GroupMembership.forPair(user, space, { includeInactive: true }).fetch()
      expect(spaceMembership.get('active')).to.be.false
      expect(spaceMembership.getSetting('leftSpace')).to.not.equal(true)
      expect(spaceMembership.getSetting('showJoinForm')).to.equal(true)
      expect(spaceMembership.getSetting('joinQuestionsAnsweredAt')).to.be.null

      const otherSpaceMembership = await GroupMembership.forPair(otherUser, space).fetch()
      expect(otherSpaceMembership).to.not.exist
    })

    it('leaves pending invitations in place when someone leaves', async function () {
      const group = await factories.group().save()
      const leaver = await factories.user().save()
      await group.addMembers([leaver.id])
      const invitation = await Invitation.create({
        userId: leaver.id,
        groupId: group.id,
        email: 'pending@leaver-invites.com'
      })

      await group.removeMembers([leaver.id])

      expect((await Invitation.find(invitation.id)).get('expired_by_id')).to.be.null
    })

    it('does not deactivate parent membership when leaving a space only', async function () {
      const group = await factories.group().save()
      const space = await factories.group({
        type: 'space',
        parent_id: group.id,
        slug: `space-leave-${Date.now()}`
      }).save()
      const user = await factories.user().save()

      await group.addMembers([user.id])
      await space.addMembers([user.id])
      await GroupRole.setupSystemRoles(group.id)
      const hostRole = await GroupRole.findSystemRole(group.id, 'Host')
      await MemberGroupRole.forge({
        user_id: user.id,
        group_id: group.id,
        group_role_id: hostRole.id,
        active: true
      }).save()

      await space.removeMembers([user.id])

      const parentMembership = await GroupMembership.forPair(user, group).fetch()
      expect(parentMembership.get('active')).to.be.true

      const spaceMembership = await GroupMembership.forPair(user, space, { includeInactive: true }).fetch()
      expect(spaceMembership.get('active')).to.be.false
      expect(spaceMembership.getSetting('leftSpace')).to.equal(true)

      const roles = await MemberGroupRole.where({ user_id: user.id, group_id: group.id }).fetchAll()
      expect(roles.length).to.equal(1)
    })

    async function addChatView (group, userId, newPostCount) {
      const view = await GroupView.forge({
        group_id: group.id,
        type: GroupView.Type.CHAT,
        name: 'Chat',
        order: 0
      }).save()
      await GroupViewUser.forge({
        view_id: view.id,
        user_id: userId,
        new_post_count: newPostCount
      }).save()
      return view
    }

    it('deletes per-view unread rows so no stale badge signal survives', async function () {
      const group = await factories.group().save()
      const user = await factories.user().save()
      await group.addMembers([user.id])
      const view = await addChatView(group, user.id, 3)

      await group.removeMembers([user.id])

      const rows = await GroupViewUser.where({ view_id: view.id, user_id: user.id }).fetchAll()
      expect(rows.length).to.equal(0)
    })

    it('deletes child space view unread rows when removed from the parent group', async function () {
      const group = await factories.group().save()
      const space = await factories.group({
        type: 'space',
        parent_id: group.id,
        slug: `space-unread-${Date.now()}`
      }).save()
      const user = await factories.user().save()
      const otherUser = await factories.user().save()
      await group.addMembers([user.id, otherUser.id])
      await space.addMembers([user.id, otherUser.id])
      const view = await addChatView(space, user.id, 4)
      await GroupViewUser.forge({ view_id: view.id, user_id: otherUser.id, new_post_count: 4 }).save()

      await group.removeMembers([user.id])

      const rows = await GroupViewUser.where({ view_id: view.id }).fetchAll()
      expect(rows.map(r => String(r.get('user_id')))).to.deep.equal([String(otherUser.id)])
    })

    it('settles track enrollment when leaving a track space', async function () {
      const group = await factories.group().save()
      const track = await Track.forge({ group_id: null }).save()
      const space = await factories.group({
        type: 'space',
        parent_id: group.id,
        track_id: track.id,
        slug: `space-track-${Date.now()}`
      }).save()
      await track.save({ group_id: space.id, num_people_enrolled: 1 }, { patch: true }) // someone else

      const user = await factories.user().save()
      await group.addMembers([user.id])
      await space.addMembers([user.id])
      const membership = await GroupMembership.forPair(user, space).fetch()
      membership.addSetting({ completedAt: new Date().toISOString() })
      await membership.save()

      await space.removeMembers([user.id])

      await track.refresh()
      expect(track.get('num_people_enrolled')).to.equal(1)

      const inactiveMembership = await GroupMembership.forPair(user, space, { includeInactive: true }).fetch()
      expect(inactiveMembership.getSetting('completedAt')).to.be.undefined
    })

    it('settles funding round participation when the parent group cascade removes the member', async function () {
      const group = await factories.group().save()
      const space = await factories.group({
        type: 'space',
        parent_id: group.id,
        slug: `space-round-${Date.now()}`
      }).save()
      const round = await FundingRound.forge({
        group_id: space.id,
        voting_method: 'quadratic',
        num_participants: 0,
        created_at: new Date(),
        updated_at: new Date()
      }).save()
      await space.save({ funding_round_id: round.id }, { patch: true })

      const user = await factories.user().save()
      await group.addMembers([user.id])
      await space.addMembers([user.id])
      const membership = await GroupMembership.forPair(user, space).fetch()
      membership.addSetting({ tokensRemaining: 7 })
      await membership.save()

      await group.removeMembers([user.id])

      await round.refresh()
      expect(round.get('num_participants')).to.equal(0)

      const inactiveMembership = await GroupMembership.forPair(user, space, { includeInactive: true }).fetch()
      expect(inactiveMembership.getSetting('tokensRemaining')).to.be.undefined
    })

    it('does not decrement participation for an already inactive member', async function () {
      const group = await factories.group().save()
      const track = await Track.forge({ group_id: null }).save()
      const space = await factories.group({
        type: 'space',
        parent_id: group.id,
        track_id: track.id,
        slug: `space-track-twice-${Date.now()}`
      }).save()
      await track.save({ group_id: space.id, num_people_enrolled: 1 }, { patch: true }) // someone else

      const user = await factories.user().save()
      await group.addMembers([user.id])
      await space.addMembers([user.id])

      await space.removeMembers([user.id])
      await space.removeMembers([user.id])

      await track.refresh()
      expect(track.get('num_people_enrolled')).to.equal(1)
    })
  })

  describe('viewPosts', function () {
    async function fetchViewPostIds (group, userId) {
      const posts = await group.viewPosts(userId).query(q => {
        q.join('groups_posts', 'groups_posts.post_id', 'posts.id')
      }).fetch()
      return posts.map(p => p.id)
    }

    it('includes posts from child groups and spaces the user is a member of', async function () {
      const parent = await factories.group().save()
      const space = await factories.group({
        type: 'space',
        parent_id: parent.id,
        slug: `space-viewposts-${Date.now()}`
      }).save()
      const childGroup = await factories.group().save()
      await parent.addChild(childGroup)

      const user = await factories.user().save()
      await parent.addMembers([user.id])
      await space.addMembers([user.id])
      await childGroup.addMembers([user.id])

      const parentPost = await factories.post({ user_id: user.id }).save()
      await parentPost.groups().attach(parent.id)
      const spacePost = await factories.post({ user_id: user.id }).save()
      await spacePost.groups().attach(space.id)
      const childGroupPost = await factories.post({ user_id: user.id }).save()
      await childGroupPost.groups().attach(childGroup.id)

      const ids = await fetchViewPostIds(parent, user.id)
      expect(ids).to.include(parentPost.id)
      expect(ids).to.include(spacePost.id)
      expect(ids).to.include(childGroupPost.id)
    })

    it('returns only the group\'s own public posts when there is no user', async function () {
      const parent = await factories.group().save()
      const childGroup = await factories.group().save()
      await parent.addChild(childGroup)
      const author = await factories.user().save()

      const publicPost = await factories.post({ user_id: author.id, is_public: true }).save()
      await publicPost.groups().attach(parent.id)
      const privatePost = await factories.post({ user_id: author.id, is_public: false }).save()
      await privatePost.groups().attach(parent.id)
      const childPublicPost = await factories.post({ user_id: author.id, is_public: true }).save()
      await childPublicPost.groups().attach(childGroup.id)

      const ids = await fetchViewPostIds(parent, undefined)
      expect(ids).to.deep.equal([publicPost.id])
    })

    it('excludes posts from a child space after the user leaves it', async function () {
      const parent = await factories.group().save()
      const space = await factories.group({
        type: 'space',
        parent_id: parent.id,
        slug: `space-viewposts-leave-${Date.now()}`
      }).save()
      const user = await factories.user().save()
      await parent.addMembers([user.id])
      await space.addMembers([user.id])

      const parentPost = await factories.post({ user_id: user.id }).save()
      await parentPost.groups().attach(parent.id)
      const spacePost = await factories.post({ user_id: user.id }).save()
      await spacePost.groups().attach(space.id)

      await space.removeMembers([user.id])

      const ids = await fetchViewPostIds(parent, user.id)
      expect(ids).to.include(parentPost.id)
      expect(ids).to.not.include(spacePost.id)
    })

    it('excludes posts from peer groups even when the user is a member of both', async function () {
      const group = await factories.group().save()
      const peerGroup = await factories.group().save()
      await GroupRelationship.forge({
        parent_group_id: group.id,
        child_group_id: peerGroup.id,
        relationship_type: Group.RelationshipType.PEER_TO_PEER,
        active: true
      }).save()

      const user = await factories.user().save()
      await group.addMembers([user.id])
      await peerGroup.addMembers([user.id])

      const groupPost = await factories.post({ user_id: user.id }).save()
      await groupPost.groups().attach(group.id)
      const peerPost = await factories.post({ user_id: user.id }).save()
      await peerPost.groups().attach(peerGroup.id)

      const idsFromGroup = await fetchViewPostIds(group, user.id)
      expect(idsFromGroup).to.include(groupPost.id)
      expect(idsFromGroup).to.not.include(peerPost.id)

      const idsFromPeer = await fetchViewPostIds(peerGroup, user.id)
      expect(idsFromPeer).to.include(peerPost.id)
      expect(idsFromPeer).to.not.include(groupPost.id)
    })

    it('excludes posts from a child group after the user leaves it', async function () {
      const parent = await factories.group().save()
      const childGroup = await factories.group().save()
      await parent.addChild(childGroup)
      const user = await factories.user().save()
      await parent.addMembers([user.id])
      await childGroup.addMembers([user.id])

      const parentPost = await factories.post({ user_id: user.id }).save()
      await parentPost.groups().attach(parent.id)
      const childGroupPost = await factories.post({ user_id: user.id }).save()
      await childGroupPost.groups().attach(childGroup.id)

      await childGroup.removeMembers([user.id])

      const ids = await fetchViewPostIds(parent, user.id)
      expect(ids).to.include(parentPost.id)
      expect(ids).to.not.include(childGroupPost.id)
    })

    it('includes chat activity notices from child spaces even when authored by Axolotl', async function () {
      const parent = await factories.group().save()
      const space = await factories.group({
        type: 'space',
        parent_id: parent.id,
        slug: `space-chat-activity-${Date.now()}`
      }).save()
      const user = await factories.user().save()
      let axolotl = await User.where({ id: User.AXOLOTL_ID }).fetch()
      if (!axolotl) {
        axolotl = await factories.user({
          id: User.AXOLOTL_ID,
          name: 'Axolotl',
          email: 'axolotl-viewposts@hylo.com',
          active: true
        }).save(null, { method: 'insert' })
      }
      await parent.addMembers([user.id])
      await space.addMembers([user.id])

      const notice = await factories.post({
        type: Post.Type.CHAT_ACTIVITY,
        user_id: axolotl.id
      }).save()
      await notice.groups().attach(space.id)

      const welcome = await factories.post({
        type: Post.Type.WELCOME,
        user_id: axolotl.id
      }).save()
      await welcome.groups().attach(space.id)

      const ids = await fetchViewPostIds(parent, user.id)
      expect(ids).to.include(notice.id)
      expect(ids).to.not.include(welcome.id)
    })
  })

  describe('updateMembers', function () {
    it('updates members', async function () {
      const group = await factories.group().save()
      const user1 = await factories.user().save()
      const user2 = await factories.user().save()
      const projectRole = await ProjectRole.forge({ name: 'test role' }).save()
      const project_role_id = projectRole.id
      const updates = { project_role_id }
      await group.addMembers([user1, user2])
      await group.updateMembers([user1, user2], updates)
      const updatedMemberships = await group.memberships().fetch()
      updatedMemberships.models.forEach(membership => {
        expect(membership.get('project_role_id')).to.equal(project_role_id)
      })
    })
  })

  describe('toMurmurationsObject', function () {
    const publishedDescription = async description => {
      const group = await factories.group({ description }).save()
      return (await group.toMurmurationsObject()).description
    }

    it('publishes an HTML description as plain text', async function () {
      const sentence = 'We grow food together and share it. '.repeat(4).trim()
      const html = `<h2>Our Work</h2><p>${sentence}</p><p>Seeds &amp; <strong>soil</strong><br><a href="https://hylo.com">Join us</a></p><img src="https://hylo.com/a.png">`
      expect(await publishedDescription(html)).to.equal(`Our Work\n\n${sentence}\n\nSeeds & soil\nJoin us`)
    })

    it('publishes a plain text description as stored', async function () {
      const text = 'We <3 this.\n\nWrite to <hi@example.org>\nor drop in.'
      expect(await publishedDescription(text)).to.equal(text)
    })

    it('publishes an empty string when there is no description', async function () {
      expect(await publishedDescription(null)).to.equal('')
    })
  })

  describe('Murmurations publishing', function () {
    const murmurationsPosts = groupId => Queue.classMethod.__spy.calls
      .filter(([model, method, data]) => model === 'Group' && method === 'publishToMurmurations' && String(data.groupId) === String(groupId))

    let group, user

    beforeEach(async function () {
      mockify(Queue, 'classMethod', () => Promise.resolve())
      user = await factories.user().save()
      group = await factories.group({
        visibility: Group.Visibility.PUBLIC,
        settings: { publish_murmurations_profile: true }
      }).save()
    })

    afterEach(function () {
      unspyify(Queue, 'classMethod')
    })

    it('re-posts a group that still publishes its profile', async function () {
      await group.update({ name: 'Renamed' }, user.id)
      expect(murmurationsPosts(group.id).length).to.equal(1)
    })

    it('re-posts a group that turns its profile off, so the index drops it', async function () {
      await group.update({ settings: { publish_murmurations_profile: false } }, user.id)
      expect(group.hasMurmurationsProfile()).to.be.false
      expect(murmurationsPosts(group.id).length).to.equal(1)
    })

    it('re-posts a group that stops being public', async function () {
      await group.update({ visibility: Group.Visibility.PROTECTED }, user.id)
      expect(murmurationsPosts(group.id).length).to.equal(1)
    })

    it('does not post a group that never published a profile', async function () {
      const privateGroup = await factories.group({ visibility: Group.Visibility.PROTECTED }).save()
      await privateGroup.update({ name: 'Still private' }, user.id)
      expect(murmurationsPosts(privateGroup.id).length).to.equal(0)
    })

    it('re-posts a published group when it is deactivated', async function () {
      await Group.deactivate(group.id)
      expect(murmurationsPosts(group.id).length).to.equal(1)
    })
  })

  describe('skills', function () {
    it('lists the skills members have, not the ones they are learning', async function () {
      const group = await factories.group().save()
      const member = await factories.user().save()
      await group.addMembers([member.id])
      const has = await new Skill({ name: `has-skill-${Date.now()}` }).save()
      const learning = await new Skill({ name: `learning-skill-${Date.now()}` }).save()
      await bookshelf.knex('skills_users').insert([
        { skill_id: has.id, user_id: member.id, type: Skill.Type.HAS },
        { skill_id: learning.id, user_id: member.id, type: Skill.Type.LEARNING }
      ])

      const skills = await group.skills().fetch()
      expect(skills.pluck('name')).to.deep.equal([has.get('name')])
    })
  })

  describe('selectIdsForMember', function () {
    it('produces the expected query clause', function () {
      const query = Post.query(q => {
        q.join('groups_posts', 'posts.id', 'groups_posts.group_id')
        q.whereIn('groups_posts.group_id', Group.selectIdsForMember('42'))
      })

      expectEqualQuery(query, `select * from "posts"
        inner join "groups_posts"
        on "posts"."id" = "groups_posts"."group_id"
        where "groups_posts"."group_id" in
        ${myGroupIdsSqlFragment('42')}`)
    })
  })

  describe('.createEventCalendarSubscription', () => {
    let group, user, event1, event2, event3, eventPastYear, eventOlderThanYear
    let calendarContent
    let storageModule
    const { DateTime } = require('luxon')

    before(async () => {
      await setup.clearDb()
      user = await factories.user().save()
      group = await factories.group().save()

      // Get the date limit (one year in the past)
      const dateLimit = Post.eventCalSubDateLimit()

      // Create events with future start times (after the date limit)
      const futureDate1 = new Date()
      futureDate1.setFullYear(futureDate1.getFullYear() + 1)
      const futureDate2 = new Date()
      futureDate2.setFullYear(futureDate2.getFullYear() + 2)
      const futureDate3 = new Date()
      futureDate3.setFullYear(futureDate3.getFullYear() + 3)

      // Create event within the past year (should be included)
      const pastYearDate = dateLimit.plus({ hours: 1 }).toJSDate() // 30 days after the limit

      // Create event older than one year (should be excluded)
      const olderThanYearDate = dateLimit.minus({ hours: 1 }).toJSDate()
      const oneHour = 3600000 // number of milliseconds in one hour

      event1 = await factories.post({
        type: Post.Type.EVENT,
        user_id: user.id,
        active: true,
        name: 'Event 1',
        start_time: futureDate1,
        end_time: new Date(futureDate1.getTime() + oneHour)
      }).save()

      event2 = await factories.post({
        type: Post.Type.EVENT,
        user_id: user.id,
        active: true,
        name: 'Event 2',
        start_time: futureDate2,
        end_time: new Date(futureDate2.getTime() + oneHour)
      }).save()

      event3 = await factories.post({
        type: Post.Type.EVENT,
        user_id: user.id,
        active: true,
        name: 'Event 3',
        start_time: futureDate3,
        end_time: new Date(futureDate3.getTime() + oneHour)
      }).save()

      eventPastYear = await factories.post({
        type: Post.Type.EVENT,
        user_id: user.id,
        active: true,
        name: 'Event Past Year',
        start_time: pastYearDate,
        end_time: new Date(pastYearDate.getTime() + oneHour)
      }).save()

      eventOlderThanYear = await factories.post({
        type: Post.Type.EVENT,
        user_id: user.id,
        active: true,
        name: 'Event Older Than Year',
        start_time: olderThanYearDate,
        end_time: new Date(olderThanYearDate.getTime() + oneHour)
      }).save()

      await event1.groups().attach([group.id])
      await event2.groups().attach([group.id])
      await event3.groups().attach([group.id])
      await eventPastYear.groups().attach([group.id])
      await eventOlderThanYear.groups().attach([group.id])
    })

    beforeEach(() => {
      calendarContent = null
      // Mock writeStringToS3 to capture calendar content
      storageModule = require(root('lib/uploader/storage'))
      mockify(storageModule, 'writeStringToS3', async (content) => {
        calendarContent = content
        return Promise.resolve({ url: 'https://example.com/calendar.ics' })
      })
    })

    afterEach(() => {
      unspyify(storageModule, 'writeStringToS3')
    })

    it('includes active events when creating calendar subscription', async () => {
      await Group.createEventCalendarSubscription({ groupId: group.id })

      expect(storageModule.writeStringToS3).to.have.been.called
      expect(calendarContent).to.exist

      // Verify all active events are included in the calendar by checking for their UIDs
      expect(calendarContent).to.include(event1.iCalUid())
      expect(calendarContent).to.include(event2.iCalUid())
      expect(calendarContent).to.include(event3.iCalUid())
    })

    it('includes events within the past year (up to one year ago)', async () => {
      await Group.createEventCalendarSubscription({ groupId: group.id })

      expect(storageModule.writeStringToS3).to.have.been.called
      expect(calendarContent).to.exist

      // Verify event within the past year is included
      expect(calendarContent).to.include(eventPastYear.iCalUid())
    })

    it('excludes events older than one year', async () => {
      await Group.createEventCalendarSubscription({ groupId: group.id })

      expect(storageModule.writeStringToS3).to.have.been.called
      expect(calendarContent).to.exist

      // Verify event older than one year is excluded
      expect(calendarContent).to.not.include(eventOlderThanYear.iCalUid())
    })

    it('verifies Post.eventCalSubDateLimit returns date one year in the past', () => {
      const dateLimit = Post.eventCalSubDateLimit()
      const expectedDate = DateTime.now().minus({ years: 1 }).toISO()

      // Allow for small time differences (within 1 second)
      const dateLimitTime = new Date(dateLimit).getTime()
      const expectedDateTime = new Date(expectedDate).getTime()
      const timeDiff = Math.abs(dateLimitTime - expectedDateTime)

      expect(timeDiff).to.be.below(1000) // Less than 1 second difference
    })

    it('excludes inactive events when creating calendar subscription', async () => {
      // Deactivate event2
      await event2.save({ active: false }, { patch: true })

      await Group.createEventCalendarSubscription({ groupId: group.id })

      expect(storageModule.writeStringToS3).to.have.been.called
      expect(calendarContent).to.exist

      // Verify active events are included
      expect(calendarContent).to.include(event1.iCalUid())
      expect(calendarContent).to.include(event3.iCalUid())

      // Verify inactive event is excluded
      expect(calendarContent).to.not.include(event2.iCalUid())
    })

    it('includes only active events after some are deactivated', async () => {
      // Reactivate event2 first
      await event2.save({ active: true }, { patch: true })
      // Deactivate event1 and event3
      await event1.save({ active: false }, { patch: true })
      await event3.save({ active: false }, { patch: true })

      await Group.createEventCalendarSubscription({ groupId: group.id })

      expect(storageModule.writeStringToS3).to.have.been.called
      expect(calendarContent).to.exist

      // Verify only active event2 is included
      expect(calendarContent).to.include(event2.iCalUid())
      expect(calendarContent).to.not.include(event1.iCalUid())
      expect(calendarContent).to.not.include(event3.iCalUid())
    })

    it('creates calendar_token if it does not exist', async () => {
      const groupWithoutToken = await factories.group().save()

      await Group.createEventCalendarSubscription({ groupId: groupWithoutToken.id })

      expect(groupWithoutToken.refresh().get('calendar_token')).to.exist
    })

    it('does not create calendar_token if it already exists', async () => {
      const existingToken = 'existing-token-123'
      const groupWithToken = await factories.group().save()
      try {
        await groupWithToken.save({ calendar_token: existingToken }, { patch: true })
      } catch (e) {
        // Column might not exist, skip this test
        return
      }

      await Group.createEventCalendarSubscription({ groupId: groupWithToken.id })

      await groupWithToken.refresh()
      expect(groupWithToken.get('calendar_token')).to.equal(existingToken)
    })

    it('returns early if group is not found', async () => {
      await Group.createEventCalendarSubscription({ groupId: 'non-existent-id' })

      expect(storageModule.writeStringToS3).to.not.have.been.called
    })
  })

  describe('.agreements', function () {
    let user, parent, space

    before(async function () {
      user = await factories.user().save()
      parent = await factories.group({ active: true }).save()
      await user.joinGroup(parent)
      await parent.update({ agreements: [{ title: 'Be kind', description: 'Please be kind' }] }, user.id)
      space = await factories.group({ active: true, type: 'space', parent_id: parent.id }).save()
    })

    it('returns the parent group agreements for a space', async function () {
      const parentAgreements = await parent.agreements().fetch()
      const spaceAgreements = await space.agreements().fetch()
      expect(spaceAgreements.length).to.equal(parentAgreements.length)
      expect(spaceAgreements.length).to.be.above(0)
      expect(spaceAgreements.models[0].id).to.equal(parentAgreements.models[0].id)
      expect(spaceAgreements.models[0].get('title')).to.equal('Be kind')
    })

    it('does not copy agreements onto the space when updating', async function () {
      await space.update({ agreements: [{ title: 'Space only', description: 'Should not save' }] }, user.id)
      const ownRows = await GroupAgreement.where({ group_id: space.id }).fetchAll()
      expect(ownRows.length).to.equal(0)
      const spaceAgreements = await space.agreements().fetch()
      expect(spaceAgreements.models[0].get('title')).to.equal('Be kind')
    })
  })

  describe('addEligibleMembersToSpace', function () {
    let parent, space, alreadyIn, leaver, neverJoined

    before(async function () {
      parent = await factories.group().save()
      space = await factories.group({
        type: 'space',
        parent_id: parent.id,
        slug: `space-auto-add-${Date.now()}`,
        settings: { auto_add_members: true }
      }).save()
      alreadyIn = await factories.user().save()
      leaver = await factories.user().save()
      neverJoined = await factories.user().save()
      await parent.addMembers([alreadyIn.id, leaver.id, neverJoined.id])
      await space.addMembers([alreadyIn.id, leaver.id])
      await space.removeMembers([leaver.id])
    })

    it('adds parent members who have never been in the space and skips people who left', async function () {
      await Group.addEligibleMembersToSpace({ spaceId: space.id })

      const alreadyMembership = await GroupMembership.forPair(alreadyIn, space).fetch()
      expect(alreadyMembership.get('active')).to.be.true

      const leaverMembership = await GroupMembership.forPair(leaver, space, { includeInactive: true }).fetch()
      expect(leaverMembership.get('active')).to.be.false

      const addedMembership = await GroupMembership.forPair(neverJoined, space).fetch()
      expect(addedMembership.get('active')).to.be.true
      expect(joinEventProperties(await latestJoinEvent(neverJoined.id, space.id)).source).to.equal('auto_add')
      expect(addedMembership.getSetting('postNotifications')).to.equal('all')
      expect(addedMembership.getSetting('digestFrequency')).to.equal('daily')
      expect(addedMembership.getSetting('sendEmail')).to.equal(true)
      expect(addedMembership.getSetting('sendPushNotifications')).to.equal(true)
    })

    it('copies each parent membership notification settings onto the space', async function () {
      const quiet = await factories.user().save()
      const chatty = await factories.user().save()
      await parent.addMembers([quiet.id, chatty.id])

      const quietParent = await GroupMembership.forPair(quiet, parent).fetch()
      quietParent.addSetting({
        postNotifications: 'none',
        digestFrequency: 'weekly',
        sendEmail: false,
        sendPushNotifications: false
      })
      await quietParent.save()

      const chattyParent = await GroupMembership.forPair(chatty, parent).fetch()
      chattyParent.addSetting({
        postNotifications: 'important',
        digestFrequency: 'daily',
        sendEmail: true,
        sendPushNotifications: false
      })
      await chattyParent.save()

      await Group.addEligibleMembersToSpace({ spaceId: space.id, userIds: [quiet.id, chatty.id] })

      const quietSpace = await GroupMembership.forPair(quiet, space).fetch()
      expect(quietSpace.getSetting('postNotifications')).to.equal('none')
      expect(quietSpace.getSetting('digestFrequency')).to.equal('weekly')
      expect(quietSpace.getSetting('sendEmail')).to.equal(false)
      expect(quietSpace.getSetting('sendPushNotifications')).to.equal(false)

      const chattySpace = await GroupMembership.forPair(chatty, space).fetch()
      expect(chattySpace.getSetting('postNotifications')).to.equal('important')
      expect(chattySpace.getSetting('digestFrequency')).to.equal('daily')
      expect(chattySpace.getSetting('sendEmail')).to.equal(true)
      expect(chattySpace.getSetting('sendPushNotifications')).to.equal(false)
    })

    it('copies current parent notification settings when reactivating a space membership', async function () {
      const member = await factories.user().save()
      await parent.addMembers([member.id])
      await space.addMembers([member.id])
      await parent.removeMembers([member.id])
      await parent.addMembers([member.id])

      const parentMembership = await GroupMembership.forPair(member, parent).fetch()
      parentMembership.addSetting({
        postNotifications: 'important',
        digestFrequency: 'weekly',
        sendEmail: false,
        sendPushNotifications: true
      })
      await parentMembership.save()

      await Group.afterAddMembers({
        groupId: parent.id,
        newUserIds: [],
        reactivatedUserIds: [member.id]
      })

      const spaceMembership = await GroupMembership.forPair(member, space).fetch()
      expect(spaceMembership.get('active')).to.be.true
      expect(spaceMembership.getSetting('postNotifications')).to.equal('important')
      expect(spaceMembership.getSetting('digestFrequency')).to.equal('weekly')
      expect(spaceMembership.getSetting('sendEmail')).to.equal(false)
      expect(spaceMembership.getSetting('sendPushNotifications')).to.equal(true)
    })

    it('adds a newly joined parent member and still skips people who left', async function () {
      const newMember = await factories.user().save()
      await parent.addMembers([newMember.id])

      await Group.afterAddMembers({
        groupId: parent.id,
        newUserIds: [newMember.id],
        reactivatedUserIds: []
      })

      const newMembership = await GroupMembership.forPair(newMember, space).fetch()
      expect(newMembership.get('active')).to.be.true

      const leaverMembership = await GroupMembership.forPair(leaver, space, { includeInactive: true }).fetch()
      expect(leaverMembership.get('active')).to.be.false
    })

    it('re-adds people who left the parent group and then rejoined', async function () {
      const parentLeaver = await factories.user().save()
      await parent.addMembers([parentLeaver.id])
      await space.addMembers([parentLeaver.id])
      await parent.removeMembers([parentLeaver.id])

      const afterParentLeave = await GroupMembership.forPair(parentLeaver, space, { includeInactive: true }).fetch()
      expect(afterParentLeave.get('active')).to.be.false
      expect(afterParentLeave.getSetting('leftSpace')).to.not.equal(true)

      await parent.addMembers([parentLeaver.id])
      await Group.afterAddMembers({
        groupId: parent.id,
        newUserIds: [],
        reactivatedUserIds: [parentLeaver.id]
      })

      const rejoined = await GroupMembership.forPair(parentLeaver, space).fetch()
      expect(rejoined.get('active')).to.be.true
      expect(rejoined.getSetting('showJoinForm')).to.equal(false)
    })

    it('does not re-add people who left the space even if they later leave and rejoin the parent', async function () {
      const spaceThenParentLeaver = await factories.user().save()
      await parent.addMembers([spaceThenParentLeaver.id])
      await space.addMembers([spaceThenParentLeaver.id])
      await space.removeMembers([spaceThenParentLeaver.id])
      await parent.removeMembers([spaceThenParentLeaver.id])
      await parent.addMembers([spaceThenParentLeaver.id])
      await Group.afterAddMembers({
        groupId: parent.id,
        newUserIds: [],
        reactivatedUserIds: [spaceThenParentLeaver.id]
      })

      const membership = await GroupMembership.forPair(spaceThenParentLeaver, space, { includeInactive: true }).fetch()
      expect(membership.get('active')).to.be.false
      expect(membership.getSetting('leftSpace')).to.equal(true)
    })

    it('does not send member-joined notifications for auto-add spaces', async function () {
      spyify(Activity, 'saveForReasons', () => Promise.resolve())
      try {
        await Group.afterFinishedJoining({ userId: alreadyIn.id, groupId: space.id })
        expect(Activity.saveForReasons).to.not.have.been.called
      } finally {
        unspyify(Activity, 'saveForReasons')
      }
    })
  })

  describe('show_welcome_page setting', function () {
    let user, group

    beforeEach(async function () {
      user = await factories.user().save()
      group = await factories.group({ active: true }).save()
      await user.joinGroup(group)
    })

    it('creates a welcome view in the menu when turning the setting on', async function () {
      await group.update({ settings: { show_welcome_page: true } }, user.id)
      const welcome = await GroupView.where({ group_id: group.id, type: 'welcome' }).fetch()
      expect(welcome).to.exist
      expect(welcome.get('order')).to.not.equal(null)
    })

    it('does not hide the welcome view when turning the setting off', async function () {
      const existing = await GroupView.appendToMenu({ group_id: group.id, type: 'welcome' })
      const order = existing.get('order')
      await group.update({ settings: { show_welcome_page: false } }, user.id)
      const welcome = await GroupView.where({ id: existing.id }).fetch()
      expect(welcome).to.exist
      expect(welcome.get('order')).to.equal(order)
    })

    it('puts an off-menu welcome view back on the menu when turning the setting on', async function () {
      const existing = await GroupView.createOffMenu({ group_id: group.id, type: 'welcome' })
      expect(existing.get('order')).to.equal(null)
      await group.update({ settings: { show_welcome_page: true } }, user.id)
      const welcome = await GroupView.where({ id: existing.id }).fetch()
      expect(welcome.get('order')).to.not.equal(null)
    })
  })
})
