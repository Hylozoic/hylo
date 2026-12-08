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

    it('is allowed in a space, because a space is in the Commons when its parent group is (for a task or any other post)', async () => {
      expect(await isPublicIn([space.id])).to.equal(true)
      expect(await isPublicIn([space.id], Post.Type.DISCUSSION)).to.equal(true)
    })

    it('is not allowed when neither the groups nor a space\'s parent are in the Commons', async () => {
      expect(await isPublicIn([closed.id])).to.equal(false)
      expect(await isPublicIn([closedSpace.id])).to.equal(false)
      expect(await isPublicIn([closedSpace.id], Post.Type.DISCUSSION)).to.equal(false)
    })

    it('is kept when the post is edited in the Commons, and dropped outside it', async () => {
      const kept = await setupPostAttrs(user.id, { type: Post.Type.TASK, name: 'Edited', group_ids: [space.id], isPublic: true })
      expect(kept.is_public).to.equal(true)
      const dropped = await setupPostAttrs(user.id, { type: Post.Type.TASK, name: 'Edited', group_ids: [closedSpace.id], isPublic: true })
      expect(dropped.is_public).to.equal(false)
    })

    describe('in a hidden group or space', () => {
      let hidden, hiddenSpace, spaceOfHidden

      before(async () => {
        hidden = await factories.group({ allow_in_public: true, visibility: Group.Visibility.HIDDEN }).save()
        hiddenSpace = await factories.group({ type: 'space', parent_id: commons.id, visibility: Group.Visibility.HIDDEN }).save()
        spaceOfHidden = await factories.group({ type: 'space', parent_id: hidden.id, visibility: Group.Visibility.PROTECTED }).save()
      })

      it('is not allowed in a hidden group, even one in the Commons', async () => {
        expect(await isPublicIn([hidden.id])).to.equal(false)
      })

      it('is not allowed in a hidden space, even under a group in the Commons', async () => {
        expect(await isPublicIn([hiddenSpace.id])).to.equal(false)
      })

      it('is not allowed in a space whose parent group is hidden', async () => {
        expect(await isPublicIn([spaceOfHidden.id])).to.equal(false)
      })

      it('is not allowed when the post is also in a visible group', async () => {
        expect(await isPublicIn([commons.id, hidden.id])).to.equal(false)
        expect(await isPublicIn([closed.id, hiddenSpace.id])).to.equal(false)
      })

      it('is turned off when the post is edited', async () => {
        const attrs = await setupPostAttrs(user.id, { type: Post.Type.TASK, name: 'Edited', group_ids: [hiddenSpace.id], isPublic: true })
        expect(attrs.is_public).to.equal(false)
      })

      it('is still allowed in a visible space of a group in the Commons', async () => {
        const visibleSpace = await factories.group({ type: 'space', parent_id: commons.id, visibility: Group.Visibility.PUBLIC }).save()
        expect(await isPublicIn([visibleSpace.id])).to.equal(true)
      })
    })

    it('stays off when the author doesn\'t choose it', async () => {
      const attrs = await setupPostAttrs(user.id, { type: Post.Type.TASK, name: 'Private', group_ids: [commons.id], isPublic: false }, true)
      expect(attrs.is_public).to.equal(false)
    })
  })
})
