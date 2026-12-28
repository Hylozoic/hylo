/* global bookshelf, ContentAccess, FundingRound, Group, SavedSearch, Track */
import setup from '../../test/setup'
import factories from '../../test/setup/factories'
import { createRequestHandler } from './index'
import { createSavedSearch, deleteSavedSearch } from './mutations/savedSearch'
import meHasAnyGetters from './meHasAny'
import { myTransactions } from './queries/transactions'

const FIELDS = ['hasTracks', 'hasFundingRounds', 'hasTransactions', 'hasSavedSearches']
const NOTHING = { hasTracks: false, hasFundingRounds: false, hasTransactions: false, hasSavedSearches: false }

describe('Me.hasTracks, hasFundingRounds, hasTransactions, hasSavedSearches', () => {
  let user, otherUser, group, trackSpace, roundSpace

  const queryMe = async currentUser => {
    const req = factories.mock.request()
    Object.assign(req, {
      url: '/noo/graphql',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      session: { userId: currentUser?.id, destroy: () => {} },
      user: currentUser
    })
    const { executionResult } = await createRequestHandler().inject({
      document: `{ me { ${FIELDS.join(' ')} } }`,
      serverContext: { req, res: factories.mock.response() }
    })
    expect(executionResult.errors).to.equal(undefined)
    return executionResult.data.me
  }

  const addAccess = (userId, attrs) => ContentAccess.forge({
    user_id: userId,
    granted_by_group_id: group.id,
    group_id: group.id,
    access_type: 'stripe_purchase',
    status: 'active',
    created_at: new Date(),
    ...attrs
  }).save()

  const addSearch = (userId, attrs) => SavedSearch.forge({
    user_id: userId,
    name: 'Search',
    context: 'all',
    is_active: true,
    created_at: new Date(),
    ...attrs
  }).save()

  beforeEach(async () => {
    await setup.clearDb()
    user = await factories.user().save()
    otherUser = await factories.user().save()
    group = await factories.group().save()
    await user.joinGroup(group)

    const track = await Track.forge({ created_at: new Date() }).save()
    trackSpace = await factories.group({ type: 'space', parent_id: group.id, track_id: track.id }).save()
    const round = await FundingRound.forge({ group_id: group.id, voting_method: 'token_allocation_constant', created_at: new Date() }).save()
    roundSpace = await factories.group({ type: 'space', parent_id: group.id, funding_round_id: round.id }).save()
  })

  afterEach(async () => {
    await SavedSearch.query().del()
    await ContentAccess.query().del()
    await setup.clearDb()
  })

  it('are all false for someone who only belongs to a group', async () => {
    expect(await queryMe(user)).to.deep.equal(NOTHING)
  })

  it("don't count another person's rows", async () => {
    await otherUser.joinGroup(trackSpace)
    await otherUser.joinGroup(roundSpace)
    await addAccess(otherUser.id)
    await addSearch(otherUser.id)

    expect(await queryMe(user)).to.deep.equal(NOTHING)
    expect(await queryMe(otherUser)).to.deep.equal({ hasTracks: true, hasFundingRounds: true, hasTransactions: true, hasSavedSearches: true })
  })

  it('count a track and a funding round separately', async () => {
    await user.joinGroup(trackSpace)
    expect(await queryMe(user)).to.deep.equal({ ...NOTHING, hasTracks: true })

    await trackSpace.removeMembers([user.id])
    await user.joinGroup(roundSpace)
    expect(await queryMe(user)).to.deep.equal({ ...NOTHING, hasFundingRounds: true })
  })

  it("don't count spaces the person left", async () => {
    await user.joinGroup(trackSpace)
    await user.joinGroup(roundSpace)
    await trackSpace.removeMembers([user.id])
    await roundSpace.removeMembers([user.id])
    expect(await queryMe(user)).to.deep.equal(NOTHING)
  })

  it("don't count inactive spaces", async () => {
    await user.joinGroup(trackSpace)
    await user.joinGroup(roundSpace)
    await Group.query().whereIn('id', [trackSpace.id, roundSpace.id]).update({ active: false })
    expect(await queryMe(user)).to.deep.equal(NOTHING)
  })

  it('count saved searches until they are deleted', async () => {
    await factories.post().save()
    const search = await createSavedSearch(user.id, {
      boundingBox: [{ lng: -122.5, lat: 37.7 }, { lng: -122.3, lat: 37.9 }],
      context: 'all',
      name: 'My search',
      postTypes: ['discussion'],
      searchText: 'test',
      topicIds: []
    })
    expect(await queryMe(user)).to.deep.equal({ ...NOTHING, hasSavedSearches: true })

    await deleteSavedSearch(user.id, search.id)
    expect(await queryMe(user)).to.deep.equal(NOTHING)
  })

  // Each row: does My Transactions list it?
  ;[
    [{}, true],
    [{ status: 'expired' }, true],
    [{ status: 'revoked' }, true],
    [{ status: 'refunded' }, true],
    [{ stripe_subscription_id: 'sub_test' }, true],
    [{ access_type: 'admin_grant' }, false]
  ].forEach(([attrs, listed]) => {
    it(`hasTransactions is ${listed}, like the My Transactions list, for ${JSON.stringify(attrs)}`, async () => {
      await addAccess(user.id, attrs)
      const { total, items } = await myTransactions(user.id, {})
      expect(total).to.equal(listed ? 1 : 0)
      expect(items.length).to.equal(total)
      expect((await queryMe(user)).hasTransactions).to.equal(listed)
    })
  })

  it('read one row at most', async () => {
    await user.joinGroup(trackSpace)
    await addSearch(user.id)
    await addSearch(user.id)

    const getters = meHasAnyGetters(user.id)
    const queries = []
    const record = query => queries.push(query)
    bookshelf.knex.on('query', record)
    try {
      for (const field of FIELDS) await getters[field](user)
    } finally {
      bookshelf.knex.removeListener('query', record)
    }
    expect(queries.length).to.equal(FIELDS.length)
    queries.forEach(({ sql, bindings }) => {
      expect(sql).to.match(/ limit (\?|\$\d+)$/)
      expect(bindings[bindings.length - 1]).to.equal(1)
    })
  })

  it('are null on anyone but the current user', async () => {
    await addSearch(otherUser.id)
    FIELDS.forEach(field => {
      expect(meHasAnyGetters(user.id)[field](otherUser)).to.equal(null)
      expect(meHasAnyGetters(null)[field](otherUser)).to.equal(null)
    })
  })

  it('leave me null for signed-out visitors', async () => {
    expect(await queryMe(null)).to.equal(null)
  })
})
