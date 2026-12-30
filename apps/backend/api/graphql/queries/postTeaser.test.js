import { randomUUID } from 'node:crypto'
import '../../../test/setup'
import factories from '../../../test/setup/factories'
import { createRequestHandler } from '../index'
const { expect } = require('chai')

/* global Group, Post */

const NOT_FOUND = { exists: false, group: null }
const PRIVATE = { exists: true, group: null }
const AVATAR = 'https://example.com/garden.png'

describe('postTeaser', () => {
  let handler, author, publicGroup, protectedGroup, hiddenGroup

  const createGroup = attrs => factories.group({
    active: true,
    visibility: Group.Visibility.PUBLIC,
    slug: `teaser-${randomUUID()}`,
    avatar_url: AVATAR,
    ...attrs
  }).save()

  const createSpace = (parent, attrs) => createGroup({ type: 'space', parent_id: parent.id, ...attrs })

  const createPost = async (groups, attrs) => {
    const post = await factories.post({ type: Post.Type.DISCUSSION, user_id: author.id, is_public: false, ...attrs }).save()
    for (const group of groups) await post.groups().attach(group.id)
    return post
  }

  const named = group => ({
    exists: true,
    group: { name: group.get('name'), slug: group.get('slug'), avatarUrl: AVATAR }
  })

  const run = async (document, userId) => {
    const req = factories.mock.request()
    req.url = '/noo/graphql'
    req.method = 'POST'
    req.headers = { 'Content-Type': 'application/json' }
    req.session = { userId, destroy: () => {} }
    const { executionResult } = await handler.inject({ document, serverContext: { req, res: factories.mock.response() } })
    return executionResult
  }

  const teaserFor = async id => {
    const { data, errors } = await run(`{ postTeaser(id: "${id}") { exists group { name slug avatarUrl } } }`)
    expect(errors).to.equal(undefined)
    return JSON.parse(JSON.stringify(data.postTeaser))
  }

  before(async () => {
    handler = createRequestHandler()
    author = await factories.user().save()
    publicGroup = await createGroup()
    protectedGroup = await createGroup({ visibility: Group.Visibility.PROTECTED })
    hiddenGroup = await createGroup({ visibility: Group.Visibility.HIDDEN })
  })

  describe('a post that must look like it does not exist', () => {
    it('is missing, or the id is not a post id', async () => {
      for (const id of ['999999999', '99999999999999999999999', 'abc', '1View', '']) {
        expect(await teaserFor(id), id).to.deep.equal(NOT_FOUND)
      }
      const { data } = await run('{ postTeaser { exists group { name } } }')
      expect(JSON.parse(JSON.stringify(data.postTeaser))).to.deep.equal(NOT_FOUND)
    })

    it('is inactive', async () => {
      const post = await createPost([publicGroup], { active: false })
      expect(await teaserFor(post.id)).to.deep.equal(NOT_FOUND)
    })

    it('is a direct message thread, even if it is somehow in a group', async () => {
      const thread = await createPost([], { type: Post.Type.THREAD })
      const threadInGroup = await createPost([publicGroup], { type: Post.Type.THREAD })
      expect(await teaserFor(thread.id)).to.deep.equal(NOT_FOUND)
      expect(await teaserFor(threadInGroup.id)).to.deep.equal(NOT_FOUND)
    })

    it('is in no group', async () => {
      const post = await createPost([])
      expect(await teaserFor(post.id)).to.deep.equal(NOT_FOUND)
    })

    it('is only in an inactive group', async () => {
      const post = await createPost([await createGroup({ active: false })])
      expect(await teaserFor(post.id)).to.deep.equal(NOT_FOUND)
    })
  })

  describe('a post in groups that must not be named', () => {
    it('is in a Protected or Hidden group, or both', async () => {
      for (const groups of [[protectedGroup], [hiddenGroup], [protectedGroup, hiddenGroup]]) {
        const post = await createPost(groups)
        expect(await teaserFor(post.id)).to.deep.equal(PRIVATE)
      }
    })

    it('is in a Public space whose parent group is not Public', async () => {
      for (const parent of [protectedGroup, hiddenGroup]) {
        const post = await createPost([await createSpace(parent)])
        expect(await teaserFor(post.id)).to.deep.equal(PRIVATE)
      }
    })

    it('is in a Public space whose parent group is inactive or missing', async () => {
      const inactiveParent = await createGroup({ active: false })
      const noParent = await createGroup({ type: 'space' })
      for (const space of [await createSpace(inactiveParent), noParent]) {
        const post = await createPost([space])
        expect(await teaserFor(post.id)).to.deep.equal(PRIVATE)
      }
    })

    it('is in a Protected or Hidden space of a Public group', async () => {
      for (const visibility of [Group.Visibility.PROTECTED, Group.Visibility.HIDDEN]) {
        const post = await createPost([await createSpace(publicGroup, { visibility })])
        expect(await teaserFor(post.id)).to.deep.equal(PRIVATE)
      }
    })

    it('is in a Hidden group and an inactive Public one', async () => {
      const post = await createPost([await createGroup({ active: false }), hiddenGroup])
      expect(await teaserFor(post.id)).to.deep.equal(PRIVATE)
    })
  })

  describe('a post in a Public group', () => {
    it('names the group', async () => {
      const post = await createPost([publicGroup])
      expect(await teaserFor(post.id)).to.deep.equal(named(publicGroup))
    })

    it('names a Public space of a Public group', async () => {
      const space = await createSpace(publicGroup)
      const post = await createPost([space])
      expect(await teaserFor(post.id)).to.deep.equal(named(space))
    })

    it('names only the Public group when it is in several', async () => {
      const spaceOfHidden = await createSpace(hiddenGroup)
      const laterPublicGroup = await createGroup()
      const post = await createPost([hiddenGroup, protectedGroup, spaceOfHidden, laterPublicGroup])
      expect(await teaserFor(post.id)).to.deep.equal(named(laterPublicGroup))
    })

    it('names the lowest id when several Public groups qualify', async () => {
      const laterPublicGroup = await createGroup()
      const post = await createPost([laterPublicGroup, publicGroup])
      expect(await teaserFor(post.id)).to.deep.equal(named(publicGroup))
    })
  })

  it('offers nothing about the post itself or anything else about the group', async () => {
    const post = await createPost([publicGroup])
    for (const fields of ['id', 'title', 'details', 'type', 'creator { id }', 'group { id }', 'group { visibility }', 'group { members { total } }']) {
      const { errors } = await run(`{ postTeaser(id: "${post.id}") { ${fields} } }`)
      expect(errors?.[0]?.message, fields).to.match(/Cannot query field/)
    }
  })

  it('does not let a signed-out visitor read the post', async () => {
    const post = await createPost([publicGroup])
    const { data } = await run(`{ post(id: "${post.id}") { id } }`)
    expect(data.post).to.equal(null)
  })

  // The web app asks this for group links it doesn't redirect to the post
  it('answers the same about a Hidden, a Protected and a missing group', async () => {
    for (const slug of [hiddenGroup.get('slug'), protectedGroup.get('slug'), `missing-${randomUUID()}`]) {
      const { data, errors } = await run(`{ group(slug: "${slug}") { id visibility } }`)
      expect(errors).to.equal(undefined)
      expect(data.group).to.equal(null)
    }
  })

  it('answers nothing to someone who is signed in', async () => {
    const post = await createPost([publicGroup])
    const { data } = await run(`{ postTeaser(id: "${post.id}") { exists } }`, author.id)
    expect(data.postTeaser).to.equal(null)
  })
})
