import setup from '../../../test/setup'
import factories from '../../../test/setup/factories'
import { mockify, unspyify } from '../../../test/setup/helpers'
import createPost from '../post/createPost'
import updatePost from '../post/updatePost'
import createComment from '../comment/createComment'
import updateComment from '../comment/updateComment'
import RedisClient from '../../services/RedisClient'
import { createRequestHandler } from '../../graphql'

const mention = user => `<p>Hi <span class="mention" data-type="mention" data-id="${user.id}" data-label="x">x</span></p>`

describe('mentions of parent-group members who are not in the space', function () {
  let author, parent, space, InApp, Push, EmailMedium
  const env = {}

  const newUser = attrs => factories.user(attrs).save()
  const newParentMember = async (settings = {}, attrs) => {
    const user = await newUser(attrs)
    await parent.addMembers([user.id])
    const membership = await GroupMembership.forPair(user, parent).fetch()
    membership.addSetting({ sendEmail: true, sendPushNotifications: true, postNotifications: 'all', ...settings })
    await membership.save()
    return user
  }
  const newSpace = async (attrs = {}) => {
    const created = await factories.group({
      type: 'space',
      parent_id: parent.id,
      slug: `${parent.get('slug')}-space-${Math.random().toString(36).slice(2)}`,
      active: true,
      visibility: Group.Visibility.PROTECTED,
      accessibility: Group.Accessibility.OPEN,
      ...attrs
    }).save()
    await created.addMembers([author.id])
    return created
  }
  const newPost = async (description, { groups = [space], authorId = author.id, ...attrs } = {}) => {
    const post = await createPost(authorId, { type: 'chat', description, group_ids: groups.map(g => g.id), ...attrs })
    await Post.createActivities({ postId: post.id })
    return post
  }
  const discussion = (description, opts) => newPost(description, { type: 'discussion', name: 'A post', ...opts })
  const edit = (id, description, attrs = {}) =>
    updatePost(author.id, id, { type: 'chat', description, group_ids: [space.id], ...attrs })
  const comment = async (post, text) => createComment(author.id, { text, post: await Post.find(post.id) })

  const activitiesFor = (user, where) => Activity.query(q => q.where({ reader_id: user.id, ...where }).orderBy('id')).fetchAll()
  // The media of every notification made for this person, one array per activity
  const mediaFor = async (user, where) => {
    const activities = await activitiesFor(user, where)
    return Promise.all(activities.map(async activity =>
      (await Notification.where({ activity_id: activity.id }).fetchAll()).map(n => n.get('medium')).sort()))
  }
  const membershipRows = (user, group) => bookshelf.knex('group_memberships').where({ user_id: user.id, group_id: group.id })

  const spacePath = () => `/groups/mention-parent/spaces/${space.get('slug').replace('mention-parent-', '')}`

  before(async function () {
    ;['EMAIL_NOTIFICATIONS_ENABLED', 'PUSH_NOTIFICATIONS_ENABLED'].forEach(key => {
      env[key] = process.env[key]
      process.env[key] = 'true'
    })
    InApp = Notification.MEDIUM.InApp
    Push = Notification.MEDIUM.Push
    EmailMedium = Notification.MEDIUM.Email
    await setup.clearDb()
    author = await newUser({ name: 'Ada Author' })
    parent = await factories.group({ slug: 'mention-parent', name: 'Parent' }).save()
    await parent.addMembers([author.id])
    space = await newSpace({ name: 'The Space' })
  })

  after(async function () {
    Object.entries(env).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    })
    await setup.clearDb()
  })

  describe('in an eligible space', function () {
    it('notifies them of a post by in-app, push and email, without adding them or making them follow it', async function () {
      const user = await newParentMember()
      const post = await discussion(mention(user))

      expect(await mediaFor(user, { post_id: post.id })).to.deep.equal([[InApp, Push, EmailMedium]])
      expect(await membershipRows(user, space)).to.deep.equal([])
      expect(await post.isFollowed(user.id)).to.equal(false)
      expect(await Post.isVisibleToUser(post.id, user.id)).to.equal(false)
    })

    it('sends no immediate email for a chat, as for members', async function () {
      const user = await newParentMember()
      const member = await newParentMember()
      await space.addMembers([member.id])
      const post = await newPost(mention(user) + mention(member))

      expect(await mediaFor(user, { post_id: post.id })).to.deep.equal([[InApp, Push]])
      expect(await mediaFor(member, { post_id: post.id })).to.deep.equal([[InApp, Push]])
      expect(await membershipRows(user, space)).to.deep.equal([])
    })

    it('notifies them of a comment by in-app and push, without adding them or making them follow the post', async function () {
      const user = await newParentMember()
      const post = await discussion('<p>hello</p>')
      const created = await comment(post, mention(user))

      expect(await mediaFor(user, { comment_id: created.id })).to.deep.equal([[InApp, Push]])
      const [activity] = (await activitiesFor(user)).models
      expect(activity.get('meta').reasons).to.deep.equal(['commentMention'])
      expect(activity.get('group_id')).to.equal(space.id)
      expect(await membershipRows(user, space)).to.deep.equal([])
      expect(await post.isFollowed(user.id)).to.equal(false)
    })

    it('follows the parent-group channel settings', async function () {
      const noEmail = await newParentMember({ sendEmail: false })
      const noPush = await newParentMember({ sendPushNotifications: false })
      const important = await newParentMember({ postNotifications: 'important' })
      const none = await newParentMember({ postNotifications: 'none' })
      const all = [noEmail, noPush, important, none].map(mention).join('')
      const post = await discussion(all)
      const chat = await newPost(all)
      const created = await comment(post, all)

      const media = async user => (await Promise.all([
        mediaFor(user, { post_id: post.id, comment_id: null }),
        mediaFor(user, { post_id: chat.id }),
        mediaFor(user, { comment_id: created.id })
      ])).flat()
      expect(await media(noEmail)).to.deep.equal([[InApp, Push], [InApp, Push], [InApp, Push]])
      expect(await media(noPush)).to.deep.equal([[InApp, EmailMedium], [InApp], [InApp]])
      expect(await media(important)).to.deep.equal([[InApp, Push, EmailMedium], [InApp, Push], [InApp, Push]])
      // As for a member: postNotifications covers new posts and chats, not comments
      expect(await media(none)).to.deep.equal([[], [], [InApp, Push]])
    })

    it('sends them nothing else from the space', async function () {
      const user = await newParentMember()
      const mentioned = await discussion(mention(user))
      await comment(mentioned, mention(user))
      const before = (await activitiesFor(user)).length
      expect(before).to.equal(2)

      await comment(mentioned, '<p>another comment</p>')
      await discussion('<p>another post</p>')
      await newPost('<p>another chat</p>')
      expect((await activitiesFor(user)).length).to.equal(before)
    })

    it('leaves out the announcement email and push when the post is also an announcement', async function () {
      const user = await newParentMember()
      await parent.addMembers([author.id], { assignAdministrator: true })
      const post = await discussion(mention(user), { announcement: true })
      const [activity] = (await activitiesFor(user, { post_id: post.id })).models
      expect(Notification.priorityReason(activity.get('meta').reasons)).to.equal('mention')
    })

    it('notifies people newly mentioned in an edit the way it notifies members, once', async function () {
      const early = await newParentMember()
      const late = await newParentMember({ postNotifications: 'none' })
      const member = await newParentMember()
      await space.addMembers([member.id])
      const post = await newPost(mention(early))
      const text = mention(early) + mention(late) + mention(member)

      await edit(post.id, text)
      // Members mentioned in an edit get every channel they have on, even for a chat
      expect(await mediaFor(member, { post_id: post.id })).to.deep.equal([[InApp, Push], [InApp, Push, EmailMedium]])
      expect(await mediaFor(late, { post_id: post.id })).to.deep.equal([[InApp, Push, EmailMedium]])
      expect(await mediaFor(early, { post_id: post.id })).to.deep.equal([[InApp, Push]])
      expect(await membershipRows(late, space)).to.deep.equal([])
      expect(await post.isFollowed(late.id)).to.equal(false)

      // Removing and adding the mention, or joining, does not notify them again
      await edit(post.id, '<p>nobody</p>')
      await edit(post.id, text)
      await space.addMembers([late.id])
      await edit(post.id, text + '<p>more</p>')
      expect((await activitiesFor(late, { post_id: post.id })).length).to.equal(1)
      expect(await post.isFollowed(late.id)).to.equal(true)
    })

    it('does not notify someone mentioned in a silent post, then or when it is edited', async function () {
      const user = await newParentMember()
      await parent.addMembers([author.id], { assignAdministrator: true })
      const post = await createPost(author.id, { type: 'chat', description: mention(user), group_ids: [space.id], silent: true })
      await edit(post.id, mention(user) + '<p>more</p>')
      expect((await activitiesFor(user)).length).to.equal(0)
    })

    it('does not make someone mentioned in a comment edit follow the post', async function () {
      const user = await newParentMember()
      const post = await discussion('<p>hello</p>')
      const created = await comment(post, '<p>hi</p>')
      await updateComment(author.id, created.id, { text: mention(user) })
      expect(await post.isFollowed(user.id)).to.equal(false)
      expect((await activitiesFor(user)).length).to.equal(0)
    })

    it('sends nothing to people who left or were removed', async function () {
      const user = await newParentMember()
      await space.addMembers([user.id])
      await space.removeMembers([user.id])
      const post = await discussion(mention(user))
      await comment(post, mention(user))
      const other = await discussion('<p>plain</p>')
      await edit(other.id, mention(user), { type: 'discussion', name: 'A post' })
      expect((await mediaFor(user)).flat()).to.deep.equal([])
    })

    it('sends nothing when either person has blocked the other', async function () {
      const blocker = await newParentMember()
      const blocked = await newParentMember()
      await BlockedUser.create(blocker.id, author.id)
      await BlockedUser.create(author.id, blocked.id)
      const text = mention(blocker) + mention(blocked)
      const post = await discussion(text)
      await comment(post, text)
      const other = await newPost('<p>plain</p>')
      await edit(other.id, text)

      for (const user of [blocker, blocked]) {
        expect((await activitiesFor(user)).length).to.equal(0)
        expect(await post.isFollowed(user.id)).to.equal(false)
      }
    })
  })

  // On dev anyone mentioned who isn't in the group gets an in-app notification and follows the post
  const expectUnchanged = async (user, group) => {
    const post = await discussion(mention(user), { groups: [group] })
    const chat = await newPost(mention(user), { groups: [group] })
    const plain = await newPost('<p>plain</p>', { groups: [group] })
    await edit(plain.id, mention(user), { group_ids: [group.id] })
    const other = await discussion('<p>plain</p>', { groups: [group] })
    const created = await comment(other, mention(user))

    expect(await mediaFor(user, { post_id: post.id })).to.deep.equal([[InApp]])
    expect(await mediaFor(user, { post_id: chat.id })).to.deep.equal([[InApp]])
    expect(await mediaFor(user, { post_id: plain.id })).to.deep.equal([[InApp]])
    expect(await mediaFor(user, { comment_id: created.id })).to.deep.equal([[InApp]])
    expect(await membershipRows(user, group)).to.deep.equal([])
  }

  describe('people and spaces that do not qualify', function () {
    it('someone outside the parent group gets in-app only', async function () {
      await expectUnchanged(await newUser(), space)
    })

    it('someone who left the parent group gets in-app only', async function () {
      const user = await newParentMember()
      await parent.removeMembers([user.id])
      await expectUnchanged(user, space)
    })

    it('gets in-app only when the author is not in the space', async function () {
      const user = await newParentMember()
      const stranger = await newParentMember()
      const post = await discussion(mention(user), { authorId: stranger.id })
      expect(await mediaFor(user, { post_id: post.id })).to.deep.equal([[InApp]])
    })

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
      it(`gets in-app only: ${name}`, async function () {
        await expectUnchanged(await newParentMember(), await newSpace(attrs()))
      })
    })

    it('excludes track and funding round spaces', async function () {
      const track = await new Track({ created_at: new Date() }).save()
      expect((await newSpace()).mentionsNotifyParentMembers()).to.equal(true)
      await expectUnchanged(await newParentMember(), await newSpace({ track_id: track.id }))
      expect(new Group({ ...space.attributes, funding_round_id: '1' }).mentionsNotifyParentMembers()).to.equal(false)
    })
  })

  describe('links and email', function () {
    let sent, pushes, originalPush
    const relations = ['activity', 'activity.post', 'activity.post.user', 'activity.post.groups', 'activity.post.tags',
      'activity.comment', 'activity.comment.user', 'activity.comment.media', 'activity.comment.post', 'activity.comment.post.groups',
      'activity.reader', 'activity.actor', 'activity.group']
    const sendAll = async (user) => {
      for (const activity of (await activitiesFor(user)).models) {
        const notifications = await Notification.where({ activity_id: activity.id }).fetchAll({ withRelated: relations })
        for (const notification of notifications.models) await notification.send()
      }
    }

    beforeEach(function () {
      sent = []
      pushes = []
      mockify(Email, 'sendPostMentionNotification', args => { sent.push(args); return true })
      mockify(Email, 'sendCommentDigest', args => { sent.push(args); return true })
      originalPush = User.prototype.sendPushNotification
      User.prototype.sendPushNotification = async function (alert, path, { heading } = {}) { pushes.push({ alert, path, heading }); return true }
    })

    afterEach(function () {
      unspyify(Email, 'sendPostMentionNotification')
      unspyify(Email, 'sendCommentDigest')
      User.prototype.sendPushNotification = originalPush
    })

    it('link to the post inside the space, by push and email', async function () {
      const user = await newParentMember({}, { settings: { comment_notifications: 'both' } })
      const post = await discussion(mention(user))
      const chat = await newPost(mention(user))
      const created = await comment(post, mention(user))
      await sendAll(user)

      const paths = [
        `${spacePath()}/all/post/${post.id}`,
        `${spacePath()}/chat?postId=${chat.id}`,
        `${spacePath()}/all/post/${post.id}?commentId=${created.id}`
      ]
      expect(pushes.map(p => p.path)).to.deep.equal(paths)
      expect(pushes.map(p => p.heading)).to.deep.equal(['The Space', 'The Space', 'The Space'])

      expect(sent.length).to.equal(1)
      expect(sent[0].email).to.equal(user.get('email'))
      expect(sent[0].data.post.url).to.contain(paths[0])
      // A reply would add a comment to a post they can't read
      expect(sent[0].sender).to.deep.equal({ name: 'Ada Author (via Hylo)' })
    })

    it('keeps the reply address in a member’s mention email', async function () {
      const member = await newParentMember()
      await space.addMembers([member.id])
      await discussion(mention(member))
      await sendAll(member)
      expect(sent[0].sender.reply_to).to.be.a('string')
    })

    it('emails comment mentions in the comment digest: only those comments, following both settings', async function () {
      const both = { settings: { comment_notifications: 'both' } }
      const user = await newParentMember({}, both)
      const parentEmailOff = await newParentMember({ sendEmail: false }, both)
      const commentEmailOff = await newParentMember({}, { settings: { comment_notifications: 'push' } })
      const outsider = await newParentMember({}, both)
      const blocker = await newParentMember({}, both)
      await BlockedUser.create(blocker.id, author.id)
      const post = await discussion('<p>hello</p>')
      await comment(post, '<p>first</p>')
      const mentioning = await comment(post, [user, parentEmailOff, commentEmailOff, blocker].map(mention).join(''))
      await comment(post, '<p>last</p>')
      await bookshelf.knex('posts').where('id', post.id).update({ updated_at: new Date() })
      await (await RedisClient.create()).del(Comment.sendDigests.REDIS_TIMESTAMP_KEY)
      await Comment.sendDigests()

      const to = person => sent.filter(email => email.email === person.get('email'))
      expect(to(user).length).to.equal(1)
      expect(to(user)[0].data.comments.map(c => c.id)).to.deep.equal([mentioning.id])
      expect(to(user)[0].data.thread_url).to.contain(`${spacePath()}/all/post/${post.id}?commentId=${mentioning.id}`)
      expect(to(user)[0].sender).to.deep.equal({ name: 'Parent > The Space (via Hylo)' })
      ;[parentEmailOff, commentEmailOff, outsider, blocker].forEach(person => expect(to(person)).to.deep.equal([]))
    })
  })

  describe('GraphQL', function () {
    const query = async (user, document) => {
      const { executionResult } = await createRequestHandler().inject({
        document,
        serverContext: { req: { session: { userId: user.id }, user, headers: {} }, res: factories.mock.response() }
      })
      expect(executionResult.errors).to.equal(undefined)
      return executionResult.data
    }

    it('leaves people with an inactive membership out of the list, and only there', async function () {
      const group = await newSpace()
      const never = await newParentMember()
      const left = await newParentMember()
      await group.addMembers([left.id])
      await group.removeMembers([left.id])
      const people = async args =>
        (await query(author, `{ people(first: 100, groupIds: ["${parent.id}"], excludeGroupId: "${group.id}"${args}) { items { id } } }`)).people.items.map(p => p.id)

      const offered = await people(', excludeFormerMembers: true')
      expect(offered).to.include(never.id)
      expect(offered).to.not.include(left.id)
      expect(offered).to.not.include(author.id)
      expect(await people('')).to.include.members([never.id, left.id])
    })

    it('says who can mention people outside the space', async function () {
      const user = await newParentMember()
      const document = `{ group(id: "${space.id}") { mentionsNotifyParentMembers } }`
      expect((await query(author, document)).group.mentionsNotifyParentMembers).to.equal(true)
      expect((await query(user, document)).group.mentionsNotifyParentMembers).to.equal(false)
    })

    it('gives the in-app list the space, its parent and the message, but the post itself stays unreadable', async function () {
      const user = await newParentMember()
      const post = await discussion(mention(user))
      await comment(post, mention(user))
      const { notifications, post: readable } = await query(user, `{
        notifications(first: 10) { items { activity { action post { id title } comment { text } group { name parentGroup { slug } } } } }
        post(id: "${post.id}") { id }
      }`)

      expect(notifications.items.map(n => n.activity.action).sort()).to.deep.equal(['commentMention', 'mention'])
      notifications.items.forEach(({ activity }) => {
        // The web builds the link from these: /groups/:parent/spaces/:space/...
        expect(activity.group).to.deep.equal({ name: 'The Space', parentGroup: { slug: 'mention-parent' } })
        expect(activity.post).to.deep.equal({ id: post.id, title: 'A post' })
        if (activity.action === 'commentMention') expect(activity.comment.text).to.contain('Hi')
      })
      expect(readable).to.equal(null)
    })
  })
})
