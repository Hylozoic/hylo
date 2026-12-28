/* eslint-disable camelcase, no-unused-expressions */
import setup from '../../setup'
import factories from '../../setup/factories'
import { mockify, unspyify } from '../../setup/helpers'
import { v4 as uuidv4 } from 'uuid'
import OIDCAdapter from '../../../api/services/oidc/KnexAdapter'
import RedisClient from '../../../api/services/RedisClient'
import rejectBlockedSession from '../../../api/policies/rejectBlockedSession'
import { findUser } from '../../../api/controllers/SessionController'
import { updateMe } from '../../../api/graphql/mutations'
import { deleteUser, register } from '../../../api/graphql/mutations/user'

const DELETED_EMAIL = /^[0-9a-f-]{36}@hylo\.com$/

// What account deletion ran before the cleanup moved to a job (#1855), to prove that the result is the same
const legacyDeletionSql = userId => `
  BEGIN;
  UPDATE posts SET name = 'Post by deleted user', description = '', location = NULL, location_id = NULL WHERE user_id = ${userId};
  DELETE FROM user_connections WHERE (user_id = ${userId}) OR (other_user_id = ${userId});
  UPDATE comments SET text = 'Comment by deleted user' WHERE user_id = ${userId};
  DELETE FROM thanks WHERE comment_id in (select id from comments WHERE user_id = ${userId});
  DELETE FROM thanks WHERE thanked_by_id = ${userId};
  DELETE FROM group_memberships_group_roles WHERE user_id = ${userId};
  DELETE FROM notifications WHERE activity_id in (select id from activities WHERE reader_id = ${userId});
  DELETE FROM notifications WHERE activity_id in (select id from activities WHERE actor_id = ${userId});
  DELETE FROM push_notifications WHERE user_id = ${userId};
  DELETE FROM activities WHERE actor_id = ${userId};
  DELETE FROM activities WHERE reader_id = ${userId};
  DELETE FROM contributions WHERE user_id = ${userId};
  DELETE FROM devices WHERE user_id = ${userId};
  DELETE FROM group_invites WHERE used_by_id = ${userId};
  DELETE FROM group_memberships WHERE user_id = ${userId};
  DELETE FROM linked_account WHERE user_id = ${userId};
  DELETE FROM group_join_questions_answers WHERE user_id = ${userId};
  DELETE FROM join_requests WHERE user_id = ${userId};
  DELETE FROM skills_users WHERE user_id = ${userId};
  DELETE FROM posts_about_users WHERE user_id = ${userId};
  DELETE FROM tag_follows WHERE user_id = ${userId};
  DELETE FROM user_external_data WHERE user_id = ${userId};
  DELETE FROM user_post_relevance WHERE user_id = ${userId};
  DELETE FROM activity_days WHERE user_id = ${userId};
  DELETE FROM activity_events WHERE user_id = ${userId};
  DELETE FROM user_day_activity WHERE user_id = ${userId};
  DELETE FROM user_milestones WHERE user_id = ${userId};
  DELETE FROM anonymous_events WHERE user_id = ${userId};
  DELETE FROM user_profile_links WHERE user_id = ${userId};
  UPDATE activity_events SET target_user_id = NULL WHERE target_user_id = ${userId};
  DELETE FROM posts_tags WHERE post_id in (select id from posts WHERE user_id = ${userId});
  DELETE FROM reactions WHERE user_id = ${userId};
  UPDATE users SET active = false, analytics_anonymous_id = NULL, settings = NULL, name = 'Deleted User',
    avatar_url = NULL, bio = NULL, banner_url = NULL, location = NULL, tagline = NULL, location_id = NULL,
    contact_email = NULL, contact_phone = NULL, email = '${uuidv4()}@hylo.com', first_name = NULL,
    last_name = NULL, work = NULL, intention = NULL, extra_info = NULL
    WHERE id = ${userId};
  COMMIT;`

const DELETED_FROM = [
  'activities', 'activity_days', 'activity_events', 'anonymous_events', 'contributions', 'devices',
  'group_invites', 'group_join_questions_answers', 'group_memberships', 'group_memberships_group_roles',
  'join_requests', 'linked_account', 'notifications', 'posts_about_users', 'posts_tags', 'push_notifications',
  'reactions', 'skills_users', 'tag_follows', 'thanks', 'user_connections', 'user_day_activity',
  'user_external_data', 'user_milestones', 'user_post_relevance', 'user_profile_links'
]

describe('account deletion', function () {
  this.timeout(20000)

  let knex, queued, deletedUrls
  const redis = () => RedisClient.create()

  before(async () => {
    await setup.clearDb()
    knex = bookshelf.knex
  })

  beforeEach(() => {
    queued = []
    deletedUrls = []
    mockify(Queue, 'classMethod', (...args) => { queued.push(args); return Promise.resolve() })
    mockify(Media, 'deleteMediaByUrl', ({ urls }) => { deletedUrls.push(urls); return Promise.resolve() })
  })

  afterEach(() => {
    unspyify(Queue, 'classMethod')
    unspyify(Media, 'deleteMediaByUrl')
  })

  after(() => setup.clearDb())

  const insert = async (table, attrs) => {
    const [id] = await knex(table).insert(attrs).returning(['activity_days', 'user_day_activity', 'user_milestones', 'posts_about_users'].includes(table) ? 'user_id' : 'id')
    return id
  }

  const createUser = async (attrs = {}) => {
    const unique = uuidv4()
    const user = await factories.user({
      name: 'Secret Name',
      email: `secret-${unique}@example.com`,
      active: true,
      email_validated: true,
      settings: { locale: 'de', dm_notifications: 'both' },
      ...attrs
    }).save()
    await knex('users').where({ id: user.id }).update({
      analytics_anonymous_id: unique,
      avatar_url: `https://s3/evo-uploads/${unique}/avatar.png`,
      banner_url: `https://s3/evo-uploads/${unique}/banner.png`,
      bio: 'secret bio',
      location: 'secret location',
      tagline: 'secret tagline',
      contact_email: 'secret@example.com',
      contact_phone: '555 1234',
      first_name: 'Secret',
      last_name: 'Name',
      work: 'secret work',
      intention: 'secret intention',
      extra_info: 'secret extra'
    })
    return user.refresh()
  }

  /** A user with at least one row in every table that deletion touches. */
  const createUserWithEverything = async () => {
    const now = new Date()
    const user = await createUser()
    const other = await factories.user().save()
    const group = await factories.group().save()
    const user_id = user.id
    const own = await factories.post({ user_id, name: 'secret title', description: 'secret body', location: 'secret' }).save()
    const post = await factories.post({ user_id: other.id }).save()
    const comment = await insert('comments', { user_id, post_id: post.id, text: 'secret comment', active: true })
    const otherComment = await insert('comments', { user_id: other.id, post_id: own.id, text: 'hi', active: true })
    const tag = await insert('tags', { name: `tag-${uuidv4()}` })
    const skill = await insert('skills', { name: `skill-${uuidv4()}` })
    const question = await insert('questions', { text: 'why?' })
    const role = await insert('groups_roles', { group_id: group.id, name: 'Tester', active: true })
    const day = '2026-01-01'

    await insert('media', { post_id: own.id, type: 'image', url: `https://s3/evo-uploads/${own.id}.png` })
    await insert('user_connections', { user_id, other_user_id: other.id, type: 'message' })
    await insert('user_connections', { user_id: other.id, other_user_id: user_id, type: 'message' })
    await insert('thanks', { comment_id: comment, user_id, thanked_by_id: other.id, date_thanked: now })
    await insert('thanks', { comment_id: otherComment, user_id: other.id, thanked_by_id: user_id, date_thanked: now })
    await insert('group_memberships', { user_id, group_id: group.id, active: true })
    await insert('group_memberships_group_roles', { user_id, group_id: group.id, group_role_id: role, active: true })
    const read = await insert('activities', { reader_id: user_id, actor_id: other.id })
    const acted = await insert('activities', { reader_id: other.id, actor_id: user_id })
    await insert('notifications', { activity_id: read, user_id, medium: 0 })
    await insert('notifications', { activity_id: acted, user_id: other.id, medium: 0 })
    const device = await insert('devices', { user_id })
    await insert('push_notifications', { user_id, device_id: device })
    await insert('contributions', { user_id, post_id: post.id, contributed_at: now })
    await insert('group_invites', { used_by_id: user_id, invited_by_id: other.id, group_id: group.id, token: uuidv4(), email: user.get('email'), created_at: now })
    await insert('linked_account', { user_id, provider_key: 'google', provider_user_id: `google-${user_id}` })
    const joinRequest = await insert('join_requests', { user_id, group_id: group.id })
    await insert('group_join_questions_answers', { user_id, join_request_id: joinRequest, question_id: question, answer: 'secret answer' })
    await insert('skills_users', { user_id, skill_id: skill })
    await insert('posts_about_users', { user_id, post_id: post.id })
    await insert('tag_follows', { user_id, tag_id: tag, group_id: group.id })
    await insert('posts_tags', { post_id: own.id, tag_id: tag })
    await insert('user_external_data', { user_id, type: 'google', data: '{}' })
    await insert('user_post_relevance', { user_id, post_id: post.id })
    await insert('activity_days', { user_id, day })
    await insert('activity_events', { user_id, event_type: 'post_created', occurred_at: now })
    await insert('activity_events', { user_id: other.id, target_user_id: user_id, event_type: 'reaction_added', occurred_at: now })
    await insert('user_day_activity', { user_id, day, group_id: group.id })
    await insert('user_milestones', { user_id, milestone: 'joined', occurred_on: day })
    await insert('anonymous_events', { user_id, anonymous_id: uuidv4(), event_type: 'post_opened', occurred_at: now })
    await insert('user_profile_links', { user_id, url: 'https://example.com/secret' })
    await insert('reactions', { user_id, entity_id: post.id, entity_type: 'post' })
    await ApiKey.createForUser(user_id, { name: 'key', scope: 'read', expiresInDays: 30 })
    return user
  }

  /** Every row of every table, by table and id (or content, for tables without an id). */
  const snapshot = async () => {
    const { rows: tables } = await knex.raw("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")
    const result = {}
    for (const { table_name: table } of tables) {
      const { rows } = await knex.raw('select to_jsonb(t) as row from ?? t', [table])
      result[table] = new Map(rows.map(({ row }) => [String(row.id || JSON.stringify(row)), row]))
    }
    return result
  }

  const normalise = value => {
    if (DELETED_EMAIL.test(value)) return 'uuid@hylo.com'
    return /^\d{4}-\d\d-\d\dT/.test(value) ? 'timestamp' : value
  }

  /** How many rows each table lost and gained, and the new value of every changed column. */
  const difference = (before, after) => {
    const result = {}
    for (const table of Object.keys(before)) {
      const deleted = [...before[table].keys()].filter(key => !after[table].has(key)).length
      const added = [...after[table].keys()].filter(key => !before[table].has(key)).length
      const updated = []
      for (const [key, row] of after[table]) {
        const old = before[table].get(key)
        if (!old) continue
        const changes = Object.keys(row).filter(column => JSON.stringify(row[column]) !== JSON.stringify(old[column]))
        if (changes.length) updated.push(Object.fromEntries(changes.map(column => [column, normalise(row[column])])))
      }
      if (deleted || added || updated.length) result[table] = { deleted, added, updated }
    }
    return result
  }

  const changesMadeBy = async fn => {
    const before = await snapshot()
    await fn()
    return difference(before, await snapshot())
  }

  const event = userId => knex('activity_events').where({ user_id: userId, event_type: 'account_deleted' })
  const settingsOf = async userId => (await knex('users').where({ id: userId }).first('settings')).settings

  it('ends with exactly the same rows and columns deleted or anonymised as before the cleanup became a job', async () => {
    const legacyUser = await createUserWithEverything()
    const user = await createUserWithEverything()

    const legacy = await changesMadeBy(async () => {
      await ApiKey.revokeAllForUser(legacyUser.id)
      await knex.raw(legacyDeletionSql(legacyUser.id))
    })
    const current = await changesMadeBy(async () => {
      await user.sanelyDeleteUser()
      await User.finishAccountDeletion({ userId: user.id })
    })

    // The mutation used to add this event itself
    expect(current.activity_events.added).to.equal(1)
    expect(await event(user.id)).to.have.length(1)
    current.activity_events.added = 0

    expect(current).to.deep.equal(legacy)
    expect(Object.keys(legacy).filter(table => legacy[table].deleted > 0).sort()).to.deep.equal(DELETED_FROM)
    expect(Object.keys(legacy).filter(table => legacy[table].updated.length > 0).sort())
      .to.deep.equal(['activity_events', 'api_keys', 'comments', 'posts', 'users'])
    expect(await settingsOf(user.id)).to.equal(null)
  })

  it('deletes the uploads of the person, including the profile images', async () => {
    const user = await createUserWithEverything()
    const post = await knex('posts').where({ user_id: user.id }).first('id')
    await user.sanelyDeleteUser()
    await User.finishAccountDeletion({ userId: user.id })
    expect(deletedUrls[0].filter(Boolean).sort()).to.deep.equal(
      [`https://s3/evo-uploads/${post.id}.png`, user.get('avatar_url'), user.get('banner_url')].sort()
    )
  })

  describe('between the request and the job', () => {
    let user, email

    beforeEach(async () => {
      user = await createUserWithEverything()
      email = user.get('email')
      await LinkedAccount.create(user.id, { type: 'password', password: 'password!' })
    })

    it('shows the person to nobody and queues the cleanup without personal data', async () => {
      await user.sanelyDeleteUser()
      const row = await knex('users').where({ id: user.id }).first()
      expect(row.active).to.equal(false)
      expect(row.name).to.equal('Deleted User')
      expect(row.email).to.match(DELETED_EMAIL)
      for (const column of ['avatar_url', 'banner_url', 'bio', 'location', 'tagline', 'contact_email', 'contact_phone', 'first_name', 'last_name', 'work', 'intention', 'extra_info']) {
        expect(row[column], column).to.equal(null)
      }
      expect(await knex('user_profile_links').where({ user_id: user.id })).to.be.empty
      expect(queued).to.deep.equal([['User', 'finishAccountDeletion', { userId: user.id }]])
    })

    it('ends every session, API key and app token, and leaves those of others alone', async () => {
      const other = await factories.user().save()
      const mine = [`sess:${user.id}:this-device`, `sess:${user.id}:other-device`]
      const theirs = `sess:${other.id}:session`
      for (const key of [...mine, theirs]) await redis().set(key, '{}')
      const tokens = new OIDCAdapter('RefreshToken')
      await tokens.upsert(`token-${user.id}`, { accountId: String(user.id) }, 1000)
      await tokens.upsert(`token-${other.id}`, { accountId: String(other.id) }, 1000)

      await user.sanelyDeleteUser()

      for (const key of mine) expect(await redis().get(key)).to.equal(null)
      expect(await redis().get(theirs)).to.equal('{}')
      expect(await tokens.find(`token-${user.id}`)).to.equal(undefined)
      expect(await tokens.find(`token-${other.id}`)).to.deep.equal({ accountId: String(other.id) })
      expect((await ApiKey.forUser(user.id)).length).to.equal(0)
      await redis().del(theirs)
    })

    it('replaces a session that another device saved again', async () => {
      const request = userId => ({ session: { userId, regenerate: spy(cb => cb()) } })
      // Left by a user who had this id in an earlier database
      await UserSession.blockUser(user.id)
      const before = request(user.id)
      await new Promise(resolve => rejectBlockedSession(before, {}, resolve))
      expect(before.session.regenerate).not.to.have.been.called()

      await user.sanelyDeleteUser()

      const after = request(user.id)
      await new Promise(resolve => rejectBlockedSession(after, {}, resolve))
      expect(after.session.regenerate).to.have.been.called()
    })

    it('refuses every way to log in or reactivate', async () => {
      expect((await User.authenticate(email, 'password!')).id).to.equal(user.id)
      expect((await findUser('google', null, `google-${user.id}`)).id).to.equal(user.id)

      await user.sanelyDeleteUser()

      await expect(User.authenticate(email, 'password!')).to.be.rejectedWith(User.INVALID_LOGIN_ERROR)
      expect(await findUser('google', email, `google-${user.id}`)).to.equal(undefined)

      const deleted = await User.find(user.id, {}, false)
      await expect(deleted.reactivate()).to.be.rejectedWith('This account has been deleted')
      // Password reset links (checkJWT) and app tokens (fromToken) log in through this
      await expect(UserSession.login({ headers: {}, session: {} }, deleted, 'jwt')).to.be.rejectedWith('This account has been deleted')
      const registered = await register(() => {})(null, { name: 'Back', password: 'password!' }, { currentUserId: user.id })
      expect(registered.error).to.equal('Not authorized')
      expect((await User.find(user.id, {}, false)).get('active')).to.equal(false)
    })

    it('lets the person sign up again with the same email, as a new account the job does not touch', async () => {
      await user.sanelyDeleteUser()
      const again = await User.create({ email, name: 'Second Account', account: { type: 'google', profile: { id: `google-${user.id}` } } })
      expect(again.id).not.to.equal(user.id)

      await User.finishAccountDeletion({ userId: user.id })

      await again.refresh()
      expect(again.get('email')).to.equal(email)
      expect(again.get('name')).to.equal('Second Account')
      expect((await findUser('google', email, `google-${user.id}`)).id).to.equal(again.id)
    })
  })

  describe('running twice', () => {
    it('starts one deletion when delete is clicked twice', async () => {
      const user = await createUser()
      const results = await Promise.all([user.sanelyDeleteUser(), user.sanelyDeleteUser()])
      expect(results.filter(Boolean)).to.have.length(1)
      expect(await user.sanelyDeleteUser()).to.equal(false)
      expect(queued).to.have.length(1)
    })

    it('leaves the same result when the job runs twice, also at the same time', async () => {
      const user = await createUserWithEverything()
      await user.sanelyDeleteUser()
      await Promise.all([1, 2].map(() => User.finishAccountDeletion({ userId: user.id })))
      expect(await event(user.id)).to.have.length(1)

      const changes = await changesMadeBy(async () => {
        expect(await User.finishAccountDeletion({ userId: user.id })).to.equal(false)
      })
      expect(changes).to.deep.equal({})
    })

    it('never cleans up an account that nobody asked to delete', async () => {
      const user = await createUserWithEverything()
      const changes = await changesMadeBy(() =>
        expect(User.finishAccountDeletion({ userId: user.id })).to.be.rejectedWith('NOT_MARKED_FOR_DELETION')
      )
      expect(changes).to.deep.equal({})
    })
  })

  describe('when something fails', () => {
    const makeOld = userId => knex.raw(
      "update users set settings = jsonb_set(settings, '{account_deletion,requested_at}', to_jsonb(?::text)) where id = ?",
      [new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(), userId]
    )

    afterEach(() => knex.raw('alter table comments drop constraint if exists test_block_deletion'))

    it('rolls the cleanup back, reports no personal data, and finishes once the cron queues it again', async () => {
      const user = await createUserWithEverything()
      await user.sanelyDeleteUser()
      await makeOld(user.id)
      // Postgres puts the whole row in the error detail when a check constraint fails
      await knex.raw("alter table comments add constraint test_block_deletion check (text <> 'Comment by deleted user') not valid")

      const error = await User.finishAccountDeletion({ userId: user.id }).then(() => null, err => err)
      expect(error.message).to.equal(`Deleting account ${user.id} failed at "UPDATE comments SET text = 'Comment by deleted user' WHERE user_id = :userId" (23514 test_block_deletion)`)
      expect(Object.keys(error)).to.be.empty
      expect((await knex('posts').where({ user_id: user.id }).first()).name).to.equal('secret title')
      expect(await event(user.id)).to.be.empty

      queued = []
      await User.requeueUnfinishedDeletions()
      expect(queued).to.deep.include(['User', 'finishAccountDeletion', { userId: user.id }])

      await knex.raw('alter table comments drop constraint test_block_deletion')
      expect(await User.finishAccountDeletion({ userId: user.id })).to.equal(true)
      expect(await settingsOf(user.id)).to.equal(null)
      queued = []
      await User.requeueUnfinishedDeletions()
      expect(queued.filter(([, , { userId }]) => userId === user.id)).to.be.empty
    })

    it('keeps trying to delete uploads, with the data already removed', async () => {
      const user = await createUserWithEverything()
      await user.sanelyDeleteUser()
      const failing = spy(() => Promise.reject(Object.assign(new Error('secret.png'), { code: 'SlowDown' })))
      mockify(Media, 'deleteMediaByUrl', failing)
      await expect(User.finishAccountDeletion({ userId: user.id })).to.be.rejectedWith(`Deleting account ${user.id} failed at "delete uploads" (SlowDown)`)
      expect((await knex('posts').where({ user_id: user.id }).first()).name).to.equal('Post by deleted user')

      mockify(Media, 'deleteMediaByUrl', ({ urls }) => { deletedUrls.push(urls); return Promise.resolve() })
      expect(await User.finishAccountDeletion({ userId: user.id })).to.equal(true)
      expect(deletedUrls[0]).to.include(user.get('avatar_url'))
    })

    it('still counts as deleted when the job could not be queued, and the cron picks it up', async () => {
      const user = await createUser()
      let attempts = 0
      mockify(Queue, 'classMethod', () => { attempts++; return Promise.reject(new Error('redis is down')) })
      expect(await user.sanelyDeleteUser()).to.equal(true)
      expect(attempts).to.equal(1)

      await makeOld(user.id)
      mockify(Queue, 'classMethod', (...args) => { queued.push(args); return Promise.resolve() })
      await User.requeueUnfinishedDeletions()
      expect(queued).to.deep.include(['User', 'finishAccountDeletion', { userId: user.id }])
    })

    it('does not queue a deletion again while its job may still be running', async () => {
      const user = await createUser()
      await user.sanelyDeleteUser()
      queued = []
      await User.requeueUnfinishedDeletions()
      expect(queued.filter(([, , { userId }]) => userId === user.id)).to.be.empty
    })
  })

  describe('the mutations', () => {
    it('deleteMe also ends the session of the request, and succeeds when repeated', async () => {
      const user = await createUser()
      const req = { session: { userId: user.id, destroy: spy(cb => cb()) } }
      expect(await deleteUser({ userId: user.id, req })).to.deep.equal({ success: true })
      expect(req.session.destroy).to.have.been.called()
      expect(await deleteUser({ userId: user.id, req })).to.deep.equal({ success: true })
      expect(queued).to.have.length(1)
    })

    it('updateMe gives a clear error for an inactive user', async () => {
      const user = await createUser({ active: false })
      await expect(updateMe('session', user.id, { name: 'New Name' })).to.be.rejectedWith('User not found')
    })
  })
})
