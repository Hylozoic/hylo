/* eslint-disable no-unused-expressions */
/* global HyloProSubscription */
import { randomUUID } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { createRequestHandler, makeMutations, makeAuthenticatedQueries } from './index'
import { clearUndeliverable, markUndeliverable } from '../../lib/email/undeliverable'
import '../../test/setup'
import factories from '../../test/setup/factories'
import { mockify, spyify, unspyify } from '../../test/setup/helpers'
import { some } from 'lodash/fp'
import { updateFollowers } from '../models/post/util'

describe('graphql request handler', () => {
  let handler,
    req, res,
    user, user2,
    group,
    post, post2, comment, media, groupExtension, extension

  before(async () => {
    handler = createRequestHandler()

    user = factories.user()
    user2 = factories.user()
    group = factories.group()
    post = factories.post({ type: Post.Type.DISCUSSION })
    post2 = factories.post({ type: Post.Type.REQUEST })
    comment = factories.comment()
    media = factories.media()
    const earlier = new Date(new Date().getTime() - 86400000)
    extension = factories.extension({ type: 'test', created_at: earlier })

    await group.save()
    await user.save()
    await user2.save()
    await post.save({ user_id: user.id })
    await post2.save()
    await comment.save({ post_id: post.id })
    await media.save({ comment_id: comment.id })
    await extension.save()

    groupExtension = factories.groupExtension({ group_id: group.id, extension_id: extension.id, active: true, data: { 'key-test': 'value-test' } })
    await groupExtension.save()
    return Promise.all([
      group.posts().attach(post),
      group.posts().attach(post2),
      group.addMembers([user.id, user2.id]).then((memberships) => {
        const earlier = new Date(new Date().getTime() - 86400000)
        return memberships[0].save({ created_at: earlier }, { patch: true })
      })
    ])
      .then(() => Promise.all([
        updateFollowers(post),
        updateFollowers(post2)
      ]))
  })

  after(async function () {
    await groupExtension.destroy()
    await extension.destroy()
  })

  beforeEach(() => {
    req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = {
      'Content-Type': 'application/json'
    }
    req.session = {
      userId: user.id,
      destroy: () => {}
    }
    req.user = user
    res = factories.mock.response()
  })

  describe('with a simple query', () => {
    it('responds as expected', async () => {
      // TODO: .inject is no longer provided with Yoga 3.x forward ref. here for what to do instead:
      // https://the-guild.dev/graphql/yoga-server/v3/migration/migration-from-yoga-v2#removed-inject-method
      const { executionResult } = await handler.inject({
        document: `{
          me {
            name
            memberships {
              group {
                name
              }
            }
            posts {
              title
              groups {
                name
              }
            }
          }
        }`,
        serverContext: { req, res }
      })

      return expect(executionResult).to.deep.nested.include({
        data: {
          me: {
            name: user.get('name'),
            memberships: [
              {
                group: {
                  name: group.get('name')
                }
              }
            ],
            posts: [
              {
                title: post.get('name'),
                groups: [
                  {
                    name: group.get('name')
                  }
                ]
              }
            ]
          }
        }
      })
    })
  })

  describe('Person.canMessage', () => {
    it('is true for a fellow group member and false for yourself', async () => {
      const { executionResult } = await handler.inject({
        document: `{
          other: person(id: "${user2.id}") { canMessage }
          self: person(id: "${user.id}") { canMessage }
        }`,
        serverContext: { req, res }
      })
      expect(executionResult.errors).to.be.undefined
      expect(executionResult.data).to.deep.equal({
        other: { canMessage: true },
        self: { canMessage: false }
      })
    })
  })

  describe('connections', () => {
    it('includes people who messaged me only with includeIncoming, once each, as the other person', async () => {
      const messagedMe = await factories.user().save()
      const messagedEachOther = await factories.user().save()
      const blockedMe = await factories.user().save()
      await UserConnection.create(messagedMe.id, user.id, UserConnection.Type.MESSAGE)
      await UserConnection.create(messagedEachOther.id, user.id, UserConnection.Type.MESSAGE)
      await UserConnection.create(user.id, messagedEachOther.id, UserConnection.Type.MESSAGE)
      await UserConnection.create(blockedMe.id, user.id, UserConnection.Type.MESSAGE)
      await BlockedUser.create(blockedMe.id, user.id)

      let executionResult
      try {
        ({ executionResult } = await handler.inject({
          document: `{
            outgoing: connections(first: 50) { items { person { id } } }
            both: connections(first: 50, includeIncoming: true) { total items { person { id } } }
          }`,
          serverContext: { req, res }
        }))
      } finally {
        // Later tests query as this user: a block hides posts with no author, for example
        await bookshelf.knex('blocked_users').where('user_id', blockedMe.id).del()
        await bookshelf.knex('user_connections').where('user_id', user.id).orWhere('other_user_id', user.id).del()
      }
      expect(executionResult.errors).to.be.undefined
      const personIds = set => set.items.map(c => c.person.id).sort()
      expect(personIds(executionResult.data.outgoing)).to.deep.equal([String(messagedEachOther.id)])
      expect(personIds(executionResult.data.both)).to.deep.equal([String(messagedEachOther.id), String(messagedMe.id)].sort())
      expect(executionResult.data.both.total).to.equal(2)
    })
  })

  describe('Group Hylo Pro fields', () => {
    let proGroup, steward, member

    before(async () => {
      proGroup = await factories.group().save()
      steward = await factories.user().save()
      await steward.joinGroup(proGroup, { assignAdministrator: true })
      // A separate member, so other specs' queries of `user`'s memberships are unaffected
      member = await factories.user().save()
      await member.joinGroup(proGroup)
      await HyloProSubscription.forge({
        group_id: proGroup.id,
        source: 'stripe',
        status: 'active',
        interval: 'year',
        stripe_subscription_id: 'sub_graphql_pro',
        stripe_customer_id: 'cus_graphql_pro',
        cancel_at_period_end: true,
        cancel_at: new Date('2099-01-01T00:00:00Z'),
        current_period_end: new Date('2099-01-01T00:00:00Z')
      }).save()
    })

    const query = id => `{ group(id: "${id}") {
      hasPro
      proState
      proFeatures { designedViews recording }
      proBilling {
        hasPro state graceEndsAt canUpgrade canManage needsPaymentUpdate tier
        features { designedViews recording }
        subscription { source status active interval cancelAtPeriodEnd endsAt }
        grant { id }
        plans { interval unitAmount currency }
      }
    } }`

    it('shows billing details to stewards with Administration', async () => {
      req.session.userId = steward.id
      req.user = steward
      const { executionResult } = await handler.inject({ document: query(proGroup.id), serverContext: { req, res } })
      expect(executionResult.errors).to.be.undefined
      const { hasPro, proState, proFeatures, proBilling } = executionResult.data.group
      expect(hasPro).to.equal(true)
      // The subscription is set to cancel at the period end, so stewards see 'cancelled'; Pro and its features stay on until then
      expect(proState).to.equal('cancelled')
      expect(proFeatures).to.deep.equal({ designedViews: true, recording: false })
      expect(proBilling).to.deep.include({ hasPro: true, state: 'cancelled', graceEndsAt: null, canUpgrade: false, canManage: true, needsPaymentUpdate: false, grant: null, tier: 'pro' })
      expect(proBilling.features).to.deep.equal({ designedViews: true, recording: false })
      expect(proBilling.subscription).to.deep.include({
        source: 'stripe',
        status: 'active',
        active: true,
        interval: 'year',
        cancelAtPeriodEnd: true
      })
      expect(new Date(proBilling.subscription.endsAt).toISOString()).to.equal('2099-01-01T00:00:00.000Z')
      expect(proBilling.plans).to.deep.equal([
        { interval: 'month', unitAmount: 6000, currency: 'usd' },
        { interval: 'year', unitAmount: 60000, currency: 'usd' }
      ])
    })

    it("hides billing details, and the 'cancelled' state, from other members", async () => {
      req.session.userId = member.id
      req.user = member
      const { executionResult } = await handler.inject({ document: query(proGroup.id), serverContext: { req, res } })
      expect(executionResult.errors).to.be.undefined
      expect(executionResult.data.group).to.deep.equal({ hasPro: true, proState: 'active', proFeatures: { designedViews: true, recording: false }, proBilling: null })
    })

    it("shows the grace state only to stewards; other members see 'active'", async () => {
      const graceGroup = await factories.group().save()
      await steward.joinGroup(graceGroup, { assignAdministrator: true })
      await member.joinGroup(graceGroup)
      const periodStart = new Date(Date.now() - 24 * 60 * 60 * 1000)
      await HyloProSubscription.forge({
        group_id: graceGroup.id,
        source: 'stripe',
        status: 'past_due',
        interval: 'month',
        stripe_subscription_id: 'sub_graphql_grace',
        stripe_customer_id: 'cus_graphql_grace',
        current_period_start: periodStart,
        current_period_end: new Date('2099-01-01T00:00:00Z')
      }).save()

      req.session.userId = steward.id
      req.user = steward
      let { executionResult } = await handler.inject({ document: query(graceGroup.id), serverContext: { req, res } })
      expect(executionResult.errors).to.be.undefined
      // Features keep working in grace
      expect(executionResult.data.group).to.deep.include({ hasPro: true, proState: 'grace', proFeatures: { designedViews: true, recording: false } })
      expect(executionResult.data.group.proBilling).to.deep.include({ hasPro: true, state: 'grace', needsPaymentUpdate: true })
      expect(new Date(executionResult.data.group.proBilling.graceEndsAt).getTime())
        .to.equal(periodStart.getTime() + HyloProSubscription.STRIPE_GRACE_DAYS * 24 * 60 * 60 * 1000)

      req.session.userId = member.id
      req.user = member
      ;({ executionResult } = await handler.inject({ document: query(graceGroup.id), serverContext: { req, res } }))
      expect(executionResult.errors).to.be.undefined
      expect(executionResult.data.group).to.deep.equal({ hasPro: true, proState: 'active', proFeatures: { designedViews: true, recording: false }, proBilling: null })
    })

    it("shows the 'refunded' state to every member, and explains it on the Billing tab", async () => {
      const refundedGroup = await factories.group().save()
      await steward.joinGroup(refundedGroup, { assignAdministrator: true })
      await member.joinGroup(refundedGroup)
      await HyloProSubscription.forge({
        group_id: refundedGroup.id,
        source: 'stripe',
        status: 'canceled',
        interval: 'month',
        stripe_subscription_id: 'sub_graphql_refunded',
        stripe_customer_id: 'cus_graphql_refunded',
        current_period_end: new Date('2099-01-01T00:00:00Z'),
        ended_at: new Date(Date.now() - 60 * 1000),
        refunded_at: new Date(Date.now() - 60 * 1000)
      }).save()

      req.session.userId = steward.id
      req.user = steward
      let { executionResult } = await handler.inject({ document: query(refundedGroup.id), serverContext: { req, res } })
      expect(executionResult.errors).to.be.undefined
      expect(executionResult.data.group).to.deep.include({ hasPro: false, proState: 'refunded' })
      expect(executionResult.data.group.proBilling).to.deep.include({ hasPro: false, state: 'refunded', canUpgrade: true })

      req.session.userId = member.id
      req.user = member
      ;({ executionResult } = await handler.inject({ document: query(refundedGroup.id), serverContext: { req, res } }))
      expect(executionResult.errors).to.be.undefined
      expect(executionResult.data.group).to.deep.equal({ hasPro: false, proState: 'refunded', proFeatures: { designedViews: false, recording: false }, proBilling: null })
    })

    it('has no billing for spaces, even for their stewards', async () => {
      const space = await factories.group({ type: 'space', parent_id: proGroup.id }).save()
      await steward.joinGroup(space, { assignAdministrator: true })
      req.session.userId = steward.id
      req.user = steward
      const { executionResult } = await handler.inject({ document: query(space.id), serverContext: { req, res } })
      expect(executionResult.errors).to.be.undefined
      expect(executionResult.data.group.proBilling).to.equal(null)
    })
  })

  describe('Hylo Pro management', () => {
    let staff, steward, proGroup, oldAdmins

    before(async () => {
      staff = await factories.user().save()
      steward = await factories.user().save()
      proGroup = await factories.group().save()
      await steward.joinGroup(proGroup, { assignAdministrator: true })
      oldAdmins = process.env.HYLO_ADMINS
      process.env.HYLO_ADMINS = String(staff.id)
    })

    after(async () => {
      process.env.HYLO_ADMINS = oldAdmins
      await HyloProSubscription.query().where({ group_id: proGroup.id }).del()
    })

    const as = person => {
      req.session.userId = person.id
      req.user = person
    }

    it("refuses a group's own stewards", async () => {
      as(steward)
      const { executionResult } = await handler.inject({ document: '{ hyloProMetrics { activeGroups } }', serverContext: { req, res } })
      expect(executionResult.errors[0].message).to.match(/Admin access required/)
      expect(executionResult.data.hyloProMetrics).to.equal(null)

      const mutation = `mutation { grantHyloPro(groupId: "${proGroup.id}") { id } }`
      const result = await handler.inject({ document: mutation, serverContext: { req, res } })
      expect(result.executionResult.errors[0].message).to.match(/Admin access required/)
      expect(await proGroup.hasPro()).to.be.false
    })

    it('lets Hylo staff grant Pro and see it in the list and metrics', async () => {
      as(staff)
      // The grant form first resolves what staff typed, then grants by id
      const lookup = await handler.inject({
        document: `{ hyloProGroups(slugOrId: "${proGroup.get('slug')}") { id name slug } }`,
        serverContext: { req, res }
      })
      expect(lookup.executionResult.errors, JSON.stringify(lookup.executionResult.errors)).to.be.undefined
      expect(lookup.executionResult.data.hyloProGroups).to.deep.equal([{ id: String(proGroup.id), name: proGroup.get('name'), slug: proGroup.get('slug') }])

      const grant = await handler.inject({
        document: `mutation { grantHyloPro(groupId: "${lookup.executionResult.data.hyloProGroups[0].id}", tier: "pro_plus", features: [{ key: "singleSignOn", enabled: true }], expiresAt: "2099-01-01T00:00:00Z", note: "pilot") {
          source status active note expiresAt tier features { key enabled } group { id } grantedBy { id }
        } }`,
        serverContext: { req, res }
      })
      expect(grant.executionResult.errors).to.be.undefined
      expect(grant.executionResult.data.grantHyloPro).to.deep.include({ source: 'manual', status: 'active', active: true, note: 'pilot', tier: 'pro_plus' })
      expect(grant.executionResult.data.grantHyloPro.features).to.deep.equal([{ key: 'singleSignOn', enabled: true }])
      expect(grant.executionResult.data.grantHyloPro.group.id).to.equal(String(proGroup.id))
      expect(grant.executionResult.data.grantHyloPro.grantedBy.id).to.equal(String(staff.id))

      const { executionResult } = await handler.inject({
        document: `{
          hyloProMetrics { activeGroups manualGroups months { month grants } }
          hyloProSubscriptions(filter: "manual", search: "${proGroup.get('slug')}") { total items { note group { slug } } }
        }`,
        serverContext: { req, res }
      })
      expect(executionResult.errors).to.be.undefined
      expect(executionResult.data.hyloProMetrics.activeGroups).to.be.at.least(1)
      expect(executionResult.data.hyloProMetrics.months).to.have.length(6)
      expect(executionResult.data.hyloProSubscriptions).to.deep.equal({ total: 1, items: [{ note: 'pilot', group: { slug: proGroup.get('slug') } }] })
    })
  })

  describe('deprecated social profile fields', () => {
    it('still resolves to null on Me and Person for older mobile app builds', async () => {
      const { executionResult } = await handler.inject({
        document: `{
          me { facebookUrl linkedinUrl twitterName }
          person(id: "${user2.id}") { facebookUrl linkedinUrl twitterName }
        }`,
        serverContext: { req, res }
      })
      const nulls = { facebookUrl: null, linkedinUrl: null, twitterName: null }
      expect(executionResult.errors).to.be.undefined
      expect(executionResult.data).to.deep.equal({ me: nulls, person: nulls })
    })
  })

  describe('emailUndeliverable', () => {
    it('is only set by delivery events, never by the person\'s settings', async () => {
      const inject = document => handler.inject({ document, serverContext: { req, res } }).then(r => r.executionResult)
      expect((await inject('{ me { emailUndeliverable } }')).data).to.deep.equal({ me: { emailUndeliverable: false } })

      await markUndeliverable(user.get('email'), 'bounce')
      expect((await inject('{ me { emailUndeliverable } }')).data).to.deep.equal({ me: { emailUndeliverable: true } })

      for (const field of ['emailUndeliverable', 'email_undeliverable']) {
        const { errors } = await inject(`mutation { updateMe(changes: { settings: { ${field}: null } }) { id } }`)
        expect(errors[0].message).to.contain(`Field "${field}" is not defined by type "UserSettingsInput"`)
      }
      await clearUndeliverable(user.id)
    })
  })

  describe('retained paid access for former members', () => {
    const grantGroupScope = (userId, groupId, sourceId, expiresAt = null) =>
      bookshelf.knex('user_scopes').insert({
        user_id: userId,
        scope: `group:${groupId}`,
        expires_at: expiresAt,
        source_kind: 'grant',
        source_id: sourceId,
        created_at: new Date(),
        updated_at: new Date()
      })

    const fetchGroupAs = async (viewer, slug) => {
      req.session.userId = viewer.id
      req.user = viewer
      const { executionResult } = await handler.inject({
        document: `{
          group(slug: "${slug}") {
            id
            name
            hasValidScope
            currentUserMembershipActive
            posts { total items { id } }
            viewPosts { total items { id } }
            members { total items { id } }
            memberships { items { id } }
          }
        }`,
        serverContext: { req, res }
      })
      expect(executionResult.errors).to.not.exist
      return executionResult.data.group
    }

    it('returns a hidden paid group to a former member with a valid scope, without its content', async () => {
      const formerMember = await factories.user().save()
      const activeMember = await factories.user().save()
      const paidGroup = await factories.group().save({ paywall: true, visibility: Group.Visibility.HIDDEN })
      const groupPost = await factories.post({ type: Post.Type.DISCUSSION }).save({ user_id: activeMember.id })
      await paidGroup.posts().attach(groupPost)
      await paidGroup.addMembers([formerMember, activeMember])
      await paidGroup.removeMembers([formerMember])
      await grantGroupScope(formerMember.id, paidGroup.id, 999999998)

      const result = await fetchGroupAs(formerMember, paidGroup.get('slug'))
      expect(result).to.deep.include({
        id: paidGroup.id,
        name: paidGroup.get('name'),
        hasValidScope: true,
        currentUserMembershipActive: false
      })
      expect(result.posts).to.deep.equal({ total: 0, items: [] })
      expect(result.viewPosts).to.deep.equal({ total: 0, items: [] })
      expect(result.members.items).to.deep.equal([])
      expect(result.memberships.items).to.deep.equal([])

      // An active member sees the same content, so the empty lists above come from the access checks
      const asActiveMember = await fetchGroupAs(activeMember, paidGroup.get('slug'))
      expect(asActiveMember.posts.items.map(p => p.id)).to.include(groupPost.id)
      expect(asActiveMember.members.items.map(m => m.id)).to.include(activeMember.id)
    })

    it('does not return a hidden paid group once the former member\'s scope has expired', async () => {
      const formerMember = await factories.user().save()
      const paidGroup = await factories.group().save({ paywall: true, visibility: Group.Visibility.HIDDEN })
      await paidGroup.addMembers([formerMember])
      await paidGroup.removeMembers([formerMember])
      await grantGroupScope(formerMember.id, paidGroup.id, 999999994, new Date(Date.now() - 86400000))

      expect(await fetchGroupAs(formerMember, paidGroup.get('slug'))).to.equal(null)
    })

    it('does not return a hidden paid group to someone with a scope who was never a member', async () => {
      const outsider = await factories.user().save()
      const paidGroup = await factories.group().save({ paywall: true, visibility: Group.Visibility.HIDDEN })
      await grantGroupScope(outsider.id, paidGroup.id, 999999993)

      expect(await fetchGroupAs(outsider, paidGroup.get('slug'))).to.equal(null)
    })

    it('does not return a hidden group that is not paywalled to a former member', async () => {
      const formerMember = await factories.user().save()
      const freeGroup = await factories.group().save({ paywall: false, visibility: Group.Visibility.HIDDEN })
      await freeGroup.addMembers([formerMember])
      await freeGroup.removeMembers([formerMember])
      await grantGroupScope(formerMember.id, freeGroup.id, 999999992)

      expect(await fetchGroupAs(formerMember, freeGroup.get('slug'))).to.equal(null)
    })

    it('exposes scope and prior-membership state through GroupDetails fields', async () => {
      const paidUser = await factories.user().save()
      const paidGroup = await factories.group().save({ paywall: true, visibility: Group.Visibility.PUBLIC })
      await paidGroup.addMembers([paidUser])
      await paidGroup.removeMembers([paidUser])
      req.session.userId = paidUser.id
      req.user = paidUser
      await bookshelf.knex('user_scopes').insert({
        user_id: paidUser.id,
        scope: `group:${paidGroup.id}`,
        expires_at: null,
        source_kind: 'grant',
        source_id: 999999996,
        created_at: new Date(),
        updated_at: new Date()
      })

      const { executionResult } = await handler.inject({
        document: `{
          group(slug: "${paidGroup.get('slug')}") {
            hasValidScope
            currentUserMembershipActive
          }
        }`,
        serverContext: { req, res }
      })

      expect(executionResult.errors).to.not.exist
      expect(executionResult.data.group).to.deep.equal({
        hasValidScope: true,
        currentUserMembershipActive: false
      })
    })

    it('distinguishes active, inactive, and absent current-user memberships', async () => {
      const paidUser = await factories.user().save()
      const paidGroup = await factories.group().save({ paywall: true, visibility: Group.Visibility.PUBLIC })
      await paidGroup.addMembers([paidUser])
      req.session.userId = paidUser.id
      req.user = paidUser
      await bookshelf.knex('user_scopes').insert({
        user_id: paidUser.id,
        scope: `group:${paidGroup.id}`,
        expires_at: null,
        source_kind: 'grant',
        source_id: 999999995,
        created_at: new Date(),
        updated_at: new Date()
      })

      const readGroupAccess = async () => {
        const { executionResult } = await handler.inject({
          document: `{
            group(slug: "${paidGroup.get('slug')}") {
              hasValidScope
              currentUserMembershipActive
            }
          }`,
          serverContext: { req, res }
        })
        expect(executionResult.errors).to.not.exist
        return executionResult.data.group
      }

      expect(await readGroupAccess()).to.deep.equal({ hasValidScope: true, currentUserMembershipActive: true })
      await paidGroup.removeMembers([paidUser])
      expect(await readGroupAccess()).to.deep.equal({ hasValidScope: true, currentUserMembershipActive: false })
      await bookshelf.knex('user_scopes').where({ user_id: paidUser.id, scope: `group:${paidGroup.id}` }).del()
      expect(await readGroupAccess()).to.deep.equal({ hasValidScope: false, currentUserMembershipActive: false })

      const neverMember = await factories.user().save()
      req.session.userId = neverMember.id
      req.user = neverMember
      expect(await readGroupAccess()).to.deep.equal({ hasValidScope: false, currentUserMembershipActive: null })
    })

    it('does not return a protected paid group to a former member without a valid scope', async () => {
      const formerMember = await factories.user().save()
      const paidGroup = await factories.group().save({ paywall: true, visibility: Group.Visibility.PROTECTED })
      await paidGroup.addMembers([formerMember])
      await paidGroup.removeMembers([formerMember])

      expect(await fetchGroupAs(formerMember, paidGroup.get('slug'))).to.equal(null)
    })

    it('reactivates the existing membership through the GraphQL mutation', async () => {
      const paidUser = await factories.user().save()
      const paidGroup = await factories.group().save({ paywall: true })
      await paidGroup.addMembers([paidUser])
      const originalMembership = await GroupMembership.forPair(paidUser, paidGroup).fetch()
      await paidGroup.removeMembers([paidUser])
      req.session.userId = paidUser.id
      req.user = paidUser
      await bookshelf.knex('user_scopes').insert({
        user_id: paidUser.id,
        scope: `group:${paidGroup.id}`,
        expires_at: null,
        source_kind: 'grant',
        source_id: 999999997,
        created_at: new Date(),
        updated_at: new Date()
      })

      const { executionResult } = await handler.inject({
        document: `mutation {
          rejoinGroup(groupId: "${paidGroup.id}") {
            id
            groupId
          }
        }`,
        serverContext: { req, res }
      })

      expect(executionResult.errors).to.not.exist
      expect(executionResult.data.rejoinGroup).to.deep.equal({
        id: originalMembership.id,
        groupId: paidGroup.id
      })
    })
  })

  describe('with a complex query', function () {
    this.timeout(10000)
    let thread, message

    before(async () => {
      thread = factories.post({ type: Post.Type.THREAD })
      await thread.save()
      await comment.save({ user_id: user2.id })

      message = await factories.comment({
        post_id: thread.id,
        user_id: user2.id
      }).save()

      await post.addFollowers([user2.id])
      await thread.addFollowers([user.id, user2.id])
    })

    it('responds as expected', async () => {
      const { executionResult } = await handler.inject({
        document: `{
          me {
            name
            memberships {
              group {
                name
              }
            }
            posts {
              title
              groups {
                name
              }
              comments {
                items {
                  text
                  creator {
                    name
                  }
                }
              }
              followers {
                name
              }
              followersTotal
            }
            messageThreads {
              total
              hasMore
              items {
                id
                messages {
                  items {
                    text
                    creator {
                      name
                    }
                  }
                }
                participants {
                  name
                }
                participantsTotal
              }
            }
          }
        }`,
        serverContext: { req, res }
      })

      return expect(executionResult).to.deep.nested.include({
        data: {
          me: {
            name: user.get('name'),
            memberships: [
              {
                group: {
                  name: group.get('name')
                }
              }
            ],
            posts: [
              {
                title: post.get('name'),
                groups: [
                  {
                    name: group.get('name')
                  }
                ],
                comments: {
                  items: [
                    {
                      text: comment.text(),
                      creator: {
                        name: user2.get('name')
                      }
                    }
                  ]
                },
                followers: [
                  {
                    name: user2.get('name')
                  }
                ],
                followersTotal: 1
              }
            ],
            messageThreads: {
              hasMore: false,
              total: 1,
              items: [
                {
                  id: thread.id,
                  messages: {
                    items: [
                      {
                        text: message.get('text'),
                        creator: {
                          name: user2.get('name')
                        }
                      }
                    ]
                  },
                  participants: [
                    {
                      name: user.get('name')
                    },
                    {
                      name: user2.get('name')
                    }
                  ],
                  participantsTotal: 2
                }
              ]
            }
          }
        }
      })
    })

    it('filters messageThreads by search (case-insensitive)', async () => {
      await user2.save({ name: 'Jodie Crowe' }, { patch: true })
      await message.save({ text: 'Hey Jodie!!' }, { patch: true })

      const { executionResult: noMatch } = await handler.inject({
        document: `{
          me {
            messageThreads(search: "zzznomatch") {
              items { id }
            }
          }
        }`,
        serverContext: { req, res }
      })
      expect(noMatch.data.me.messageThreads.items).to.deep.equal([])

      const { executionResult: byName } = await handler.inject({
        document: `{
          me {
            messageThreads(search: "jodie") {
              items { id }
            }
          }
        }`,
        serverContext: { req, res }
      })
      expect(byName.data.me.messageThreads.items).to.deep.equal([{ id: thread.id }])

      const { executionResult: byMessage } = await handler.inject({
        document: `{
          me {
            messageThreads(search: "hey jodie") {
              items { id }
            }
          }
        }`,
        serverContext: { req, res }
      })
      expect(byMessage.data.me.messageThreads.items).to.deep.equal([{ id: thread.id }])
    })
  })

  describe('querying Comment attachments', () => {
    it('responds as expected', async () => {
      const { executionResult } = await handler.inject({
        document: `{
          post (id: ${post.id}) {
            comments {
              items {
                text
                attachments {
                  id
                  type
                  position
                  url
                }
              }
            }
          }
        }`,
        serverContext: { req, res }
      })

      return expect(executionResult).to.deep.nested.include({
        data: {
          post: {
            comments: {
              items: [
                {
                  text: comment.text(),
                  attachments: [
                    {
                      id: media.id,
                      type: media.get('type'),
                      position: media.get('position'),
                      url: media.get('url')
                    }
                  ]
                }
              ]
            }
          }
        }
      })
    })
  })

  describe('with a malformed id', () => {
    it('returns null for post and person instead of a database error', async () => {
      const { executionResult } = await handler.inject({
        document: `{
          post(id: "${post.id}View") { id }
          person(id: "${user.id}View") { id }
        }`,
        serverContext: { req, res }
      })

      expect(executionResult.errors).to.be.undefined
      expect(executionResult.data).to.deep.equal({ post: null, person: null })
    })
  })

  describe('without a logged-in user', () => {
    beforeEach(() => {
      req.session = {}
    })

    it('returns null for a malformed post or person id', async () => {
      const { executionResult } = await handler.inject({
        document: `{
          post(id: "56667View") { id }
          person(id: "56667View") { id }
        }`,
        serverContext: { req, res }
      })

      expect(executionResult.errors).to.be.undefined
      expect(executionResult.data).to.deep.equal({ post: null, person: null })
    })

    it('returns only the public posts of a public group from viewPosts', async () => {
      const publicGroup = await factories.group({ visibility: Group.Visibility.PUBLIC }).save()
      const author = await factories.user().save()
      await publicGroup.addMembers([author.id])
      const publicPost = await factories.post({ type: Post.Type.DISCUSSION, user_id: author.id, is_public: true }).save()
      await publicPost.groups().attach(publicGroup.id)
      const privatePost = await factories.post({ type: Post.Type.DISCUSSION, user_id: author.id, is_public: false }).save()
      await privatePost.groups().attach(publicGroup.id)

      const { executionResult } = await handler.inject({
        document: `{
          group(id: ${publicGroup.id}) {
            viewPosts(first: 10) { items { id } }
          }
        }`,
        serverContext: { req, res }
      })

      expect(executionResult.errors).to.be.undefined
      expect(executionResult.data.group.viewPosts.items).to.deep.equal([{ id: String(publicPost.id) }])
    })

    it('shows "not logged in" errors for most queries', async () => {
      const { executionResult } = await handler.inject({
        document: `{
          me {
            name
          }
          group(id: 9) {
            name
          }
        }`,
        serverContext: { req, res }
      })

      return expect(executionResult).to.deep.nested.include({
        data: {
          me: null,
          group: null
        }
      })
    })

    it('does not return group members or their contact details', async () => {
      const publicGroup = await factories.group({
        visibility: Group.Visibility.PUBLIC,
        settings: { public_member_directory: true }
      }).save()
      const privateDirectory = await factories.group({
        visibility: Group.Visibility.PUBLIC,
        settings: { public_member_directory: false }
      }).save()
      const member = await factories.user({
        contact_email: 'member@example.com',
        contact_phone: '5551212',
        location: 'Barcelona, Spain',
        bio: 'secret bio',
        last_active_at: new Date()
      }).save()
      await publicGroup.addMembers([member.id])
      await privateDirectory.addMembers([member.id])

      const { executionResult } = await handler.inject({
        document: `{
          groups(first: 10) {
            items {
              id
              members(first: 5) {
                items { id name contactEmail contactPhone location bio lastActiveAt }
              }
            }
          }
          group(id: "${publicGroup.id}") {
            members(first: 5) {
              items { id name contactEmail contactPhone lastActiveAt }
            }
          }
          privateDirectory: group(slug: "${privateDirectory.get('slug')}") {
            settings { publicMemberDirectory }
            members(first: 5, offset: 0) {
              items { id name contactEmail contactPhone location bio }
            }
          }
        }`,
        serverContext: { req, res }
      })

      expect(executionResult.errors).to.not.be.ok
      const listed = executionResult.data.groups.items.find(item => item.id === String(publicGroup.id))
      expect(listed.members.items).to.deep.equal([])
      expect(executionResult.data.group.members.items).to.deep.equal([])
      expect(executionResult.data.privateDirectory.settings.publicMemberDirectory).to.equal(false)
      expect(executionResult.data.privateDirectory.members.items).to.deep.equal([])
    })

    it('only shows who wrote public posts and comments, not their profile', async () => {
      const author = await factories.user({
        name: 'Public Author',
        tagline: 'hello',
        contact_email: 'author@example.com',
        contact_phone: '5551212',
        location: 'Barcelona, Spain',
        bio: 'secret bio',
        last_active_at: new Date()
      }).save()
      await UserProfileLink.create({
        userId: author.id,
        url: 'https://author.example.com',
        title: null
      })
      const authorGroup = await factories.group().save()
      await authorGroup.addMembers([author.id])
      const publicPost = await factories.post({ user_id: author.id, is_public: true }).save()
      await authorGroup.posts().attach(publicPost)
      await factories.comment({ post_id: publicPost.id, user_id: author.id }).save()

      const profileFields = `id name tagline contactEmail contactPhone location bio url lastActiveAt
        locationObject { id } memberships { id } membershipsTotal groupRoles { items { id } } skills { items { name } } posts { items { id } }`
      const { executionResult } = await handler.inject({
        document: `{
          post(id: "${publicPost.id}") {
            creator { ${profileFields} }
            comments { items { creator { ${profileFields} } } }
          }
        }`,
        serverContext: { req, res }
      })

      expect(executionResult.errors).to.not.be.ok
      const hiddenProfile = {
        id: String(author.id),
        name: 'Public Author',
        tagline: 'hello',
        contactEmail: null,
        contactPhone: null,
        location: null,
        bio: null,
        url: null,
        lastActiveAt: null,
        locationObject: null,
        memberships: [],
        membershipsTotal: 0,
        groupRoles: { items: [] },
        skills: { items: [] },
        posts: { items: [] }
      }
      expect(executionResult.data.post.creator).to.deep.equal(hiddenProfile)
      expect(executionResult.data.post.comments.items[0].creator).to.deep.equal(hiddenProfile)
    })

    it('shows skills and public groups on an opted-in public profile', async () => {
      const suffix = randomUUID().slice(0, 8)
      const person = await factories.user({
        name: 'Public Profile',
        tagline: 'hello there',
        bio: 'Visible bio',
        contact_email: 'hidden@example.com',
        is_profile_public: true
      }).save()
      await UserProfileLink.create({
        userId: person.id,
        url: 'https://example.com/public',
        title: null
      })
      const skill = await factories.skill({ name: `dreaming-${suffix}` }).save()
      await skill.users().attach({ user_id: person.id })
      const publicGroup = await factories.group({
        name: `Public Group ${suffix}`,
        visibility: Group.Visibility.PUBLIC
      }).save()
      const privateGroup = await factories.group({
        name: `Private Group ${suffix}`,
        visibility: Group.Visibility.PROTECTED
      }).save()
      await publicGroup.addMembers([person.id])
      await privateGroup.addMembers([person.id])

      const { executionResult } = await handler.inject({
        document: `{
          person(id: "${person.id}") {
            id
            name
            tagline
            bio
            contactEmail
            url
            skills { items { name } }
            memberships { id group { name } }
          }
        }`,
        serverContext: { req, res }
      })

      expect(executionResult.errors).to.not.be.ok
      const profile = executionResult.data.person
      expect(profile).to.include({
        id: String(person.id),
        name: 'Public Profile',
        tagline: 'hello there',
        bio: 'Visible bio',
        contactEmail: null,
        url: 'https://example.com/public'
      })
      expect(profile.skills.items.map(item => item.name)).to.include(`dreaming-${suffix}`)
      const groupNames = profile.memberships.map(membership => membership.group.name)
      expect(groupNames).to.include(`Public Group ${suffix}`)
      expect(groupNames).to.not.include(`Private Group ${suffix}`)
    })

    it('shows only public posts on an opted-in public profile', async () => {
      const person = await factories.user({
        name: 'Public Poster',
        is_profile_public: true
      }).save()
      const group = await factories.group({ visibility: Group.Visibility.PUBLIC }).save()
      await group.addMembers([person.id])
      const publicPost = await factories.post({
        user_id: person.id,
        type: Post.Type.DISCUSSION,
        is_public: true,
        name: 'Visible post'
      }).save()
      const privatePost = await factories.post({
        user_id: person.id,
        type: Post.Type.DISCUSSION,
        is_public: false,
        name: 'Hidden post'
      }).save()
      await group.posts().attach(publicPost)
      await group.posts().attach(privatePost)

      const { executionResult } = await handler.inject({
        document: `{
          person(id: "${person.id}") {
            posts(first: 10, order: "desc", sortBy: "created") {
              items { id isPublic }
            }
          }
        }`,
        serverContext: { req, res }
      })

      expect(executionResult.errors).to.not.be.ok
      const ids = executionResult.data.person.posts.items.map(post => post.id)
      expect(ids).to.include(String(publicPost.id))
      expect(ids).to.not.include(String(privatePost.id))
      expect(executionResult.data.person.posts.items.every(post => post.isPublic)).to.equal(true)
    })

    it('allows checkInvitation', async () => {
      const { executionResult } = await handler.inject({
        document: `{
          checkInvitation(invitationToken: "foo") {
            valid
          }
        }`,
        serverContext: { req, res }
      })

      return expect(executionResult).to.deep.nested.include({
        data: {
          checkInvitation: {
            valid: false
          }
        }
      })
    })
  })

  describe('querying group data', () => {
    it('works as expected', async () => {
      const { executionResult } = await handler.inject({
        document: `{
          group(id: "${group.id}") {
            slug
            members(first: 2, sortBy: "join") {
              items {
                name
              }
            }
            posts(first: 1, filter: "${Post.Type.REQUEST}") {
              items {
                title
              }
            }
            groupExtensions{
              items{
                type
                data
              }
            }
          }
        }`,
        serverContext: { req, res }
      })

      return expect(executionResult).to.deep.nested.include({
        data: {
          group: {
            slug: group.get('slug'),
            members: {
              items: [
                { name: user2.get('name') },
                { name: user.get('name') }
              ]
            },
            posts: {
              items: [
                { title: post2.get('name') }
              ]
            },
            groupExtensions: {
              items: [
                {
                  type: 'test',
                  data: {
                    'key-test': 'value-test'
                  }
                }
              ]
            }
          }
        }
      })
    })

    it('returns sanitized page content for page views', async () => {
      const view = await GroupView.forge({
        group_id: group.id,
        type: 'page',
        name: 'About',
        page_content: '<p>Hello<img src="x" onerror="alert(1)"></p><script>alert(2)</script>'
      }).save()

      const { executionResult } = await handler.inject({
        document: `{
          group(id: "${group.id}") {
            groupViews(id: "${view.id}") { items { pageContent } }
          }
        }`,
        serverContext: { req, res }
      })

      await view.destroy()
      expect(executionResult.errors).to.be.undefined
      expect(executionResult.data.group.groupViews.items).to.deep.equal([
        { pageContent: '<p>Hello<img src="x"/></p>' }
      ])
    })

    it('returns collection posts in manual order from viewPosts', async () => {
      const firstPost = await factories.post({ type: Post.Type.DISCUSSION, user_id: user.id }).save()
      const secondPost = await factories.post({ type: Post.Type.DISCUSSION, user_id: user.id }).save()
      const childGroup = await factories.group().save()
      await group.addChild(childGroup)
      await childGroup.addMembers([user.id])
      await group.posts().attach([firstPost, secondPost])
      // Same post in a child group duplicates the groups_posts join. Manual order
      // still has to return one row, in collection order.
      await childGroup.posts().attach(secondPost)

      const view = await GroupView.forge({
        group_id: group.id,
        type: GroupView.Type.COLLECTION,
        name: 'Collection'
      }).save()
      await CollectionPost.create({ view_id: view.id, post_id: secondPost.id, user_id: user.id, order: 0 })
      await CollectionPost.create({ view_id: view.id, post_id: firstPost.id, user_id: user.id, order: 1 })

      const { executionResult } = await handler.inject({
        document: `{
          group(id: "${group.id}") {
            viewPosts(forCollection: "${view.id}", sortBy: "order", first: 10) {
              total
              items { id }
            }
          }
        }`,
        serverContext: { req, res }
      })

      expect(executionResult.errors).to.be.undefined
      expect(executionResult.data.group.viewPosts.items.map(item => item.id)).to.deep.equal([
        String(secondPost.id),
        String(firstPost.id)
      ])
      expect(executionResult.data.group.viewPosts.total).to.equal(2)
    })

    describe('with an invalid sort option', () => {
      it('shows an error', async () => {
        const { executionResult } = await handler.inject({
          document: `{
            group(id: "${group.id}") {
              members(first: 2, sortBy: "height") {
                items {
                  name
                }
              }
            }
          }`,
          serverContext: { req, res }
        })

        return expect(executionResult).to.deep.nested.include({
          'errors[0].message': 'Cannot sort by "height"',
          data: {
            group: {
              members: null
            }
          }
        })
      })
    })
  })

  describe('public posts outside the Commons', () => {
    let token, commonsPost, spacePost, linkPost, privatePost, closedSpace, hiddenPosts

    const run = async (document, session = req.session) => {
      req.session = session
      const { executionResult } = await handler.inject({ document, serverContext: { req, res } })
      expect(executionResult.errors).to.not.be.ok
      return executionResult.data
    }
    const publicStreamIds = async session => (await run(`{
      posts(context: "public", first: 1000) { items { id } }
    }`, session)).posts.items.map(p => p.id)
    const searchIds = async () => (await run(`{
      search(term: "${token}", type: "post", first: 50) { items { content { ... on Post { id } } } }
    }`)).search.items.map(i => i.content.id)

    before(async () => {
      token = `zzcommons${randomUUID().replace(/-/g, '')}0`
      const commons = await factories.group({ allow_in_public: true }).save()
      const commonsSpace = await factories.group({ type: 'space', parent_id: commons.id, allow_in_public: false }).save()
      const closed = await factories.group({ allow_in_public: false }).save()
      closedSpace = await factories.group({ type: 'space', parent_id: closed.id, allow_in_public: false }).save()
      const author = await factories.user().save()
      const makePost = async (inGroup, isPublic, alsoIn) => {
        const p = await factories.post({ type: Post.Type.DISCUSSION, name: `${token} post`, user_id: author.id, is_public: isPublic }).save()
        await inGroup.posts().attach(p)
        if (alsoIn) await alsoIn.posts().attach(p)
        return p
      }
      commonsPost = await makePost(commons, true)
      spacePost = await makePost(commonsSpace, true)
      linkPost = await makePost(closedSpace, true)
      privatePost = await makePost(closed, false)
      // Public posts in hidden groups and spaces, as made before they were refused
      const hidden = { visibility: Group.Visibility.HIDDEN }
      const hiddenCommons = await factories.group({ allow_in_public: true, ...hidden }).save()
      const hiddenSpace = await factories.group({ type: 'space', parent_id: commons.id, ...hidden }).save()
      const spaceOfHidden = await factories.group({ type: 'space', parent_id: hiddenCommons.id }).save()
      hiddenPosts = [
        await makePost(hiddenCommons, true),
        await makePost(hiddenSpace, true),
        await makePost(spaceOfHidden, true),
        await makePost(commons, true, hiddenSpace)
      ]
      await FullTextSearch.dropView()
      await FullTextSearch.createView()
    })

    it('lists only public posts in the Commons (or its spaces) in the public stream and map', async () => {
      for (const session of [req.session, {}]) {
        const ids = await publicStreamIds(session)
        expect(ids).to.include(String(commonsPost.id))
        expect(ids).to.include(String(spacePost.id))
        expect(ids).not.to.include(String(linkPost.id))
        expect(ids).not.to.include(String(privatePost.id))
      }
    })

    it('never lists a public post in a hidden group or space, even one that is also in the Commons', async () => {
      for (const session of [req.session, {}]) {
        const ids = await publicStreamIds(session)
        for (const post of hiddenPosts) expect(ids).not.to.include(String(post.id))
      }
    })

    it('lets anyone with the link open a public post outside the Commons', async () => {
      const data = await run(`{ post(id: "${linkPost.id}") { id } }`, {})
      expect(data.post).to.deep.equal({ id: String(linkPost.id) })
      const hidden = await run(`{ post(id: "${privatePost.id}") { id } }`, {})
      expect(hidden.post).to.equal(null)
    })

    it('finds a public post outside the Commons in search only for members of its groups', async () => {
      expect(await searchIds()).to.have.members([String(commonsPost.id), String(spacePost.id)])

      await closedSpace.addMembers([user.id])
      try {
        expect(await searchIds()).to.include(String(linkPost.id))
      } finally {
        await closedSpace.removeMembers([user.id])
      }
    })
  })

  describe('reactOn', () => {
    // The #1839 report: a public post cross-posted to several groups, by someone else,
    // where the reactor is a member of only one of them
    let crossPost

    before(async () => {
      const author = await factories.user().save()
      const groups = await Promise.all([1, 2, 3].map(() => factories.group().save()))
      crossPost = await factories.post({ type: Post.Type.DISCUSSION, user_id: author.id, is_public: true }).save()
      for (const g of groups) await g.posts().attach(crossPost)
      await groups[0].addMembers([user.id])
    })

    const reactOn = async emojiFull => {
      const { executionResult } = await handler.inject({
        document: `mutation ($entityId: ID, $data: ReactionInput) {
          reactOn(entityId: $entityId, data: $data) { id }
        }`,
        variables: { entityId: String(crossPost.id), data: { emojiFull, entityType: 'post' } },
        serverContext: { req, res }
      })
      return executionResult
    }

    it('saves a reaction with any emoji the picker offers, including country flags', async () => {
      for (const emojiFull of ['🎉', '🇧🇷', '🙂‍↔️']) {
        const result = await reactOn(emojiFull)
        expect(result.errors, emojiFull).to.not.be.ok
        expect(result.data.reactOn).to.deep.equal({ id: String(crossPost.id) })
      }
      await crossPost.refresh()
      expect(crossPost.get('reactions_summary')).to.deep.equal({ '🎉': 1, '🇧🇷': 1, '🙂‍↔️': 1 })
    })
  })

  describe('search', () => {
    let searchTitle

    beforeEach(async () => {
      // FTS is prefix match over every post the user can see. A faker word in the
      // shared post title (e.g. "parse") also hits other posts, and a stop word
      // matches nothing. A unique token avoids both.
      searchTitle = `zzsearch${randomUUID().replace(/-/g, '')}0`
      const searchable = await factories.post({ type: Post.Type.DISCUSSION, name: searchTitle }).save({ user_id: user.id })
      await group.posts().attach(searchable)
      await FullTextSearch.dropView()
      await FullTextSearch.createView()
    })

    it('works', async () => {
      const { executionResult } = await handler.inject({
        document: `{
          search(term: "${searchTitle}", type: "post") {
            items {
              content {
                __typename
                ... on Post {
                  title
                }
              }
            }
          }
        }`,
        serverContext: { req, res }
      })

      return expect(executionResult).to.deep.nested.include({
        data: {
          search: {
            items: [
              {
                content: {
                  __typename: 'Post',
                  title: searchTitle
                }
              }
            ]
          }
        }
      })
    })
  })

  describe('removeSkill', () => {
    let skill1, skill2

    before(() => {
      const suffix = randomUUID()
      skill1 = factories.skill({ name: `graphql-remove-skill-a-${suffix}` })
      skill2 = factories.skill({ name: `graphql-remove-skill-b-${suffix}` })
      return Promise.join(skill1.save(), skill2.save())
    })

    beforeEach(() => {
      return Promise.join(
        user.skills().detach(skill1),
        user.skills().detach(skill2)
      ).then(() => Promise.join(
        user.skills().attach(skill1),
        user.skills().attach(skill2)
      ))
    })

    it('removes a skill with an id', async () => {
      const { executionResult } = await handler.inject({
        document: `mutation {
          removeSkill(id: ${skill1.id}) {
            success
          }
        }`,
        serverContext: { req, res }
      })

      await user.load('skills')

      expect(executionResult).to.deep.nested.include({
        data: {
          removeSkill: {
            success: true
          }
        }
      })
      expect(user.relations.skills.length).to.equal(1)
      expect(user.relations.skills.first().id).to.equal(skill2.id)
    })

    it('removes a skill with a name', async () => {
      const { executionResult } = await handler.inject({
        document: `mutation {
          removeSkill(name: "${skill2.get('name')}") {
            success
          }
        }`,
        serverContext: { req, res }
      })

      await user.load('skills')

      expect(executionResult).to.deep.nested.include({
        data: {
          removeSkill: {
            success: true
          }
        }
      })
      expect(user.relations.skills.length).to.equal(1)
      expect(user.relations.skills.first().id).to.equal(skill1.id)
    })
  })

  describe('updateMe settings', () => {
    let settingsUser

    beforeEach(async () => {
      settingsUser = await factories.user({
        settings: { tours_seen: ['global-chrome'], dm_notifications: 'both' }
      }).save()
      req.session.userId = settingsUser.id
      req.user = settingsUser
    })

    it('persists hideRsvpCalendarPrompt without clobbering other settings', async () => {
      const { executionResult } = await handler.inject({
        document: `mutation {
          updateMe(changes: { settings: { hideRsvpCalendarPrompt: true } }) {
            id
          }
        }`,
        serverContext: { req, res }
      })
      expect(executionResult.errors).to.be.undefined

      const fresh = await User.find(settingsUser.id)
      expect(fresh.get('settings')).to.deep.include({
        hide_rsvp_calendar_prompt: true,
        tours_seen: ['global-chrome'],
        dm_notifications: 'both'
      })

      const { executionResult: readBack } = await handler.inject({
        document: `{
          me {
            settings { hideRsvpCalendarPrompt toursSeen dmNotifications }
          }
        }`,
        serverContext: { req, res }
      })
      expect(readBack.errors).to.be.undefined
      expect(readBack.data.me.settings).to.deep.equal({
        hideRsvpCalendarPrompt: true,
        toursSeen: ['global-chrome'],
        dmNotifications: 'both'
      })
    })
  })

  describe('sendEmailVerification', function () {
    it('returns `success: true` if new user', async () => {
      const { executionResult } = await handler.inject({
        document: `
          mutation {
            sendEmailVerification(email: "person@blah.com") {
              success
            }
          }
        `,
        serverContext: { req, res }
      })

      return expect(executionResult).to.deep.nested.include({
        data: {
          sendEmailVerification: {
            success: true
          }
        }
      })
    })

    it('returns `success: true` if existing user with an unverified email', async () => {
      const testUser = await factories.user().save()
      const { executionResult } = await handler.inject({
        document: `
          mutation {
            sendEmailVerification(email: "${testUser.get('email')}") {
              success
            }
          }
        `,
        serverContext: { req, res }
      })

      return expect(executionResult).to.deep.nested.include({
        data: {
          sendEmailVerification: {
            success: true
          }
        }
      })
    })

    it('returns `success: true` if existing user with an already verified email', async () => {
      const testUser = await factories.user({
        email_validated: true
      }).save()

      const { executionResult } = await handler.inject({
        document: `
          mutation {
            sendEmailVerification(email: "${testUser.get('email')}") {
              success
            }
          }
        `,
        serverContext: { req, res }
      })

      return expect(executionResult).to.deep.nested.include({
        data: {
          sendEmailVerification: {
            success: true
          }
        }
      })
    })
  })

  describe('verifyEmail', function () {
    let code, token

    beforeEach(async () => {
      const userVerificationCode = await UserVerificationCode.create(user.get('email'))
      code = userVerificationCode.code
      token = userVerificationCode.token
    })

    it('works', async () => {
      await markUndeliverable(user.get('email'), 'bounce')
      const oldSession = req.session
      oldSession.regenerate = spy(cb => {
        req.session = {}
        cb()
      })

      const { executionResult } = await handler.inject({
        document: `
          mutation {
            verifyEmail(code: "${code}", email: "${user.get('email')}") {
              me {
                id
                emailUndeliverable
                emailValidated
              }
              error
            }
          }
        `,
        serverContext: { req, res }
      })

      expect(executionResult).to.deep.nested.include({
        data: {
          verifyEmail: {
            me: {
              id: user.id,
              emailUndeliverable: false,
              emailValidated: true
            },
            error: null
          }
        }
      })
      // expect(user.get('email_validated')).to.be.true
      expect(oldSession.regenerate).to.have.been.called()
      expect(req.session).to.not.equal(oldSession)
      expect(req.session.userId).to.equal(user.id)
    })

    it('returns invalid-code error when code is not valid', async () => {
      const { executionResult } = await handler.inject({
        document: `
          mutation {
            verifyEmail(code: "booop", email: "${user.get('email')}") {
              me {
                id
                emailValidated
              }
              error
            }
          }
        `,
        serverContext: { req, res }
      })

      return expect(executionResult).to.deep.nested.include({
        data: {
          verifyEmail: {
            me: null,
            error: 'invalid-code'
          }
        }
      })
    })

    it('returns invalid-link error when token is bad ', async () => {
      const testToken = jwt.sign({
        iss: 'https://hylo.com/moo', // Bad iss here makes bad token
        aud: 'https://hylo.com',
        sub: code,
        exp: Math.floor(Date.now() / 1000) + (60 * 60 * 4), // 4 hour expiration
        code
      }, Buffer.from(process.env.OIDC_KEYS.split(',')[0], 'base64'), { algorithm: 'RS256' })

      const { executionResult } = await handler.inject({
        document: `
          mutation {
            verifyEmail(token: "${testToken}", email: "${user.get('email')}") {
              me {
                id
                emailValidated
              }
              error
            }
          }
        `,
        serverContext: { req, res }
      })

      return expect(executionResult).to.deep.nested.include({
        data: {
          verifyEmail: {
            me: null,
            error: 'invalid-link'
          }
        }
      })
    })

    it('validates email and creates user session on valid token', async () => {
      const { executionResult } = await handler.inject({
        document: `
          mutation {
            verifyEmail(token: "${token}", email: "${user.get('email')}") {
              me {
                id
                emailValidated
              }
            }
          }
        `,
        serverContext: { req, res }
      })

      return expect(executionResult).to.deep.nested.include({
        data: {
          verifyEmail: {
            me: {
              id: user.id,
              emailValidated: true
            }
          }
        }
      })
    })
  })

  describe('makeMutations', () => {
    it('imports mutation functions correctly', () => {
      // this test does not check the correctness of the functions used in
      // mutations; it only checks that they are actually functions (i.e. it fails
      // if there are any broken imports)

      const mutations = makeMutations({ req, res }, 11, false, () => {})
      const root = {}
      const args = {}

      return Promise.each(Object.keys(mutations), key => {
        const fn = mutations[key]
        return Promise.resolve()
          .then(() => fn(root, args))
          .catch(err => {
            if (some(pattern => err.message.match(pattern), [
              /is not a function/,
              /is not defined/
            ])) {
              expect.fail(null, null, `Mutation "${key}" is not imported correctly: ${err.message}`)
            }

          // FIXME: the console.log below shows a number of places where we need
          // more validation and/or are exposing SQL errors to the end-user
          // console.log(`${key}: ${err.message}`)
          })
      })
    })
  })
})

describe('makeAuthenticatedQueries', () => {
  let queries, user

  before(async () => {
    user = await factories.user().save()
    const fetchOne = spy(() => Promise.resolve({}))
    const fetchMany = spy(() => Promise.resolve([]))
    queries = makeAuthenticatedQueries(user.id, fetchOne, fetchMany)
  })

  describe('groupExists', () => {
    it('throws an error if slug is invalid', () => {
      expect(() => {
        queries.groupExists(null, { slug: 'a b' })
      }).to.throw()
    })

    it('returns true if the slug is in use', () => {
      const group = factories.group()
      return group.save()
        .then(() => queries.groupExists(null, { slug: group.get('slug') }))
        .then(result => expect(result.exists).to.be.true)
    })

    it('returns false if the slug is not in use', () => {
      return queries.groupExists(null, { slug: 'sofadogtotherescue' })
        .then(result => expect(result.exists).to.be.false)
    })

    it('accepts a space slug longer than 40 characters', () => {
      const slug = 'a-forty-character-parent-group-handle-xx-a-forty-character-local-space-handle-xx'
      return queries.groupExists(null, { slug })
        .then(result => expect(result.exists).to.be.false)
    })
  })

  describe('notifications', () => {
    beforeEach(() => spyify(User, 'resetNewNotificationCount'))
    afterEach(() => unspyify(User, 'query'))

    it('resets new notification count if requested', () => {
      return queries.notifications(null, { resetCount: true })
        .then(() => {
          expect(User.resetNewNotificationCount).to.have.been.called.with(user.id)
        })
    })

    it('does not reset new notification count if not requested', () => {
      return queries.notifications(null, {})
        .then(() => {
          expect(User.resetNewNotificationCount).not.to.have.been.called()
        })
    })
  })

  describe('group', () => {
    let group

    beforeEach(async () => {
      group = await factories.group().save()
      await group.addMembers([user])
    })

    afterEach(() => unspyify(GroupMembership, 'updateLastViewedAt'))

    it('updates last viewed time', async () => {
      mockify(GroupMembership, 'updateLastViewedAt', (user, group) => {
        return true
      })
      await queries.group(null, {
        id: group.id,
        updateLastViewed: true
      })
      expect(GroupMembership.updateLastViewedAt).to.have.been.called()
    })

    it('still returns the group when updateLastViewedAt throws', async () => {
      mockify(GroupMembership, 'updateLastViewedAt', () => {
        throw new Error('badge sync failed')
      })
      const result = await queries.group(null, {
        id: group.id,
        updateLastViewed: true
      })
      expect(result).to.exist
    })
  })
})

describe('admin-only relation filters', () => {
  let handler, admin, member, parent, action

  const run = async (userId, document) => {
    const req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    req.session = { userId, destroy: () => {} }
    const { executionResult } = await handler.inject({ document, serverContext: { req, res: factories.mock.response() } })
    expect(executionResult.errors).to.be.undefined
    return executionResult.data
  }

  before(async () => {
    handler = createRequestHandler()
    admin = await factories.user().save()
    member = await factories.user().save()
    parent = await factories.group().save()
    await admin.joinGroup(parent, { assignAdministrator: true })
    await member.joinGroup(parent)

    action = await factories.post({ type: Post.Type.ACTION, user_id: admin.id }).save()
    await action.groups().attach(parent)
    await factories.postUser({ post_id: action.id, user_id: admin.id, completed_at: new Date(), completion_response: JSON.stringify(['admin']) }).save()
    await factories.postUser({ post_id: action.id, user_id: member.id, completed_at: new Date(), completion_response: JSON.stringify(['member']) }).save()
  })

  const responsesQuery = () => `{ post(id: ${action.id}) { completionResponses { items { user { id } } } } }`

  it('only shows a non-admin their own completion response', async () => {
    const data = await run(member.id, responsesQuery())
    expect(data.post.completionResponses.items.map(i => i.user.id)).to.deep.equal([String(member.id)])
  })

  it('shows admins every completion response', async () => {
    const data = await run(admin.id, responsesQuery())
    expect(data.post.completionResponses.items.map(i => i.user.id)).to.have.members([String(admin.id), String(member.id)])
  })
})

describe('steward-only group data', () => {
  let handler, admin, member, requester, group

  const run = async (userId, document) => {
    const req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    req.session = { userId, destroy: () => {} }
    const { executionResult } = await handler.inject({ document, serverContext: { req, res: factories.mock.response() } })
    return executionResult
  }

  before(async () => {
    handler = createRequestHandler()
    admin = await factories.user().save()
    member = await factories.user().save()
    requester = await factories.user().save()
    group = await factories.group().save()
    await admin.joinGroup(group, { assignAdministrator: true })
    await member.joinGroup(group)

    await new JoinRequest({ group_id: group.id, user_id: requester.id, status: JoinRequest.STATUS.Pending, created_at: new Date() }).save()
    await Invitation.create({ userId: admin.id, groupId: group.id, email: 'invitee@example.com' })
    await ContentAccess.grantAccess({ userId: member.id, grantedByGroupId: group.id, groupId: group.id, grantedById: admin.id })
  })

  describe('joinRequests', () => {
    const query = () => `{ joinRequests(groupId: ${group.id}) { items { user { id } } } }`

    it('is refused for a member without the Add Members responsibility', async () => {
      const result = await run(member.id, query())
      expect(result.errors[0].message).to.equal('You do not have permission to do that')
    })

    it('is refused without a groupId', async () => {
      const result = await run(admin.id, '{ joinRequests { items { id } } }')
      expect(result.errors[0].message).to.equal('You do not have permission to do that')
    })

    it('returns the requests to a group admin', async () => {
      const result = await run(admin.id, query())
      expect(result.errors).to.be.undefined
      expect(result.data.joinRequests.items.map(i => i.user.id)).to.deep.equal([String(requester.id)])
    })
  })

  describe('Group.pendingInvitations', () => {
    const query = () => `{ group(id: ${group.id}) { pendingInvitations { total items { email } } } }`

    it('is empty for a member without the Add Members responsibility', async () => {
      const result = await run(member.id, query())
      expect(result.errors).to.be.undefined
      expect(result.data.group.pendingInvitations).to.deep.equal({ total: 0, items: [] })
    })

    it('lists invitations for a group admin', async () => {
      const result = await run(admin.id, query())
      expect(result.data.group.pendingInvitations.items.map(i => i.email)).to.deep.equal(['invitee@example.com'])
    })
  })

  describe('contentAccess', () => {
    const rootQuery = groupIds => `{ contentAccess(groupIds: [${groupIds}]) { items { user { id } } } }`

    it('is refused on the root query for a non-admin', async () => {
      const result = await run(member.id, rootQuery(group.id))
      expect(result.errors[0].message).to.equal('You do not have permission to do that')
    })

    it('is refused on the root query without groupIds', async () => {
      const result = await run(admin.id, '{ contentAccess { items { id } } }')
      expect(result.errors[0].message).to.equal('You do not have permission to do that')
    })

    it('returns records on the root query to a group admin', async () => {
      const result = await run(admin.id, rootQuery(group.id))
      expect(result.errors).to.be.undefined
      expect(result.data.contentAccess.items.map(i => i.user.id)).to.deep.equal([String(member.id)])
    })

    it('rejects a sort order that is not asc or desc', async () => {
      const result = await run(admin.id, `{ contentAccess(groupIds: [${group.id}], sortBy: "user_name", order: "asc, (select 1)") { items { id } } }`)
      expect(result.errors[0].message).to.equal('Cannot use sort order "asc, (select 1)"')
    })
  })
})

describe('Group.groupRoles', () => {
  let handler, admin, member, group

  const run = async (userId, document) => {
    const req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    req.session = { userId, destroy: () => {} }
    const { executionResult } = await handler.inject({ document, serverContext: { req, res: factories.mock.response() } })
    expect(executionResult.errors).to.be.undefined
    return executionResult.data
  }

  before(async () => {
    handler = createRequestHandler()
    admin = await factories.user().save()
    member = await factories.user().save()
    group = await factories.group().save()
    await admin.joinGroup(group, { assignAdministrator: true })
    await member.joinGroup(group)
    await GroupRole.forge({ group_id: group.id, name: 'Greeter', emoji: '👋', type: GroupRole.TYPE_CUSTOM, active: true }).save()
  })

  it('lists system and custom roles but never the implicit All Members role', async () => {
    expect(await GroupRole.findAllMembersRole(group.id)).to.exist

    for (const viewer of [admin, member]) {
      const data = await run(viewer.id, `{ group(id: "${group.id}") { groupRoles { total items { name type } } } }`)
      const roles = data.group.groupRoles
      expect(roles.items.map(role => role.name)).to.have.members(['Administrator', 'Moderator', 'Host', 'Greeter'])
      expect(roles.items.map(role => role.type)).to.not.include(GroupRole.TYPE_ALL_MEMBERS)
      expect(roles.total).to.equal(4)
    }
  })
})

describe('group invite policy fields', () => {
  let handler, admin, host, member, group, space

  const run = async (userId, document) => {
    const req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    req.session = { userId, destroy: () => {} }
    const { executionResult } = await handler.inject({ document, serverContext: { req, res: factories.mock.response() } })
    expect(executionResult.errors).to.be.undefined
    return executionResult.data
  }

  const policyQuery = groupId => `{
    group(id: "${groupId}") {
      myInviteAllowance
      invitePath
      invitePolicy
    }
  }`

  before(async () => {
    handler = createRequestHandler()
    admin = await factories.user().save()
    host = await factories.user().save()
    member = await factories.user().save()
    group = await factories.group().save()
    space = await factories.group({ type: 'space', parent_id: group.id }).save()
    await admin.joinGroup(group, { assignAdministrator: true })
    await host.joinGroup(group)
    await member.joinGroup(group)
    await member.joinGroup(space)
    const hostRole = await GroupRole.findSystemRole(group.id, 'Host')
    await MemberGroupRole.forge({ user_id: host.id, group_id: group.id, group_role_id: hostRole.id, active: true }).save()
  })

  afterEach(() => GroupRole.setInvitePolicy(group.id, 'stewards'))

  it('lets stewards invite and hides the allowance from members on the stewards policy', async () => {
    expect((await run(admin.id, policyQuery(group.id))).group.myInviteAllowance).to.be.a('number')
    expect((await run(host.id, policyQuery(group.id))).group.myInviteAllowance).to.be.a('number')
    expect((await run(member.id, policyQuery(group.id))).group.myInviteAllowance).to.be.null
  })

  it('lets every member invite when the policy is everyone', async () => {
    await GroupRole.setInvitePolicy(group.id, 'everyone')

    const data = await run(member.id, policyQuery(group.id))
    expect(data.group.myInviteAllowance).to.be.a('number')
    expect(data.group.invitePolicy).to.be.null
  })

  it('shows the policy only to Administrators', async () => {
    await GroupRole.setInvitePolicy(group.id, 'everyone')

    const data = await run(admin.id, policyQuery(group.id))
    expect(data.group.invitePolicy).to.equal('everyone')

    for (const viewer of [host, member]) {
      const hidden = await run(viewer.id, policyQuery(group.id))
      expect(hidden.group.invitePolicy).to.be.null
    }
  })

  it('has no policy of its own in a space', async () => {
    await GroupRole.setInvitePolicy(group.id, 'everyone')

    const adminView = await run(admin.id, policyQuery(space.id))
    expect(adminView.group.invitePolicy).to.be.null
    expect(adminView.group.myInviteAllowance).to.be.a('number')

    expect((await run(member.id, policyQuery(space.id))).group.myInviteAllowance).to.be.a('number')
  })

  it('sets the policy through updateGroupSettings and createGroup', async () => {
    const updated = await run(admin.id, `mutation {
      updateGroupSettings(id: "${group.id}", changes: { invitePolicy: "everyone" }) {
        invitePolicy
      }
    }`)
    expect(updated.updateGroupSettings.invitePolicy).to.equal('everyone')

    const slug = `graphql-policy-${Date.now()}`
    const created = await run(admin.id, `mutation {
      createGroup(data: { name: "GraphQL Policy", slug: "${slug}", invitePolicy: "stewards" }) {
        id
        invitePolicy
      }
    }`)
    expect(created.createGroup.invitePolicy).to.equal('stewards')
  })
})

describe('pending invitations through GraphQL', () => {
  let handler, admin, member, other, group

  const run = async (userId, document) => {
    const req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    req.session = { userId, destroy: () => {} }
    const { executionResult } = await handler.inject({ document, serverContext: { req, res: factories.mock.response() } })
    expect(executionResult.errors).to.be.undefined
    return executionResult.data
  }

  const pendingQuery = (first = 20, onlyMine = false) => `{
    group(id: "${group.id}") {
      myInviteAllowance
      pendingInvitations(first: ${first}, onlyMine: ${onlyMine}) {
        total
        items { email name userId creator { id name } }
      }
    }
  }`

  const invite = (userId, emails) => run(userId, `mutation {
    createInvitation(groupId: "${group.id}", data: { emails: ${JSON.stringify(emails)} }) {
      invitations { id email error }
    }
  }`)

  before(async () => {
    handler = createRequestHandler()
    mockify(Queue, 'classMethod', () => Promise.resolve())
    admin = await factories.user().save()
    member = await factories.user().save()
    other = await factories.user().save()
    group = await factories.group().save()
    await admin.joinGroup(group, { assignAdministrator: true })
    await member.joinGroup(group)
    await other.joinGroup(group)
    await GroupRole.setInvitePolicy(group.id, 'everyone')
  })

  after(() => unspyify(Queue, 'classMethod'))

  it('sends invitations, counts down the allowance and can list only the current user', async () => {
    expect((await run(member.id, pendingQuery())).group.myInviteAllowance).to.equal(100)

    const created = await invite(member.id, ['first@graphql-member.com', other.get('email'), 'nope'])
    expect(created.createInvitation.invitations.map(invitation => invitation.email.toLowerCase())).to.deep.equal([
      'first@graphql-member.com', other.get('email').toLowerCase(), 'nope'
    ])
    expect(created.createInvitation.invitations[0].id).to.exist
    expect(created.createInvitation.invitations[2].error).to.equal('not a valid email address')
    await invite(member.id, ['second@graphql-member.com'])
    await invite(other.id, ['from-other@graphql-member.com'])

    const mine = (await run(member.id, pendingQuery(20, true))).group
    expect(mine.myInviteAllowance).to.equal(97)
    expect(mine.pendingInvitations.total).to.equal(3)
    expect(mine.pendingInvitations.items.map(item => item.email)).to.have.members([
      'second@graphql-member.com',
      other.get('email').toLowerCase(),
      'first@graphql-member.com'
    ])
    expect((await run(member.id, pendingQuery(1, true))).group.pendingInvitations.items).to.have.lengthOf(1)
  })

  it('shows every pending invitation to someone with Add Members', async () => {
    await run(admin.id, `mutation {
      createInvitation(groupId: "${group.id}", data: { emails: ["steward@graphql-member.com"] }) { invitations { id } }
    }`)

    const adminView = (await run(admin.id, pendingQuery())).group
    expect(adminView.myInviteAllowance).to.equal(99)
    const byEmail = Object.fromEntries(adminView.pendingInvitations.items.map(item => [item.email, item]))
    expect(Object.keys(byEmail)).to.have.members([
      'first@graphql-member.com',
      other.get('email').toLowerCase(),
      'second@graphql-member.com',
      'from-other@graphql-member.com',
      'steward@graphql-member.com'
    ])
    expect(byEmail['first@graphql-member.com'].creator).to.deep.equal({ id: String(member.id), name: member.get('name') })
    expect(byEmail['steward@graphql-member.com'].creator.id).to.equal(String(admin.id))
    expect((await run(admin.id, pendingQuery(2))).group.pendingInvitations.items).to.have.lengthOf(2)
  })

  it('gives members no list and no allowance under the stewards policy', async () => {
    await GroupRole.setInvitePolicy(group.id, 'stewards')
    expect((await run(member.id, pendingQuery())).group).to.deep.equal({
      myInviteAllowance: null,
      pendingInvitations: { total: 0, items: [] }
    })
  })
})

describe('invitation checks through GraphQL', () => {
  let handler, admin, invitee, group

  const run = async (userId, document) => {
    const req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    req.session = userId ? { userId, destroy: () => {} } : {}
    const { executionResult } = await handler.inject({ document, serverContext: { req, res: factories.mock.response() } })
    return executionResult
  }

  before(async () => {
    handler = createRequestHandler()
    admin = await factories.user().save()
    invitee = await factories.user().save()
    group = await factories.group({ accessibility: Group.Accessibility.RESTRICTED }).save()
    await admin.joinGroup(group, { assignAdministrator: true })
  })

  it('checks an email invitation as granting access and joins with it', async () => {
    const invitation = await Invitation.create({ userId: admin.id, groupId: group.id, email: invitee.get('email') })
    const token = invitation.get('token')

    const checked = await run(null, `{ checkInvitation(invitationToken: "${token}") { valid groupSlug grantAccess groupRoles { id } } }`)
    expect(checked.errors).to.be.undefined
    expect(checked.data.checkInvitation).to.deep.equal({
      valid: true,
      groupSlug: group.get('slug'),
      grantAccess: true,
      groupRoles: []
    })

    const used = await run(invitee.id, `mutation { useInvitation(invitationToken: "${token}") { error membership { id } } }`)
    expect(used.errors).to.be.undefined
    expect(used.data.useInvitation.error).to.be.null
    expect(used.data.useInvitation.membership.id).to.exist
  })

  it('checks a view-only link as not granting access', async () => {
    const link = await GroupInviteLink.createForGroup(group.id, {
      userId: admin.id,
      grantAccess: false,
      accessCode: 'ViewGraphL'
    })
    const checked = await run(null, `{ checkInvitation(accessCode: "${link.get('access_code')}") { valid grantAccess } }`)
    expect(checked.errors).to.be.undefined
    expect(checked.data.checkInvitation).to.deep.equal({ valid: true, grantAccess: false })
  })

  describe('what a signed-out visitor is told', () => {
    let hidden, inviter

    const inviteTo = target => Invitation.create({ userId: inviter.id, groupId: target.id, email: 'invited@graphql-check.com' })
    const invitedBy = async args => {
      const { errors, data } = await run(null, `{ checkInvitation(${args}) { valid invitedBy { id name avatarUrl } } }`)
      expect(errors).to.be.undefined
      return data.checkInvitation
    }
    const seesHidden = async args => {
      const { errors, data } = await run(null, `{ group(slug: "${hidden.get('slug')}"${args}) { id name } }`)
      expect(errors).to.be.undefined
      return !!data.group
    }

    before(async () => {
      inviter = await factories.user({ name: 'Ines Inviter', avatar_url: 'https://example.com/ines.png' }).save()
      hidden = await factories.group({ visibility: Group.Visibility.HIDDEN, accessibility: Group.Accessibility.CLOSED }).save()
      await inviter.joinGroup(hidden, { assignAdministrator: true })
    })

    it('names the inviter for a valid email invitation, and nothing more about them', async () => {
      const invitation = await inviteTo(hidden)
      expect(await invitedBy(`invitationToken: "${invitation.get('token')}"`)).to.deep.equal({
        valid: true,
        invitedBy: { id: String(inviter.id), name: 'Ines Inviter', avatarUrl: 'https://example.com/ines.png' }
      })
      const asked = await run(null, `{ checkInvitation(invitationToken: "${invitation.get('token')}") { invitedBy { id email } } }`)
      expect(asked.errors).to.have.lengthOf(1)
    })

    it('names nobody for an invite link, even with an email invitation next to it', async () => {
      const token = (await inviteTo(hidden)).get('token')
      const code = hidden.get('access_code')
      expect(await invitedBy(`accessCode: "${code}"`)).to.deep.equal({ valid: true, invitedBy: null })
      expect(await invitedBy(`accessCode: "${code}", invitationToken: "${token}"`)).to.deep.equal({ valid: true, invitedBy: null })
    })

    it('names nobody for a used, expired or made-up invitation', async () => {
      const used = await inviteTo(hidden)
      await used.save({ used_by_id: invitee.id, used_at: new Date() }, { patch: true })
      const expired = await inviteTo(hidden)
      await expired.expire(inviter.id)
      for (const token of [used.get('token'), expired.get('token'), 'made-up']) {
        expect(await invitedBy(`invitationToken: "${token}"`)).to.deep.equal({ valid: false, invitedBy: null })
      }
    })

    it('shows a hidden group only with a valid token or code of its own', async () => {
      const valid = await inviteTo(hidden)
      const used = await inviteTo(hidden)
      await used.save({ used_by_id: invitee.id, used_at: new Date() }, { patch: true })
      const expired = await inviteTo(hidden)
      await expired.expire(inviter.id)
      const elsewhere = await inviteTo(group)

      expect(await seesHidden(`, invitationToken: "${valid.get('token')}"`)).to.be.true
      expect(await seesHidden(`, accessCode: "${hidden.get('access_code')}"`)).to.be.true

      expect(await seesHidden('')).to.be.false
      for (const token of [used.get('token'), expired.get('token'), elsewhere.get('token'), 'made-up']) {
        expect(await seesHidden(`, invitationToken: "${token}"`)).to.be.false
      }
      for (const code of [group.get('access_code'), 'made-up']) {
        expect(await seesHidden(`, accessCode: "${code}"`)).to.be.false
      }
    })
  })

  it('keeps the profile nudge answer in the user settings', async () => {
    const set = await run(invitee.id, 'mutation { updateMe(changes: { settings: { profileNudge: "pending" } }) { id settings { profileNudge } } }')
    expect(set.errors).to.be.undefined
    expect(set.data.updateMe.settings.profileNudge).to.equal('pending')
    expect((await User.find(invitee.id)).getSetting('profile_nudge')).to.equal('pending')
  })
})

describe('updateGroupTheme through GraphQL', () => {
  let handler, admin, member, group

  const run = async (userId, document, variables) => {
    const req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    req.session = { userId, destroy: () => {} }
    const { executionResult } = await handler.inject({ document, variables, serverContext: { req, res: factories.mock.response() } })
    return executionResult
  }

  const mutation = `mutation ($groupId: ID, $theme: JSON) {
    updateGroupTheme(groupId: $groupId, theme: $theme) {
      id
      settings { theme allowGroupInvites }
    }
  }`

  before(async () => {
    handler = createRequestHandler()
    admin = await factories.user().save()
    member = await factories.user().save()
    group = await factories.group({ settings: { allow_group_invites: true } }).save()
    await admin.joinGroup(group, { assignAdministrator: true })
    await member.joinGroup(group)
    // Themes are a Hylo Pro feature
    await HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active' }).save()
  })

  it('saves a theme with hyphenated token names intact, then clears it', async () => {
    const theme = { light: { 'card-foreground': '160 28% 11%' }, radius: 'sm' }
    const saved = await run(admin.id, mutation, { groupId: group.id, theme })
    expect(saved.errors).to.be.undefined
    expect(saved.data.updateGroupTheme.settings).to.deep.equal({ theme, allowGroupInvites: true })

    const read = await run(member.id, `{ group(id: "${group.id}") { settings { theme } } }`)
    expect(read.errors).to.be.undefined
    expect(read.data.group.settings.theme).to.deep.equal(theme)

    const cleared = await run(admin.id, mutation, { groupId: group.id, theme: null })
    expect(cleared.errors).to.be.undefined
    expect(cleared.data.updateGroupTheme.settings).to.deep.equal({ theme: null, allowGroupInvites: true })
  })

  it('returns an error for a non-admin or an invalid theme', async () => {
    const denied = await run(member.id, mutation, { groupId: group.id, theme: { light: { card: '1 2% 3%' } } })
    expect(denied.errors[0].message).to.match(/You don't have the right responsibilities/)

    const invalid = await run(admin.id, mutation, { groupId: group.id, theme: { light: { card: 'red' } } })
    expect(invalid.errors[0].message).to.equal('Invalid theme: Invalid value for light.card: expected an HSL triple like "120 15% 92%"')
  })
})
