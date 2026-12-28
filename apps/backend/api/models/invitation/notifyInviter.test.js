/* eslint-disable no-unused-expressions */
import setup from '../../../test/setup'
import factories from '../../../test/setup/factories'
import { mockify, unspyify } from '../../../test/setup/helpers'
import InvitationService from '../../services/InvitationService'
import { joinGroup } from '../../graphql/mutations/group'
import { joinSpace } from '../../graphql/mutations/spaces'

describe('telling the inviter their email invitation was accepted', () => {
  let inviter, group

  const invite = (invitee, { from = inviter, to = group } = {}) =>
    Invitation.create({ userId: from.id, groupId: to.id, email: invitee.get('email') })

  const noticesTo = async (reader, actor, reason = 'invitationAccepted') => {
    const activities = await Activity.where({ reader_id: reader.id, actor_id: actor.id }).fetchAll({ withRelated: 'notifications' })
    return activities.filter(activity => activity.get('meta').reasons.includes(reason))
  }

  before(async () => {
    inviter = await factories.user({ name: 'Inga Inviter' }).save()
    group = await factories.group({ accessibility: Group.Accessibility.RESTRICTED }).save()
    await inviter.joinGroup(group, { assignAdministrator: true })
  })

  after(function () {
    this.timeout(10000)
    return setup.clearDb()
  })

  it('tells them once, in the app and by push but not by email', async () => {
    const invitee = await factories.user().save()
    const token = (await invite(invitee)).get('token')

    await joinGroup(group.id, invitee.id, [], null, token)
    await InvitationService.use(invitee.id, token)

    const notices = await noticesTo(inviter, invitee)
    expect(notices).to.have.length(1)
    expect(String(notices[0].get('group_id'))).to.equal(String(group.id))
    expect(notices[0].relations.notifications.map(n => n.get('medium')).sort())
      .to.deep.equal([Notification.MEDIUM.InApp, Notification.MEDIUM.Push])
  })

  it('tells them once when the invitation is used twice at the same moment', async () => {
    const invitee = await factories.user().save()
    const token = (await invite(invitee)).get('token')
    const copies = await Promise.all([Invitation.find(token), Invitation.find(token)])
    await invitee.joinGroup(group)
    await Promise.all(copies.map(copy => copy.use(invitee.id, { wasMember: false })))
    expect(await noticesTo(inviter, invitee)).to.have.length(1)
  })

  it('says nothing about an invitation they sent to themselves', async () => {
    const other = await factories.group().save()
    await (await invite(inviter, { to: other })).use(inviter.id)
    expect(await noticesTo(inviter, inviter)).to.have.length(0)
  })

  it('says nothing about someone who was already a member', async () => {
    const member = await factories.user().save()
    await member.joinGroup(group)
    await joinGroup(group.id, member.id, [], null, (await invite(member)).get('token'))
    expect(await noticesTo(inviter, member)).to.have.length(0)
  })

  it('says nothing to an inviter who has left the group', async () => {
    const leaver = await factories.user().save()
    await leaver.joinGroup(group)
    const invitee = await factories.user().save()
    const invitation = await invite(invitee, { from: leaver })
    await group.removeMembers([leaver.id])
    await invitation.use(invitee.id)
    expect(await noticesTo(leaver, invitee)).to.have.length(0)
  })

  it('says nothing about people who join with an invite link', async () => {
    const invitee = await factories.user().save()
    await joinGroup(group.id, invitee.id, [], group.get('access_code'), null)
    expect(await GroupMembership.forPair(invitee, group).fetch()).to.exist
    expect(await noticesTo(inviter, invitee)).to.have.length(0)
  })

  it('does not fail the join when the notification fails', async () => {
    const invitee = await factories.user().save()
    const invitation = await invite(invitee)
    mockify(Activity, 'createWithNotifications', () => Promise.reject(new Error('no notifications today')))
    try {
      expect(await invitation.use(invitee.id)).to.exist
    } finally {
      unspyify(Activity, 'createWithNotifications')
    }
    expect(await GroupMembership.forPair(invitee, group).fetch()).to.exist
  })

  it('sends a push that names the person and the group and opens their profile', async () => {
    const invitee = await factories.user({ name: 'Nadia New' }).save()
    await (await invite(invitee)).use(invitee.id)
    const [activity] = await noticesTo(inviter, invitee)
    const notification = await Notification.where({ activity_id: activity.id, medium: Notification.MEDIUM.Push })
      .fetch({ withRelated: ['activity', 'activity.reader', 'activity.actor', 'activity.group'] })
    const pushes = []
    mockify(User.prototype, 'sendPushNotification', (text, path) => { pushes.push({ text, path }) })
    try {
      await notification.sendPush()
    } finally {
      unspyify(User.prototype, 'sendPushNotification')
    }
    expect(pushes).to.deep.equal([{
      text: `Nadia New joined ${group.get('name')}, say hi`,
      path: `/groups/${group.get('slug')}/members/${invitee.id}`
    }])
  })

  describe('with a space invitation', () => {
    let space

    beforeEach(async () => {
      space = await factories.group({ type: 'space', parent_id: group.id, accessibility: Group.Accessibility.CLOSED }).save()
    })

    it('tells them once, about the space, when the person joins the parent group too', async () => {
      const invitee = await factories.user().save()
      await joinGroup(group.id, invitee.id, [], null, (await invite(invitee, { to: space })).get('token'))

      expect(await GroupMembership.forPair(invitee, group).fetch()).to.exist
      expect(await GroupMembership.forPair(invitee, space).fetch()).to.exist
      const notices = await noticesTo(inviter, invitee)
      expect(notices.map(n => String(n.get('group_id')))).to.deep.equal([String(space.id)])
      expect(String(notices[0].get('other_group_id'))).to.equal(String(group.id))
    })

    it('tells them when a member of the parent group joins the space with it', async () => {
      const member = await factories.user().save()
      await member.joinGroup(group)
      await joinSpace(member.id, space.id, null, (await invite(member, { to: space })).get('token'))
      expect(await noticesTo(inviter, member)).to.have.length(1)
    })
  })

  describe('and the stewards that someone joined', () => {
    let steward, reasonsFor

    before(async () => {
      steward = await factories.user().save()
      await steward.joinGroup(group, { assignAdministrator: true })
      reasonsFor = async (reader, actor) => (await Activity.where({ reader_id: reader.id, actor_id: actor.id })
        .query(q => q.orderBy('id')).fetchAll()).map(activity => activity.get('meta').reasons[0])
    })

    const finishJoining = async (user, joined = group) => {
      await Group.afterFinishedJoining({ userId: user.id, groupId: joined.id })
      // afterFinishedJoining does not wait for its notifications
      for (let i = 0; i < 40 && (await noticesTo(steward, user, 'memberJoinedGroup')).length === 0; i++) {
        await new Promise(resolve => setTimeout(resolve, 50))
      }
    }

    it('leaves the inviter out of the general notice, as they already know', async () => {
      const invitee = await factories.user().save()
      await joinGroup(group.id, invitee.id, [], null, (await invite(invitee)).get('token'))
      await finishJoining(invitee)
      expect(await reasonsFor(steward, invitee)).to.deep.equal(['memberJoinedGroup'])
      expect(await reasonsFor(inviter, invitee)).to.deep.equal(['invitationAccepted'])
    })

    it('still tells every steward about a join without an invitation', async () => {
      const joiner = await factories.user().save()
      await joinGroup(group.id, joiner.id, [], group.get('access_code'), null)
      await finishJoining(joiner)
      expect(await reasonsFor(steward, joiner)).to.deep.equal(['memberJoinedGroup'])
      expect(await reasonsFor(inviter, joiner)).to.deep.equal(['memberJoinedGroup'])
    })
  })
})
