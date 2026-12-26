/* eslint-disable no-unused-expressions */
import setup from '../../../test/setup'
import factories from '../../../test/setup/factories'
import { assignAdministrator } from '../../../test/setup/roleHelpers'
import RedisClient from '../../services/RedisClient'
import { pinPost, removeProposalVote, addProposalVote, swapProposalVote, setProposalOptions, updateProposalOptions, deletePost, fulfillPost, unfulfillPost, completePost, followPost, unfollowPost } from './post'
import { mockify, spyify, unspyify } from '../../../test/setup/helpers'

describe('pinPost', () => {
  var user, group, post, view

  before(function () {
    user = factories.user()
    group = factories.group()
    post = factories.post()
    return Promise.join(group.save(), user.save(), post.save())
      .then(() => group.posts().attach(post))
      .then(() => user.joinGroup(group, { assignAdministrator: true }))
      .then(() => GroupView.forge({
        group_id: group.id,
        type: GroupView.Type.ALL,
        order: 0
      }).save())
      .then(v => { view = v })
  })

  it('pins a post to the view', () => {
    return pinPost(user.id, post.id, view.id)
      .then(() => GroupViewPin.find(view.id, post.id))
      .then(pin => {
        expect(pin).to.exist
        expect(pin.get('pinned_at').getTime()).to.be.closeTo(new Date().getTime(), 2000)
      })
  })

  it('unpins a post when already pinned', () => {
    return pinPost(user.id, post.id, view.id)
      .then(() => GroupViewPin.find(view.id, post.id))
      .then(pin => {
        expect(pin).to.equal(null)
      })
  })

  it('rejects if user is not a moderator', () => {
    return pinPost('777', post.id, view.id)
      .then(() => expect.fail('should reject'))
      .catch(e => expect(e.message).to.match(/don't have permission/))
  })

  it("rejects if the post is not in the view's group", () => {
    return pinPost(user.id, '919191', view.id)
      .then(() => expect.fail('should reject'))
      .catch(e => expect(e.message).to.match(/Couldn't find post in this group/))
  })

  it('rejects a fourth pin', async () => {
    const capView = await GroupView.forge({
      group_id: group.id,
      type: GroupView.Type.DISCUSSIONS,
      order: 1
    }).save()
    const extra = []
    for (let i = 0; i < 3; i++) {
      extra.push(await factories.post().save())
    }
    await group.posts().attach(extra)
    for (const p of extra) {
      await pinPost(user.id, p.id, capView.id)
    }
    const fourth = await factories.post().save()
    await group.posts().attach(fourth)
    try {
      await pinPost(user.id, fourth.id, capView.id)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.match(/up to 3 posts/)
    }
  })
})

describe('ProposalVote', () => {
  var user, post, option1, option2, option3, option4, option5, optionId, optionId2, g1

  before(function () {
    user = factories.user()
    post = factories.post({ type: 'proposal' })
    g1 = factories.group({ active: true })
    return Promise.join(user.save(), post.save(), g1.save())
      .then(() => user.joinGroup(g1))
      .then(() => post.groups().attach(g1.id))
      .then(async () => {
        option1 = { post_id: post.id, text: 'option1' }
        option2 = { post_id: post.id, text: 'option2' }
        option3 = { post_id: post.id, text: 'third' }
        option4 = { post_id: post.id, text: 'fourth' }
        option5 = { post_id: post.id, text: 'five' }
        await post.save({ user_id: user.id, proposal_status: Post.Proposal_Status.DISCUSSION }, { patch: true })

        return post.setProposalOptions({ options: [option1, option2] })
      })
      .then(async (result) => {
        const rows = result.filter((res) => (res.command === 'INSERT'))[0].rows
        optionId = rows[0].id
        optionId2 = rows[1].id
        await post.save({ proposal_status: Post.Proposal_Status.VOTING }, { patch: true })
      })
  })

  it('adds a vote', () => {
    return addProposalVote({ userId: user.id, postId: post.id, optionId })
      .then(() => post.proposalVotes().fetch())
      .then(votes => {
        expect(votes.length).to.equal(1)
      })
  })

  it('removes the vote', async () => {
    // Remove the vote that was added in "adds a vote" test
    await removeProposalVote({ userId: user.id, postId: post.id, optionId })
    const votes = await post.proposalVotes().fetch()
    expect(votes.length).to.equal(0)
  })

  it('swaps a vote', () => {
    return swapProposalVote({ userId: user.id, postId: post.id, removeOptionId: optionId, addOptionId: optionId2 })
      .then(() => post.proposalVotes().fetch())
      .then(votes => {
        expect(parseInt(votes.models[0].attributes.option_id)).to.equal(optionId2)
      })
  })

  it('rejects if user is not authorized', () => {
    return addProposalVote({ userId: '777', postId: post.id, optionId })
      .then(() => expect.fail('should reject'))
      .catch(e => expect(e).to.match(/You don't have permission to vote on this post/))
  })

  it('allows the proposal options to be set', async () => {
    await removeProposalVote({ userId: user.id, postId: post.id, optionId: optionId2 })
    await post.save({ proposal_status: Post.Proposal_Status.DISCUSSION }, { patch: true })
    return setProposalOptions({ userId: user.id, postId: post.id, options: [option3, option4] })
      .then(() => post.proposalOptions().fetch())
      .then(options => {
        expect(options.models[0].attributes.text).to.equal(option3.text)
      })
  })

  it('allows the proposal options to be updated', async () => {
    await post.save({ proposal_status: Post.Proposal_Status.DISCUSSION }, { patch: true })
    const currentOptions = await post.proposalOptions().fetch()
    const option3Model = currentOptions.models[0]
    return updateProposalOptions({ userId: user.id, postId: post.id, options: [{ id: option3Model.get('id'), text: option3Model.get('text') }, option5] })
      .then(() => post.proposalOptions().fetch())
      .then(options => {
        expect(options.models[0].attributes.text).to.equal(option3.text)
        expect(options.models[1].attributes.text).to.equal(option5.text)
      })
  })

  it('does not allow proposal options to be updated if the proposal_status is not "discussion"', async () => {
    await post.save({ proposal_status: Post.Proposal_Status.VOTING }, { patch: true })
    return setProposalOptions({ userId: user.id, postId: post.id, options: [option1, option2] })
      .then(() => expect.fail('should reject'))
      .catch(e => expect(e).to.match(/Proposal options cannot be changed unless the proposal is in 'discussion'/))
  })

  it('does not allow adding a vote if the proposal_status is not "voting"', async () => {
    await post.save({ proposal_status: Post.Proposal_Status.COMPLETED }, { patch: true })
    return addProposalVote({ userId: user.id, postId: post.id, optionId })
      .then(() => expect.fail('should reject'))
      .catch(e => expect(e).to.match(/Cannot vote on a proposal that is in discussion or completed/))
  })

  it('does not allow removing a vote if the proposal_status is not "voting"', async () => {
    await post.save({ proposal_status: Post.Proposal_Status.COMPLETED }, { patch: true })
    return removeProposalVote({ userId: user.id, postId: post.id, optionId })
      .then(() => expect.fail('should reject'))
      .catch(e => expect(e).to.match(/Cannot vote on a proposal that is in discussion or completed/))
  })

  it('does not allow swapping a vote if the proposal_status is not "voting"', async () => {
    await post.save({ proposal_status: Post.Proposal_Status.COMPLETED }, { patch: true })
    return swapProposalVote({ userId: user.id, postId: post.id, removeOptionId: optionId, addOptionId: optionId2 })
      .then(() => expect.fail('should reject'))
      .catch(e => expect(e).to.match(/Cannot vote on a proposal that is in discussion or completed/))
  })
})

describe('ProposalVote repeated', () => {
  let user, post, optionId, otherOptionId

  const votesFor = id => ProposalVote.where({ post_id: post.id, user_id: user.id, option_id: id }).fetchAll()
  const voteEvents = () => bookshelf.knex('activity_events').where({ event_type: 'proposal_vote', user_id: user.id })

  async function firstVoteEvent () {
    for (let attempt = 0; attempt < 25; attempt++) {
      const rows = await voteEvents()
      if (rows.length > 0) return rows[0]
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    return null
  }

  before(async () => {
    user = await factories.user().save()
    const group = await factories.group({ active: true }).save()
    await user.joinGroup(group)
    post = await factories.post({ type: 'proposal', user_id: user.id, proposal_status: Post.Proposal_Status.VOTING }).save()
    await post.groups().attach(group.id)
    const result = await post.setProposalOptions({ options: [{ post_id: post.id, text: 'yes' }, { post_id: post.id, text: 'no' }] })
    const rows = result.filter(res => res.command === 'INSERT')[0].rows
    optionId = rows[0].id
    otherOptionId = rows[1].id
  })

  it('keeps one vote and records one vote event when the same vote is submitted twice', async () => {
    expect(await addProposalVote({ userId: user.id, postId: post.id, optionId })).to.deep.equal({ success: true })
    expect(await firstVoteEvent()).to.exist
    expect(await addProposalVote({ userId: user.id, postId: post.id, optionId })).to.deep.equal({ success: true })

    expect((await votesFor(optionId)).length).to.equal(1)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect((await voteEvents()).length).to.equal(1)
  })

  it('accepts two simultaneous submissions of the same vote', async () => {
    await removeProposalVote({ userId: user.id, postId: post.id, optionId })
    const results = await Promise.all([
      addProposalVote({ userId: user.id, postId: post.id, optionId }),
      addProposalVote({ userId: user.id, postId: post.id, optionId })
    ])
    expect(results).to.deep.equal([{ success: true }, { success: true }])
    expect((await votesFor(optionId)).length).to.equal(1)
  })

  it('still swaps a vote when the swap is submitted twice', async () => {
    await swapProposalVote({ userId: user.id, postId: post.id, removeOptionId: optionId, addOptionId: otherOptionId })
    await swapProposalVote({ userId: user.id, postId: post.id, removeOptionId: optionId, addOptionId: otherOptionId })
    expect((await votesFor(optionId)).length).to.equal(0)
    expect((await votesFor(otherOptionId)).length).to.equal(1)
  })

  it('still reports other errors', async () => {
    await addProposalVote({ userId: user.id, postId: post.id, optionId: '999999999' })
      .then(() => expect.fail('should reject'))
      .catch(e => expect(e.message).to.match(/adding of vote failed: .*foreign key/))
  })
})

describe('deletePost', () => {
  let user

  before(async () => {
    await setup.clearDb()
    user = await factories.user().save()
  })

  beforeEach(() => {
    spyify(Queue, 'classMethod', () => Promise.resolve())
    spyify(Post, 'deactivate', () => Promise.resolve())
  })

  afterEach(() => {
    unspyify(Queue, 'classMethod')
    unspyify(Post, 'deactivate')
  })

  it('queues processEventDeleted when deleting an event post', async () => {
    const eventPost = await factories.post({
      type: Post.Type.EVENT,
      user_id: user.id
    }).save()

    await deletePost(user.id, eventPost.id)

    expect(Queue.classMethod).to.have.been.called
    expect(Queue.classMethod).to.have.been.called.with(
      'Post',
      'processEventDeleted',
      { postId: eventPost.id }
    )
  })

  it('does not queue processEventDeleted when deleting a regular post', async () => {
    const regularPost = await factories.post({
      type: Post.Type.DISCUSSION,
      user_id: user.id
    }).save()

    await deletePost(user.id, regularPost.id)

    expect(Queue.classMethod).to.not.have.been.called
  })

  it('calls Post.deactivate for both event and regular posts', async () => {
    const eventPost = await factories.post({
      type: Post.Type.EVENT,
      user_id: user.id
    }).save()
    const regularPost = await factories.post({
      type: Post.Type.DISCUSSION,
      user_id: user.id
    }).save()

    await deletePost(user.id, eventPost.id)
    expect(Post.deactivate).to.have.been.called.with(eventPost.id)

    await deletePost(user.id, regularPost.id)
    expect(Post.deactivate).to.have.been.called.with(regularPost.id)
  })

  it('returns success: true after deletion', async () => {
    const eventPost = await factories.post({
      type: Post.Type.EVENT,
      user_id: user.id
    }).save()

    const result = await deletePost(user.id, eventPost.id)
    expect(result).to.deep.equal({ success: true })
  })

  it('throws error if post does not exist', async () => {
    try {
      await deletePost(user.id, '99999')
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.equal('Post does not exist')
    }
  })

  it('throws error if user does not have permission', async () => {
    const otherUser = await factories.user().save()
    const eventPost = await factories.post({
      type: Post.Type.EVENT,
      user_id: user.id
    }).save()

    try {
      await deletePost(otherUser.id, eventPost.id)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.equal("You don't have permission to modify this post")
    }
  })
})

describe('fulfillPost and unfulfillPost', () => {
  let author, moderator, otherUser, group, group2, requestPost, discussionPost

  before(async () => {
    await setup.clearDb()
    author = await factories.user().save()
    moderator = await factories.user().save()
    otherUser = await factories.user().save()
    group = await factories.group().save()
    group2 = await factories.group().save()
    await GroupRole.setupSystemRoles(group.id)
    await GroupRole.setupSystemRoles(group2.id)
    await author.joinGroup(group)
    await moderator.joinGroup(group)
    const moderatorRole = await GroupRole.findSystemRole(group.id, 'Moderator')
    await MemberGroupRole.forge({
      user_id: moderator.id,
      group_id: group.id,
      group_role_id: moderatorRole.id,
      active: true
    }).save()

    requestPost = await factories.post({ type: 'request', user_id: author.id }).save()
    await requestPost.groups().attach(group)
    discussionPost = await factories.post({ type: 'discussion', user_id: author.id }).save()
    await discussionPost.groups().attach(group)
  })

  beforeEach(() => {
    spyify(Queue, 'classMethod', () => Promise.resolve())
    // mockify, not spyify: a spy still runs the real save without awaiting it, and those
    // writes race the next describe's clearDb
    mockify(Activity, 'saveForReasons', (activities) => Promise.resolve(activities))
  })

  afterEach(() => {
    unspyify(Queue, 'classMethod')
    unspyify(Activity, 'saveForReasons')
  })

  it('allows the creator to fulfill a multi-group post', async () => {
    const multiGroupPost = await factories.post({ type: 'request', user_id: author.id }).save()
    await multiGroupPost.groups().attach([group.id, group2.id])

    const result = await fulfillPost(author.id, multiGroupPost.id)
    expect(result).to.deep.equal({ success: true })
    await multiGroupPost.refresh()
    expect(multiGroupPost.get('fulfilled_at')).to.exist
    expect(Queue.classMethod).to.have.been.called.with('Post', 'publishPostUpdates', { postId: multiGroupPost.id, options: { changeContext: 'completion' } })
    expect(Activity.saveForReasons).to.not.have.been.called
  })

  it('allows a moderator to fulfill a fulfillable post', async () => {
    await requestPost.save({ fulfilled_at: null }, { patch: true })

    const result = await fulfillPost(moderator.id, requestPost.id)
    expect(result).to.deep.equal({ success: true })
    await requestPost.refresh()
    expect(requestPost.get('fulfilled_at')).to.exist
    expect(Activity.saveForReasons).to.have.been.called
  })

  it('allows an administrator to fulfill a fulfillable post', async () => {
    const administrator = await factories.user().save()
    const g = await factories.group().save()
    await assignAdministrator(administrator, g)
    const offerPost = await factories.post({ type: 'offer', user_id: author.id }).save()
    await offerPost.groups().attach(g)

    const result = await fulfillPost(administrator.id, offerPost.id)
    expect(result).to.deep.equal({ success: true })
    await offerPost.refresh()
    expect(offerPost.get('fulfilled_at')).to.exist
  })

  it('allows a moderator to fulfill a multi-group post when they have responsibilities in any one group', async () => {
    const moderatorOneGroup = await factories.user().save()
    await moderatorOneGroup.joinGroup(group)
    const moderatorRoleOneGroup = await GroupRole.findSystemRole(group.id, 'Moderator')
    await MemberGroupRole.forge({
      user_id: moderatorOneGroup.id,
      group_id: group.id,
      group_role_id: moderatorRoleOneGroup.id,
      active: true
    }).save()

    const multiGroupPost = await factories.post({ type: 'offer', user_id: author.id }).save()
    await multiGroupPost.groups().attach([group.id, group2.id])

    const result = await fulfillPost(moderatorOneGroup.id, multiGroupPost.id)
    expect(result).to.deep.equal({ success: true })
    await multiGroupPost.refresh()
    expect(multiGroupPost.get('fulfilled_at')).to.exist
    expect(Activity.saveForReasons).to.have.been.called
  })

  it('rejects a moderator fulfilling a post when they have no responsibilities in any of its groups', async () => {
    const multiGroupPost = await factories.post({ type: 'offer', user_id: author.id }).save()
    await multiGroupPost.groups().attach([group.id, group2.id])

    try {
      await fulfillPost(otherUser.id, multiGroupPost.id)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.equal("You don't have permission to modify this post")
    }
  })

  it('rejects a user without moderation responsibilities', async () => {
    await requestPost.save({ fulfilled_at: null }, { patch: true })

    try {
      await fulfillPost(otherUser.id, requestPost.id)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.equal("You don't have permission to modify this post")
    }
  })

  it('rejects a moderator fulfilling a non-fulfillable post type', async () => {
    try {
      await fulfillPost(moderator.id, discussionPost.id)
      expect.fail('should reject')
    } catch (e) {
      expect(e.message).to.equal("You don't have permission to modify this post")
    }
  })

  it('does not notify the author when they fulfill their own post', async () => {
    const ownPost = await factories.post({ type: 'resource', user_id: author.id }).save()
    await ownPost.groups().attach(group)

    await fulfillPost(author.id, ownPost.id)
    expect(Activity.saveForReasons).to.not.have.been.called
  })

  it('allows a moderator to unfulfill a post and notifies the author', async () => {
    await requestPost.save({ fulfilled_at: new Date() }, { patch: true })

    const result = await unfulfillPost(moderator.id, requestPost.id)
    expect(result).to.deep.equal({ success: true })
    await requestPost.refresh()
    expect(requestPost.get('fulfilled_at')).to.not.exist
    expect(Queue.classMethod).to.have.been.called.with('Post', 'publishPostUpdates', { postId: requestPost.id, options: { changeContext: 'completion' } })
    expect(Activity.saveForReasons).to.have.been.called
  })
})

describe('completePost', () => {
  let user

  before(async () => {
    user = await factories.user().save()
  })

  beforeEach(() => {
    mockify(Queue, 'classMethod', () => Promise.resolve())
  })

  afterEach(() => {
    unspyify(Queue, 'classMethod')
  })

  it('keeps formatting in text responses and strips unsafe HTML', async () => {
    const post = await factories.post({ type: 'action', completion_action: 'text' }).save()
    const html = '<p>First line</p><p><strong>Second</strong> line<br>third</p><img src="x" onerror="alert(1)"><script>alert(1)</script>'

    await completePost(user.id, post.id, JSON.stringify([html]))

    const response = await post.completionResponseForUser(user.id)
    expect(response).to.deep.equal(['<p>First line</p><p><strong>Second</strong> line<br/>third</p><img src="x"/>'])
  })

  it('stores a non-JSON string as a single sanitized text response', async () => {
    const post = await factories.post({ type: 'action', completion_action: 'text' }).save()

    await completePost(user.id, post.id, 'Plain answer <script>alert(1)</script>')

    const response = await post.completionResponseForUser(user.id)
    expect(response).to.deep.equal(['Plain answer '])
  })

  it('sanitizes legacy unsanitized text responses when they are read', async () => {
    const post = await factories.post({ type: 'action', completion_action: 'text' }).save()
    const otherUser = await factories.user().save()
    // Inserted directly, as rows saved before responses were sanitized on write
    await PostUser.forge({
      post_id: post.id,
      user_id: otherUser.id,
      completed_at: new Date(),
      completion_response: JSON.stringify(['<p>Hi<img src="x" onerror="alert(1)"></p><script>alert(1)</script>'])
    }).save()
    const expected = ['<p>Hi<img src="x"/></p>']

    expect(await post.completionResponseForUser(otherUser.id)).to.deep.equal(expected)

    const responses = await post.completionResponses().fetch()
    const row = responses.find(pu => pu.get('user_id') === otherUser.id)
    expect(row.get('completion_response')[0]).to.contain('onerror')
    expect(await row.completionResponseForDisplay()).to.deep.equal(expected)
  })

  it('leaves selected options unchanged', async () => {
    const post = await factories.post({ type: 'action', completion_action: 'selectOne' }).save()

    await completePost(user.id, post.id, JSON.stringify(['Cats & dogs']))

    const response = await post.completionResponseForUser(user.id)
    expect(response).to.deep.equal(['Cats & dogs'])
  })
})

describe('followPost and unfollowPost', () => {
  let author, reader, outsider, group, post, originalEmailNotificationsEnabled

  const commentOnPost = async () => {
    const comment = await factories.comment({ post_id: post.id, user_id: author.id }).save()
    await comment.createActivities()
    return comment
  }

  const commentActivityFor = (comment, user) =>
    Activity.where({ comment_id: comment.id, reader_id: user.id }).fetch()

  const sendCommentDigests = async () => {
    await (await RedisClient.create()).del(Comment.sendDigests.REDIS_TIMESTAMP_KEY)
    await Comment.sendDigests()
  }

  const digestRecipients = () =>
    Email.sendCommentDigest.__spy.calls.map(([args]) => args.email)

  beforeEach(async () => {
    await setup.clearDb()
    originalEmailNotificationsEnabled = process.env.EMAIL_NOTIFICATIONS_ENABLED
    process.env.EMAIL_NOTIFICATIONS_ENABLED = 'true'
    mockify(Email, 'sendCommentDigest', () => Promise.resolve(true))

    author = await factories.user().save()
    reader = await factories.user({ settings: { comment_notifications: 'email' } }).save()
    outsider = await factories.user().save()
    group = await factories.group().save()
    await author.joinGroup(group)
    await reader.joinGroup(group)
    post = await factories.post({ type: 'discussion', user_id: author.id }).save()
    await post.groups().attach(group)
    await post.addFollowers([author.id, reader.id])
    await PostUser.find(post.id, reader.id).then(pu => pu.save({ saved_at: new Date() }, { patch: true }))
  })

  afterEach(() => {
    process.env.EMAIL_NOTIFICATIONS_ENABLED = originalEmailNotificationsEnabled
    unspyify(Email, 'sendCommentDigest')
  })

  it('removes the user from the followers but keeps their saved state', async () => {
    await unfollowPost(reader.id, post.id)

    const followerIds = (await post.followers().fetch()).pluck('id')
    expect(followerIds).to.not.include(reader.id)
    const postUser = await PostUser.find(post.id, reader.id)
    expect(postUser.get('active')).to.equal(true)
    expect(postUser.get('saved_at')).to.exist
  })

  it('stops comment activities and comment digests for the unfollower', async () => {
    await unfollowPost(reader.id, post.id)
    const comment = await commentOnPost()

    expect(await commentActivityFor(comment, reader)).to.not.exist
    await sendCommentDigests()
    expect(digestRecipients()).to.not.include(reader.get('email'))
  })

  it('restores comment activities and comment digests when following again', async () => {
    await unfollowPost(reader.id, post.id)
    await followPost(reader.id, post.id)
    const comment = await commentOnPost()

    const activity = await commentActivityFor(comment, reader)
    expect(activity.get('meta').reasons).to.include('newComment')
    await sendCommentDigests()
    expect(digestRecipients()).to.include(reader.get('email'))
  })

  it('creates a follower row for a member who was not following', async () => {
    const member = await factories.user().save()
    await member.joinGroup(group)

    await followPost(member.id, post.id)
    const postUser = await PostUser.find(post.id, member.id)
    expect(postUser.get('following')).to.equal(true)
    expect(postUser.get('active')).to.equal(true)
  })

  it('turns following back on without clearing saved_at', async () => {
    await unfollowPost(reader.id, post.id)
    await followPost(reader.id, post.id)

    const postUser = await PostUser.find(post.id, reader.id)
    expect(postUser.get('following')).to.equal(true)
    expect(postUser.get('saved_at')).to.exist
  })

  it('does nothing when unfollowing a post the user never followed', async () => {
    const member = await factories.user().save()
    await member.joinGroup(group)

    await unfollowPost(member.id, post.id)
    expect(await PostUser.find(post.id, member.id)).to.not.exist
  })

  it('rejects a post that does not exist', async () => {
    await expect(followPost(reader.id, 999999999)).to.be.rejectedWith('Post not found')
    await expect(unfollowPost(reader.id, 999999999)).to.be.rejectedWith('Post not found')
  })

  it('rejects a request without a user', async () => {
    await expect(followPost(null, post.id)).to.be.rejectedWith('Post not found')
    await expect(unfollowPost(null, post.id)).to.be.rejectedWith('Post not found')
  })

  it('rejects a post the user cannot see', async () => {
    await expect(unfollowPost(outsider.id, post.id)).to.be.rejectedWith('Post not found')
    await expect(followPost(outsider.id, post.id)).to.be.rejectedWith('Post not found')
    expect(await PostUser.find(post.id, outsider.id)).to.not.exist
  })

  it('rejects message threads', async () => {
    const thread = await factories.post({ type: Post.Type.THREAD, user_id: author.id }).save()
    await thread.addFollowers([author.id, reader.id])

    await expect(unfollowPost(reader.id, thread.id)).to.be.rejectedWith('Message threads can be muted but not unfollowed')
  })

  it('keeps a project member in the project when they unfollow it', async () => {
    const project = await factories.post({ type: Post.Type.PROJECT, user_id: author.id }).save()
    await project.groups().attach(group)
    await project.addPostMembers([reader.id])

    await unfollowPost(reader.id, project.id)
    expect((await project.members().fetch()).pluck('id')).to.deep.equal([reader.id])
    expect((await project.followers().fetch()).pluck('id')).to.not.include(reader.id)
    expect((await PostUser.find(project.id, reader.id)).get('project_role_id')).to.exist

    await followPost(reader.id, project.id)
    expect((await project.members().fetch()).pluck('id')).to.deep.equal([reader.id])
    expect((await project.followers().fetch()).pluck('id')).to.include(reader.id)
  })
})
