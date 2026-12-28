/* eslint-disable no-unused-expressions */
/* global Sitemap */
import setup from '../../setup'
import factories from '../../setup/factories'
import { dependencyOf, mockify, unspyify } from '../../setup/helpers'

const ENV = { PROTOCOL: 'https', DOMAIN: 'hylo.example', UPLOADER_PATH_PREFIX: 'test-uploads' }
const SITEMAP_PATH = require.resolve('../../../api/services/Sitemap')

describe('Sitemap', () => {
  const originalEnv = {}
  let author, listed, storage, writes

  const createGroup = (slug, attrs = {}) =>
    factories.group({ slug, active: true, allow_in_public: true, status: 'published', visibility: 2, ...attrs }).save()

  const createPost = async (groups, attrs = {}) => {
    const post = await factories.post({ user_id: author.id, type: 'discussion', is_public: true, ...attrs }).save()
    for (const group of groups) {
      await bookshelf.knex('groups_posts').insert({ group_id: group.id, post_id: post.id })
    }
    return post
  }

  const file = name => writes.find(w => w.key === `test-uploads/sitemaps/${name}`)?.xml
  const paths = xml => [...xml.matchAll(/<loc>https:\/\/hylo\.example(.*?)<\/loc>/g)].map(m => m[1])

  const listedPaths = async () => {
    await Sitemap.generate()
    return paths(file('sitemap.xml'))
  }

  before(() => {
    Object.keys(ENV).forEach(key => {
      originalEnv[key] = process.env[key]
      process.env[key] = ENV[key]
    })
    storage = dependencyOf(SITEMAP_PATH, require.resolve('../../../lib/uploader/storage'))
  })

  after(async () => {
    Object.keys(ENV).forEach(key => {
      if (originalEnv[key] === undefined) delete process.env[key]
      else process.env[key] = originalEnv[key]
    })
    await setup.clearDb()
  })

  beforeEach(async () => {
    await setup.clearDb()
    writes = []
    mockify(storage, 'writeStringToS3', async (xml, key, options) => { writes.push({ xml, key, options }) })
    author = await factories.user({ active: true }).save()
    listed = await createGroup('garden')
  })

  afterEach(() => unspyify(storage, 'writeStringToS3'))

  it('lists public groups in the Commons and their public posts, as XML', async () => {
    await listed.save({ updated_at: new Date('2026-10-02T03:04:05Z') }, { patch: true })
    const post = await createPost([listed], { created_at: new Date('2026-10-01T00:00:00Z'), updated_at: null })

    expect(await Sitemap.generate()).to.equal(2)
    expect(writes.map(w => [w.key, w.options])).to.deep.equal([
      ['test-uploads/sitemaps/sitemap.xml', { ContentType: 'application/xml' }]
    ])
    expect(file('sitemap.xml')).to.equal([
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      '<url><loc>https://hylo.example/groups/garden/about</loc><lastmod>2026-10-02T03:04:05.000Z</lastmod></url>',
      `<url><loc>https://hylo.example/post/${post.id}</loc><lastmod>2026-10-01T00:00:00.000Z</lastmod></url>`,
      '</urlset>',
      ''
    ].join('\n'))
  })

  const unlistedGroups = {
    hidden: { visibility: 0 },
    protected: { visibility: 1 },
    'outside the Commons': { allow_in_public: false },
    deleted: { active: false },
    draft: { status: 'draft' },
    archived: { status: 'archived' },
    'a space': { type: 'space' }
  }

  Object.entries(unlistedGroups).forEach(([description, attrs]) => {
    it(`leaves out a group that is ${description}, and its public posts`, async () => {
      await createPost([await createGroup('other', attrs)])
      expect(await listedPaths()).to.deep.equal(['/groups/garden/about'])
    })
  })

  it('leaves out public posts that are only in a space of a listed group', async () => {
    await createPost([await createGroup('shed', { type: 'space', parent_id: listed.id })])
    expect(await listedPaths()).to.deep.equal(['/groups/garden/about'])
  })

  it('leaves out posts that are not public, deleted or by an inactive person', async () => {
    const inactive = await factories.user({ active: false }).save()
    await createPost([listed], { is_public: false })
    await createPost([listed], { active: false })
    await createPost([listed], { user_id: inactive.id })
    expect(await listedPaths()).to.deep.equal(['/groups/garden/about'])
  })

  it('leaves out a post that is also in a hidden group or a space of one', async () => {
    const hidden = await createGroup('secret', { visibility: 0 })
    const space = await createGroup('secret-space', { type: 'space', parent_id: hidden.id })
    await createPost([listed, hidden])
    await createPost([listed, space])
    expect(await listedPaths()).to.deep.equal(['/groups/garden/about'])
  })

  it('lists a post once when only some of its groups are listed', async () => {
    const post = await createPost([listed, await createGroup('orchard'), await createGroup('field', { visibility: 1 })])
    expect(await listedPaths()).to.deep.equal(['/groups/garden/about', '/groups/orchard/about', `/post/${post.id}`])
  })

  it('lists only the post types that stand alone', async () => {
    const listedTypes = ['discussion', 'request', 'offer', 'project', 'proposal', 'event', 'resource']
    const ids = []
    for (const type of listedTypes) ids.push((await createPost([listed], { type })).id)
    for (const type of Object.values(Post.Type).filter(t => !listedTypes.includes(t))) await createPost([listed], { type })
    expect(await listedPaths()).to.deep.equal(['/groups/garden/about', ...ids.map(id => `/post/${id}`)])
  })

  it('escapes addresses', async () => {
    await listed.save({ slug: "a&b'<c" }, { patch: true })
    await Sitemap.generate()
    expect(file('sitemap.xml')).to.contain('<loc>https://hylo.example/groups/a%26b&apos;%3Cc/about</loc>')
    expect(Sitemap.entryXml('url', 'https://hylo.example/?a=1&b="2"')).to.equal(
      '<url><loc>https://hylo.example/?a=1&amp;b=&quot;2&quot;</loc></url>')
  })

  it('splits above the limit and writes the index last', async () => {
    const posts = []
    for (let i = 0; i < 4; i++) posts.push(await createPost([listed]))

    expect(await Sitemap.generate({ maxUrlsPerFile: 2, batchSize: 3 })).to.equal(5)
    expect(writes.map(w => w.key.split('/').pop())).to.deep.equal(['sitemap-1.xml', 'sitemap-2.xml', 'sitemap-3.xml', 'sitemap.xml'])
    expect(paths(file('sitemap-1.xml'))).to.deep.equal(['/groups/garden/about', `/post/${posts[0].id}`])
    expect(paths(file('sitemap-2.xml'))).to.deep.equal([`/post/${posts[1].id}`, `/post/${posts[2].id}`])
    expect(paths(file('sitemap-3.xml'))).to.deep.equal([`/post/${posts[3].id}`])
    expect(file('sitemap.xml')).to.contain('<sitemapindex ')
    expect(paths(file('sitemap.xml'))).to.deep.equal(['/sitemaps/sitemap-1.xml', '/sitemaps/sitemap-2.xml', '/sitemaps/sitemap-3.xml'])
  })

  it('writes a single file at exactly the limit', async () => {
    await createPost([listed])
    await Sitemap.generate({ maxUrlsPerFile: 2, batchSize: 1 })
    expect(writes).to.have.length(1)
    expect(file('sitemap.xml')).to.contain('<urlset ')
  })

  it('does not write the index when a part fails', async () => {
    await createPost([listed])
    mockify(storage, 'writeStringToS3', async (xml, key) => {
      writes.push({ xml, key })
      if (key.endsWith('sitemap-2.xml')) throw new Error('storage is down')
    })
    let error
    await Sitemap.generate({ maxUrlsPerFile: 1 }).catch(err => { error = err })
    expect(error?.message).to.equal('storage is down')
    expect(file('sitemap.xml')).to.be.undefined
  })

  describe('.runDaily', () => {
    it('reports a failure to Sentry instead of rejecting', async () => {
      const sentry = dependencyOf(SITEMAP_PATH, require.resolve('../../../lib/sentry'))
      const reported = []
      mockify(sentry, 'error', err => { reported.push(err.message) })
      mockify(storage, 'writeStringToS3', () => { throw new Error('storage is down') })
      try {
        expect(await Sitemap.runDaily()).to.equal(0)
        expect(reported).to.deep.equal(['storage is down'])
      } finally {
        unspyify(sentry, 'error')
      }
    })
  })
})
