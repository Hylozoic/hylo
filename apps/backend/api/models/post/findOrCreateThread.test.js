import findOrCreateThread, { validateThreadData, CANNOT_MESSAGE_PARTICIPANTS } from './findOrCreateThread'
import factories from '../../../test/setup/factories'

describe('findOrCreateThread', () => {
  let u1, u2, u3
  before(async () => {
    u1 = await factories.user().save()
    u2 = await factories.user().save()
    u3 = await factories.user().save()
  })

  it('finds or creates a thread', async () => {
    let thread = await findOrCreateThread(u1.id, [u1.id, u2.id, u3.id], true)
    thread = await Post.find(thread.id)
    expect(await thread.followers().fetch().then(x => x.length)).to.equal(3)

    const thread2 = await findOrCreateThread(u2.id, [u1.id, u2.id, u3.id], true)
    expect(thread2.id).to.equal(thread.id)

    const thread3 = await findOrCreateThread(u2.id, [u2.id, u3.id], true)
    expect(thread3.id).not.to.equal(thread.id)
    expect(await thread3.followers().fetch().then(x => x.length)).to.equal(2)
  })

  it('returns an existing thread without validating its participants', async () => {
    // u1 and u2 share no group and aren't connected, and u2 has blocked u1 since
    const existing = await findOrCreateThread(u1.id, [u2.id], true)
    await BlockedUser.create(u2.id, u1.id)
    const found = await findOrCreateThread(u1.id, [u2.id])
    expect(found.id).to.equal(existing.id)
  })

  it('validates a new combination of people', async () => {
    const stranger = await factories.user().save()
    const err = await findOrCreateThread(u1.id, [u2.id, stranger.id]).catch(e => e)
    expect(err.extensions.code).to.equal(CANNOT_MESSAGE_PARTICIPANTS)
  })
})

describe('validateThreadData', () => {
  let user, userSharingGroup, userNotInGroup, group

  before(async () => {
    group = await factories.group().save()
    user = await factories.user().save()
    userSharingGroup = await factories.user().save()
    userNotInGroup = await factories.user().save()
    await user.joinGroup(group)
    await userSharingGroup.joinGroup(group)
  })

  it('fails if no participantIds are provided', async () => {
    let err
    try {
      await validateThreadData(user.id, [])
    } catch (error) {
      err = error
    }
    expect(err.message).to.equal("participantIds can't be empty")
  })

  it('fails if there is a participantId for a user the creator shares no groups with', async () => {
    const participantIds = [userSharingGroup.id, userNotInGroup.id]
    let err
    try {
      await validateThreadData(user.id, participantIds)
    } catch (error) {
      err = error
    }
    expect(err.message).to.equal("You can't start a conversation with some of these people")
    expect(err.extensions.code).to.equal(CANNOT_MESSAGE_PARTICIPANTS)
    expect(err.extensions.participantIds).to.deep.equal([String(userNotInGroup.id)])
  })

  it('rejects a blocked participant even when they share a group', async () => {
    const blocked = await factories.user().save()
    await blocked.joinGroup(group)
    await BlockedUser.create(user.id, blocked.id)
    let err
    try {
      await validateThreadData(user.id, [userSharingGroup.id, blocked.id])
    } catch (error) {
      err = error
    }
    expect(err.extensions.participantIds).to.deep.equal([String(blocked.id)])
  })

  it('accepts a connection outside the user\'s groups, in either direction', async () => {
    const connection = await factories.user().save()
    const messagedMe = await factories.user().save()
    await UserConnection.create(user.id, connection.id, UserConnection.Type.MESSAGE)
    // messagedMe sent user a message; user never replied
    await UserConnection.create(messagedMe.id, user.id, UserConnection.Type.MESSAGE)
    expect(await validateThreadData(user.id, [connection.id, messagedMe.id])).to.equal(true)
  })

  it('rejects a public profile outside the user\'s groups', async () => {
    const publicProfile = await factories.user({ is_profile_public: true }).save()
    const err = await validateThreadData(user.id, [userSharingGroup.id, publicProfile.id]).catch(e => e)
    expect(err.extensions.code).to.equal(CANNOT_MESSAGE_PARTICIPANTS)
    expect(err.extensions.participantIds).to.deep.equal([String(publicProfile.id)])
  })

  it('rejects someone who has left the shared group', async () => {
    const exMember = await factories.user().save()
    await exMember.joinGroup(group)
    await bookshelf.knex('group_memberships').where({ user_id: exMember.id, group_id: group.id }).update({ active: false })
    const err = await validateThreadData(user.id, [exMember.id]).catch(e => e)
    expect(err.extensions.participantIds).to.deep.equal([String(exMember.id)])
  })

  it('rejects a blocked connection', async () => {
    const connection = await factories.user().save()
    await UserConnection.create(connection.id, user.id, UserConnection.Type.MESSAGE)
    await BlockedUser.create(connection.id, user.id)
    const err = await validateThreadData(user.id, [connection.id]).catch(e => e)
    expect(err.extensions.participantIds).to.deep.equal([String(connection.id)])
  })

  it('lets the sender list themselves', async () => {
    expect(await validateThreadData(user.id, [user.id, userSharingGroup.id])).to.equal(true)
  })

  it('lets Axolotl message anyone', async () => {
    const stranger = await factories.user().save()
    expect(await validateThreadData(User.AXOLOTL_ID, [stranger.id])).to.equal(true)
  })

  it('returns true if user shares group with all participants', async () => {
    const participantIds = [userSharingGroup.id]
    expect(await validateThreadData(user.id, participantIds)).to.equal(true)
  })
})
