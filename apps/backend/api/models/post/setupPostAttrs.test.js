import setup from '../../../test/setup'
import factories from '../../../test/setup/factories'
import setupPostAttrs from './setupPostAttrs'

describe('setupPostAttrs', () => {
  let user, group

  before(async () => {
    await setup.clearDb()
    user = await factories.user().save()
    group = await factories.group().save()
    await user.joinGroup(group)
  })

  it('maps meetingLink to meeting_link for events', async () => {
    const startTime = Date.now() + 86400000
    const endTime = startTime + 3600000
    const attrs = await setupPostAttrs(user.id, {
      type: Post.Type.EVENT,
      name: 'Online meetup',
      description: '<p>Join us</p>',
      group_ids: [group.id],
      startTime,
      endTime,
      meetingLink: 'https://zoom.us/j/123456789',
      timezone: 'America/Los_Angeles'
    }, true)

    expect(attrs.meeting_link).to.equal('https://zoom.us/j/123456789')
  })

  describe('making a post public', () => {
    let commons, space, closed, closedSpace

    before(async () => {
      commons = await factories.group({ allow_in_public: true }).save()
      space = await factories.group({ type: 'space', parent_id: commons.id, allow_in_public: false }).save()
      closed = await factories.group({ allow_in_public: false }).save()
      closedSpace = await factories.group({ type: 'space', parent_id: closed.id, allow_in_public: false }).save()
    })

    const isPublicIn = async (groupIds, type = Post.Type.TASK) =>
      (await setupPostAttrs(user.id, { type, name: 'Public?', group_ids: groupIds, isPublic: true }, true)).is_public

    it('is allowed when one of the post\'s groups is in the Commons', async () => {
      expect(await isPublicIn([commons.id])).to.equal(true)
      expect(await isPublicIn([closed.id, commons.id])).to.equal(true)
    })

    it('is allowed in a space whose parent group is in the Commons, for a task or any other post', async () => {
      expect(await isPublicIn([space.id])).to.equal(true)
      expect(await isPublicIn([space.id], Post.Type.DISCUSSION)).to.equal(true)
    })

    it('is not allowed when neither the groups nor a space\'s parent are in the Commons', async () => {
      expect(await isPublicIn([closed.id])).to.equal(false)
      expect(await isPublicIn([closedSpace.id])).to.equal(false)
    })
  })
})
