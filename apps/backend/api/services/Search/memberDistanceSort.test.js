/* eslint-disable no-unused-expressions */
import setup from '../../../test/setup'
import factories from '../../../test/setup/factories'
import { createRequestHandler } from '../../graphql/index'
import forUsers from './forUsers'

describe('sorting members by distance', () => {
  const handler = createRequestHandler()
  let group, otherGroup, suva, reykjavik, users

  const saveLocation = (fullText, lng, lat) =>
    factories.location({ full_text: fullText, center: { lng, lat } }).save()

  const saveUser = attrs => factories.user(attrs).save()

  // The viewer is whoever the session belongs to
  async function membersAs (viewer, args = '', groupId = group.id) {
    const req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    req.session = { userId: viewer.id, destroy: () => {} }
    req.user = viewer
    const { executionResult } = await handler.inject({
      document: `{ group(id: "${groupId}") { members(sortBy: "location" ${args}) { total items { id name } } } }`,
      serverContext: { req, res: factories.mock.response() }
    })
    expect(executionResult.errors).to.be.undefined
    return executionResult.data.group.members
  }

  const namesAs = async (...args) => (await membersAs(...args)).items.map(m => m.name)

  before(async () => {
    await setup.clearDb()
    group = await factories.group().save()
    otherGroup = await factories.group().save()

    suva = await saveLocation('Suva, Fiji', 178.44, -18.14)
    // Just across the antimeridian: the nearest to Suva, but the furthest by plain longitude
    const apia = await saveLocation('Apia, Samoa', -171.76, -13.83)
    const sydney = await saveLocation('Sydney, Australia', 151.21, -33.87)
    reykjavik = await saveLocation('Reykjavik, Iceland', -21.94, 64.15)
    const noCenter = await factories.location({ full_text: 'Somewhere without coordinates' }).save()

    // Names and location text are in a different order from the distances
    users = {
      fijian: await saveUser({ name: 'Mere', location: 'Suva, Fiji', location_id: suva.id }),
      samoan: await saveUser({ name: 'Zed', location: 'Zzz', location_id: apia.id }),
      sydneyB: await saveUser({ name: 'bruce', location: 'Sydney', location_id: sydney.id }),
      sydneyA: await saveUser({ name: 'Alba', location: 'Sydney', location_id: sydney.id }),
      icelander: await saveUser({ name: 'Aron', location: 'Aaa', location_id: reykjavik.id }),
      textOnly: await saveUser({ name: 'Cleo', location: 'Suva, Fiji' }),
      noLocation: await saveUser({ name: 'Bo' }),
      noCenter: await saveUser({ name: 'Dee', location: 'Somewhere', location_id: noCenter.id })
    }
    await group.addMembers(Object.values(users).map(u => u.id))
  })

  after(() => setup.clearDb())

  it('puts the nearest members first and members without a geocoded location last, by name', async () => {
    expect(await namesAs(users.fijian)).to.deep.equal(
      ['Mere', 'Zed', 'Alba', 'bruce', 'Aron', 'Bo', 'Cleo', 'Dee'])
  })

  it('measures from the logged-in user', async () => {
    expect(await namesAs(users.icelander)).to.deep.equal(
      ['Aron', 'Zed', 'Mere', 'Alba', 'bruce', 'Bo', 'Cleo', 'Dee'])
  })

  it('keeps members without a location last when the furthest come first', async () => {
    expect(await namesAs(users.fijian, 'order: "desc"')).to.deep.equal(
      ['Aron', 'Alba', 'bruce', 'Zed', 'Mere', 'Bo', 'Cleo', 'Dee'])
  })

  it('falls back to the default name order for a viewer without a location', async () => {
    const byName = ['Alba', 'Aron', 'Bo', 'bruce', 'Cleo', 'Dee', 'Mere', 'Zed']
    for (const viewer of [users.noLocation, users.textOnly, users.noCenter]) {
      expect(await namesAs(viewer)).to.deep.equal(byName)
      expect(await namesAs(viewer, 'order: "desc"')).to.deep.equal(byName)
    }
  })

  it('returns each member once across pages, even with the same name and place', async () => {
    const twins = await Promise.all(Array.from({ length: 6 }, () =>
      saveUser({ name: 'Twin', location: 'Reykjavik', location_id: reykjavik.id })))
    const nowhere = await Promise.all(Array.from({ length: 6 }, () => saveUser({ name: 'Twin' })))
    const pageGroup = await factories.group().save()
    await pageGroup.addMembers([users.fijian, ...nowhere, ...twins].map(u => u.id))

    const byId = list => list.map(u => String(u.id)).sort((a, b) => a - b)
    const paged = []
    for (let offset = 0; offset < 13; offset += 2) {
      const page = await membersAs(users.fijian, `first: 2, offset: ${offset}`, pageGroup.id)
      expect(page.total).to.equal(13)
      paged.push(...page.items.map(m => m.id))
    }
    expect(paged).to.deep.equal([String(users.fijian.id), ...byId(twins), ...byId(nowhere)])
  })

  it('works together with a bounding box and with search across several groups', async () => {
    const box = 'boundingBox: [{ lng: 150, lat: -40 }, { lng: 180, lat: 0 }]'
    expect(await namesAs(users.fijian, box)).to.deep.equal(['Mere', 'Alba', 'bruce'])

    await otherGroup.addMembers([users.icelander.id, users.samoan.id])
    const found = await forUsers({
      groups: [group.id, otherGroup.id], sort: 'location', currentUserId: users.fijian.id
    }).fetchAll()
    expect(found.map(u => u.get('name'))).to.deep.equal(
      ['Mere', 'Zed', 'Alba', 'bruce', 'Aron', 'Bo', 'Cleo', 'Dee'])
  })
})
