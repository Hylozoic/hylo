/* eslint-disable no-unused-expressions */
import { randomUUID } from 'node:crypto'
import { createRequestHandler } from './index'
import '../../test/setup'
import factories from '../../test/setup/factories'

// A custom Post Stream view sends its topic names and search term to the group's
// post lists (#1841). Both filters must hold: a topic filter alone never lets in
// posts without that topic, and adding a search term only narrows the list.
describe('custom view topic and search filters', () => {
  let handler, req, res, user, group, topicName, posts

  before(async () => {
    handler = createRequestHandler()
    const token = randomUUID().replace(/-/g, '').slice(0, 12)
    topicName = `webinardiscussions${token}`

    user = await factories.user().save()
    group = await factories.group().save()
    await group.addMembers([user.id])
    const tag = await factories.tag({ name: topicName }).save()

    const makePost = async (name, description, tagged) => {
      const post = await factories.post({ type: Post.Type.DISCUSSION, name, description }).save({ user_id: user.id })
      await group.posts().attach(post)
      if (tagged) await post.tags().attach(tag.id)
      return post
    }

    posts = {
      // A recording post: tagged and mentions the word
      recording: await makePost(`Webinar recording ${token}`, `#${topicName}`, true),
      // Tagged but doesn't mention "webinar"
      taggedOther: await makePost(`Discussion ${token}`, 'notes', true),
      // An announcement: mentions "webinar" but isn't tagged
      announcement: await makePost(`Webinar announcement ${token}`, 'Join us', false),
      // Neither
      unrelated: await makePost(`Unrelated ${token}`, 'other', false)
    }
  })

  beforeEach(() => {
    req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    req.session = { userId: user.id, destroy: () => {} }
    req.user = user
    res = factories.mock.response()
  })

  // The web stream uses viewPosts (child posts included) or posts (child posts excluded)
  const fetchIds = async (field, { topics, search }) => {
    const { executionResult } = await handler.inject({
      document: `query ($slug: String, $topics: [ID], $search: String, $types: [String]) {
        group(slug: $slug) {
          ${field}(topics: $topics, search: $search, types: $types, first: 50, sortBy: "created") {
            items { id }
          }
        }
      }`,
      variables: { slug: group.get('slug'), topics, search, types: [Post.Type.DISCUSSION] },
      serverContext: { req, res }
    })
    expect(executionResult.errors).to.be.undefined
    return executionResult.data.group[field].items.map(p => p.id).sort()
  }

  const idsOf = (...keys) => keys.map(key => posts[key].id).sort()

  for (const field of ['viewPosts', 'posts']) {
    describe(field, () => {
      it('returns only posts with the topic when filtering by topic name', async () => {
        expect(await fetchIds(field, { topics: [topicName] })).to.deep.equal(idsOf('recording', 'taggedOther'))
      })

      it('returns only posts that have the topic AND match the search term', async () => {
        expect(await fetchIds(field, { topics: [topicName], search: 'webinar' })).to.deep.equal(idsOf('recording'))
      })

      it('returns every matching post when the view has no topics', async () => {
        expect(await fetchIds(field, { topics: [], search: 'webinar' })).to.deep.equal(idsOf('recording', 'announcement'))
      })
    })
  }
})
