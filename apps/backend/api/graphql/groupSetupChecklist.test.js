/* eslint-disable no-unused-expressions */
import { createRequestHandler } from './index'
import '../../test/setup'
import factories from '../../test/setup/factories'

describe('Group.setupChecklist', () => {
  const FIELDS = ['isCreator', 'hasOtherMembers', 'hasPostByOthers', 'hasCreatorPost', 'hasEvent', 'hasInvitation']
  const NOTHING_DONE = {
    isCreator: true,
    hasOtherMembers: false,
    hasPostByOthers: false,
    hasCreatorPost: false,
    hasEvent: false,
    hasInvitation: false
  }
  let handler, founder, other, group

  const run = async (userId, document) => {
    const req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    req.session = { userId, destroy: () => {} }
    const { executionResult } = await handler.inject({ document, serverContext: { req, res: factories.mock.response() } })
    return executionResult
  }

  const checklistFor = async (user, groupId = group.id, fields = FIELDS) => {
    const { data, errors } = await run(user.id, `{ group(id: "${groupId}") { id setupChecklist { ${fields.join(' ')} } } }`)
    expect(errors).to.be.undefined
    expect(data.group.id).to.equal(String(groupId))
    return data.group.setupChecklist && { ...data.group.setupChecklist }
  }

  const addPost = async (user, attrs) => {
    const post = await factories.post({ user_id: user.id, ...attrs }).save()
    await post.groups().attach(group.id)
    return post
  }

  before(() => {
    handler = createRequestHandler()
  })

  beforeEach(async () => {
    founder = await factories.user().save()
    other = await factories.user().save()
    group = await Group.create(founder.id, { name: 'New group', slug: `setup-checklist-${founder.id}`, visibility: Group.Visibility.PUBLIC })
  })

  it('has nothing done in a new group, whose default invite link does not count', async () => {
    expect((await GroupInviteLink.forGroup(group.id)).length).to.equal(1)
    expect(await checklistFor(founder)).to.deep.equal(NOTHING_DONE)
  })

  it('is null for members without the Administration responsibility and for people outside the group', async () => {
    expect(await checklistFor(other)).to.be.null

    await other.joinGroup(group)
    expect(await checklistFor(other)).to.be.null

    const host = await GroupRole.findSystemRole(group.id, 'Host')
    await MemberGroupRole.forge({ user_id: other.id, group_id: group.id, group_role_id: host.id, active: true }).save()
    expect(await checklistFor(other)).to.be.null
  })

  it('is null for a founder who is no longer an Administrator', async () => {
    await MemberGroupRole.query().where({ user_id: founder.id, group_id: group.id }).del()
    expect(await checklistFor(founder)).to.be.null
  })

  it('is null for spaces', async () => {
    const space = await factories.group({ type: 'space', parent_id: group.id, created_by_id: founder.id }).save()
    await founder.joinGroup(space)
    expect(await GroupMembership.hasResponsibility(founder.id, space, Responsibility.constants.RESP_ADMINISTRATION)).to.be.true
    expect(await checklistFor(founder, space.id)).to.be.null
  })

  it('tells another Administrator that they are not the creator', async () => {
    await other.joinGroup(group, { assignAdministrator: true })
    expect(await checklistFor(other)).to.deep.equal({ ...NOTHING_DONE, isCreator: false, hasOtherMembers: true })
  })

  it('still counts another member after they leave', async () => {
    await other.joinGroup(group)
    expect((await checklistFor(founder)).hasOtherMembers).to.be.true

    await group.removeMembers([other])
    expect((await checklistFor(founder)).hasOtherMembers).to.be.true
  })

  it('counts an active post or chat by someone else, but not a chat activity notice', async () => {
    await addPost(other, { type: 'chat_activity' })
    await addPost(other, { type: 'discussion', active: false })
    expect(await checklistFor(founder)).to.deep.equal(NOTHING_DONE)

    await addPost(other, { type: 'chat' })
    expect(await checklistFor(founder)).to.deep.equal({ ...NOTHING_DONE, hasPostByOthers: true })
  })

  it('counts the founder\'s posts as a welcome post, except chats, notices, events and deleted posts', async () => {
    await addPost(founder, { type: 'chat' })
    await addPost(founder, { type: 'chat_activity' })
    await addPost(founder, { type: 'discussion', active: false })
    await addPost(founder, { type: 'event', active: false })
    expect(await checklistFor(founder)).to.deep.equal(NOTHING_DONE)

    await addPost(founder, { type: 'event' })
    expect(await checklistFor(founder)).to.deep.equal({ ...NOTHING_DONE, hasEvent: true })

    await addPost(founder, { type: 'request' })
    expect(await checklistFor(founder)).to.deep.equal({ ...NOTHING_DONE, hasEvent: true, hasCreatorPost: true })
  })

  it('counts an email invitation', async () => {
    await Invitation.create({ userId: founder.id, groupId: group.id, email: 'invitee@example.com' })
    expect(await checklistFor(founder)).to.deep.equal({ ...NOTHING_DONE, hasInvitation: true })
  })

  it('ignores posts and invitations in other groups', async () => {
    const elsewhere = await factories.group().save()
    const post = await factories.post({ user_id: founder.id, type: 'event' }).save()
    await post.groups().attach(elsewhere.id)
    await Invitation.create({ userId: founder.id, groupId: elsewhere.id, email: 'invitee@example.com' })
    expect(await checklistFor(founder)).to.deep.equal(NOTHING_DONE)
  })

  it('reads one row at most per field, and only for the fields asked for', async () => {
    const queries = []
    const record = ({ sql }) => { if (sql.includes('1 as found')) queries.push(sql) }
    bookshelf.knex.on('query', record)
    try {
      await checklistFor(founder)
      expect(queries).to.have.length(5)
      for (const sql of queries) expect(sql).to.match(/ limit (\?|\$\d+)$/)

      queries.length = 0
      await checklistFor(founder, group.id, ['isCreator', 'hasEvent'])
      expect(queries).to.have.length(1)

      queries.length = 0
      await checklistFor(other)
      expect(queries).to.have.length(0)
    } finally {
      bookshelf.knex.removeListener('query', record)
    }
  })

  describe('membership settings', () => {
    const save = (user, settings) => run(user.id, `mutation {
      updateMembership(groupId: "${group.id}", data: { settings: ${settings} }) { id }
    }`)
    const settingsOf = async user => (await GroupMembership.forPair(user, group).fetch()).get('settings')
    const DISMISSED = '2026-12-01T10:00:00.000Z'
    const INVITED = '2026-12-02T10:00:00.000Z'

    it('saves both keys without losing any other setting', async () => {
      const before = await settingsOf(founder)
      expect(before).to.include.keys('digestFrequency', 'agreementsAcceptedAt', 'lastReadAt')

      expect((await save(founder, `{ setupChecklistInvitedAt: "${INVITED}" }`)).errors).to.be.undefined
      expect(await settingsOf(founder)).to.deep.equal({ ...before, setupChecklistInvitedAt: INVITED })

      expect((await save(founder, `{ setupChecklistDismissedAt: "${DISMISSED}" }`)).errors).to.be.undefined
      expect(await settingsOf(founder)).to.deep.equal({ ...before, setupChecklistInvitedAt: INVITED, setupChecklistDismissedAt: DISMISSED })

      const { data } = await run(founder.id, '{ me { memberships { settings { setupChecklistInvitedAt setupChecklistDismissedAt } } } }')
      const [{ settings }] = data.me.memberships
      expect(new Date(settings.setupChecklistInvitedAt).toISOString()).to.equal(INVITED)
      expect(new Date(settings.setupChecklistDismissedAt).toISOString()).to.equal(DISMISSED)
    })

    it('writes only to the person\'s own membership', async () => {
      const founderBefore = await settingsOf(founder)

      const outsider = await save(other, `{ setupChecklistDismissedAt: "${DISMISSED}" }`)
      expect(outsider.errors[0].message).to.include("Couldn't find membership")
      expect(await settingsOf(founder)).to.deep.equal(founderBefore)

      await other.joinGroup(group, { assignAdministrator: true })
      expect((await save(other, `{ setupChecklistDismissedAt: "${DISMISSED}" }`)).errors).to.be.undefined
      expect((await settingsOf(other)).setupChecklistDismissedAt).to.equal(DISMISSED)
      expect(await settingsOf(founder)).to.deep.equal(founderBefore)
    })
  })
})
