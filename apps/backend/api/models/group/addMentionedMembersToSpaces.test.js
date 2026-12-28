import setup from '../../../test/setup'
import factories from '../../../test/setup/factories'
import createPost from '../post/createPost'
import updatePost from '../post/updatePost'
import createComment from '../comment/createComment'

const mention = user => `<p>Hi <span class="mention" data-type="mention" data-id="${user.id}" data-label="x">x</span></p>`

describe('adding @mentioned parent-group members to a space', function () {
  let author, parent, space

  const newUser = () => factories.user().save()
  const newParentMember = async () => {
    const user = await newUser()
    await parent.addMembers([user.id])
    return user
  }
  const newSpace = async (attrs = {}) => {
    const created = await factories.group({
      type: 'space',
      parent_id: parent.id,
      slug: `mention-space-${Math.random().toString(36).slice(2)}`,
      active: true,
      visibility: Group.Visibility.PUBLIC,
      accessibility: Group.Accessibility.OPEN,
      ...attrs
    }).save()
    await created.addMembers([author.id])
    return created
  }
  const isActiveMember = (user, group) => GroupMembership.hasActiveMembership(user, group)
  const post = (description, groups = [space], attrs = {}) =>
    createPost(author.id, { type: 'chat', description, group_ids: groups.map(g => g.id), ...attrs })
  const edit = (id, description, attrs = {}) =>
    updatePost(author.id, id, { type: 'chat', description, group_ids: [space.id], ...attrs })
  const mentionActivities = (user, postId) => Activity.query(q => q.where({ reader_id: user.id, post_id: postId })).fetchAll()

  before(async function () {
    await setup.clearDb()
    author = await newUser()
    parent = await factories.group().save()
    await parent.addMembers([author.id])
    space = await newSpace()
  })

  describe('in an eligible space', function () {
    it('adds the person when a post is created, with the auto-add settings', async function () {
      const user = await newParentMember()
      const parentMembership = await GroupMembership.forPair(user, parent).fetch()
      parentMembership.addSetting({ postNotifications: 'important', digestFrequency: 'weekly', sendEmail: false })
      await parentMembership.save()
      const before = (await Group.find(space.id)).get('num_members')

      const created = await post(mention(user))

      const membership = await GroupMembership.forPair(user, space).fetch()
      expect(membership.getSetting('showJoinForm')).to.equal(false)
      expect(membership.getSetting('postNotifications')).to.equal('important')
      expect(membership.getSetting('digestFrequency')).to.equal('weekly')
      expect(membership.getSetting('sendEmail')).to.equal(false)
      expect((await Group.find(space.id)).get('num_members')).to.equal(before + 1)
      expect(await Post.isVisibleToUser(created.id, user.id)).to.not.equal(undefined)

      // They get the same mention notification as a member
      await Post.createActivities({ postId: created.id })
      const [activity] = (await mentionActivities(user, created.id)).models
      expect(activity.get('meta').reasons).to.include('mention')
      await activity.load('reader')
      const media = await Activity.generateNotificationMedia(activity)
      expect(media).to.include(Notification.MEDIUM.Push)
      expect(media).to.include(Notification.MEDIUM.InApp)
    })

    it('adds and notifies only the people newly mentioned in an edit', async function () {
      const early = await newUser()
      const created = await post(mention(early))
      await parent.addMembers([early.id])
      const late = await newParentMember()

      await edit(created.id, mention(early) + mention(late))

      expect(await isActiveMember(early, space)).to.equal(false)
      expect(await isActiveMember(late, space)).to.equal(true)
      expect((await mentionActivities(late, created.id)).models[0].get('meta').reasons).to.deep.equal(['mention'])
    })

    it('does not add back someone who left after being mentioned, on edit or on a new mention', async function () {
      const user = await newParentMember()
      const created = await post(mention(user))
      expect(await isActiveMember(user, space)).to.equal(true)
      await (await Group.find(space.id)).removeMembers([user.id])

      await edit(created.id, mention(user) + '<p>edited</p>')
      expect(await isActiveMember(user, space)).to.equal(false)

      // Same rule as auto-add: people who left or were removed stay out
      await post(mention(user))
      expect(await isActiveMember(user, space)).to.equal(false)
    })

    it('adds back someone whose space membership ended because they left the parent group', async function () {
      const user = await newParentMember()
      await space.addMembers([user.id])
      await parent.removeMembers([user.id])
      expect(await isActiveMember(user, space)).to.equal(false)
      await parent.addMembers([user.id])

      await post(mention(user))
      expect(await isActiveMember(user, space)).to.equal(true)
    })

    it('adds and notifies the person when a comment is created', async function () {
      const user = await newParentMember()
      const created = await post('<p>hello</p>')
      const comment = await createComment(author.id, { text: mention(user), post: await Post.find(created.id) })

      expect(await isActiveMember(user, space)).to.equal(true)
      const activity = await Activity.where({ reader_id: user.id, comment_id: comment.id }).fetch()
      expect(activity.get('meta').reasons).to.include('commentMention')
    })

    it('adds someone once when two messages mention them at the same time', async function () {
      const user = await newParentMember()
      const other = await newParentMember()
      await Promise.all([post(mention(user)), post(mention(user) + mention(other))])
      expect(await isActiveMember(user, space)).to.equal(true)
      expect(await isActiveMember(other, space)).to.equal(true)
    })

    it('does not add people who are not active members of the parent group', async function () {
      const outsider = await newUser()
      const formerMember = await newParentMember()
      await parent.removeMembers([formerMember.id])
      const created = await post(mention(outsider) + mention(formerMember))
      await edit(created.id, mention(outsider) + mention(formerMember) + '<p>more</p>')
      await createComment(author.id, { text: mention(outsider), post: await Post.find(created.id) })

      expect(await isActiveMember(outsider, space)).to.equal(false)
      expect(await isActiveMember(formerMember, space)).to.equal(false)
    })

    it('does not add someone who blocked the author', async function () {
      const user = await newParentMember()
      await BlockedUser.create(user.id, author.id)
      await post(mention(user))
      expect(await isActiveMember(user, space)).to.equal(false)
    })

    it('does not add anyone when the author is not in the space', async function () {
      const user = await newParentMember()
      const stranger = await newParentMember()
      await createPost(stranger.id, { type: 'chat', description: mention(user), group_ids: [space.id] })
      expect(await isActiveMember(user, space)).to.equal(false)
    })

    it('does not add someone who can already read the post through another of its groups', async function () {
      const user = await newParentMember()
      await post(mention(user), [space, parent], { type: 'discussion', name: 'Cross-posted' })
      expect(await isActiveMember(user, space)).to.equal(false)
    })

    it('does not add anyone for a silent post', async function () {
      const user = await newParentMember()
      await parent.addMembers([author.id], { assignAdministrator: true })
      await post(mention(user), [space], { silent: true })
      expect(await isActiveMember(user, space)).to.equal(false)
    })

    it('still saves the post when adding someone fails', async function () {
      const user = await newParentMember()
      const calls = []
      const original = Group.addParentMembersToSpace
      Group.addParentMembersToSpace = async (...args) => {
        calls.push(args)
        throw new Error('nope')
      }
      try {
        const created = await post(mention(user))
        expect(created.id).to.be.a('string')
      } finally {
        Group.addParentMembersToSpace = original
      }
      expect(calls.length).to.equal(1)
    })
  })

  describe('in a space that is not eligible', function () {
    const cases = {
      'restricted (request to join)': () => ({ accessibility: Group.Accessibility.RESTRICTED }),
      'invite-only': () => ({ accessibility: Group.Accessibility.CLOSED }),
      hidden: () => ({ visibility: Group.Visibility.HIDDEN }),
      'role-gated': () => ({ required_roles: [1] }),
      paid: () => ({ paywall: true }),
      draft: () => ({ status: Group.Status.DRAFT }),
      archived: () => ({ status: Group.Status.ARCHIVED }),
      'without a parent': () => ({ parent_id: null }),
      'not a space': () => ({ type: null })
    }

    Object.entries(cases).forEach(([name, attrs]) => {
      it(`adds nobody from a post, an edit or a comment: ${name}`, async function () {
        const user = await newParentMember()
        const other = await newSpace(attrs())
        const created = await post(mention(user), [other])
        const plain = await post('<p>plain</p>', [other])
        await edit(plain.id, mention(user), { group_ids: [other.id] })
        await createComment(author.id, { text: mention(user), post: await Post.find(created.id) })
        expect(await isActiveMember(user, other)).to.equal(false)
      })
    })

    it('adds nobody to a track or funding round space', async function () {
      const track = await new Track({ created_at: new Date() }).save()
      expect((await Group.find((await newSpace()).id)).mentionsAddMembers()).to.equal(true)
      expect((await Group.find((await newSpace({ track_id: track.id })).id)).mentionsAddMembers()).to.equal(false)
      expect(new Group({ ...space.attributes, funding_round_id: '1' }).mentionsAddMembers()).to.equal(false)
    })
  })
})
