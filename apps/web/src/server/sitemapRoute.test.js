/* eslint-env jest */
import fs from 'fs'
import nodeHttp from 'http'
import path from 'path'
import express from 'express'
import { http, HttpResponse, passthrough } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { handleStaticPages, staticPages } from './proxy'
import { keepOtherHostsOutOfSearch } from './searchIndexing'
import { handleSitemaps, sitemapCache } from './sitemapRoute'

const APP_HTML = '<html><body>app</body></html>'
const STORAGE = 'https://storage.test/evo-uploads/sitemaps'
const LANDING = 'https://landing.test'
const PUBLIC_DIR = path.join(__dirname, '../../public')
const ENV_KEYS = ['SITEMAP_SOURCE_URL', 'PROXY_HOST', 'DISABLE_PROXY']

const originalEnv = {}
let server
let files
let fetched

// The same order as src/server/index.js
beforeAll(done => {
  ENV_KEYS.forEach(key => { originalEnv[key] = process.env[key] })
  const app = express()
  app.use(keepOtherHostsOutOfSearch)
  handleSitemaps(app)
  handleStaticPages(app)
  app.use(express.static(PUBLIC_DIR))
  app.use((req, res) => res.status(200).send(APP_HTML))
  server = app.listen(0, '127.0.0.1', done)
})

afterAll(done => {
  ENV_KEYS.forEach(key => {
    if (originalEnv[key] === undefined) delete process.env[key]
    else process.env[key] = originalEnv[key]
  })
  server.close(done)
})

beforeEach(() => {
  process.env.SITEMAP_SOURCE_URL = `${STORAGE}/`
  process.env.PROXY_HOST = LANDING
  delete process.env.DISABLE_PROXY
  sitemapCache.reset()
  jest.spyOn(console, 'error').mockImplementation(() => {})
  files = {}
  fetched = []

  const answer = ({ request }) => {
    fetched.push(request.url)
    const file = files[request.url]
    // S3 answers 403 for a file that isn't there
    if (!file) return new HttpResponse('<Error/>', { status: 403, headers: { 'Content-Type': 'application/xml' } })
    return new HttpResponse(file.body, { status: file.status || 200, headers: { 'Content-Type': file.type || 'application/xml' } })
  }
  mockGraphqlServer.use(
    http.get(/^http:\/\/127\.0\.0\.1:\d+\//, () => passthrough()),
    http.get('https://storage.test/*', answer),
    http.get('https://landing.test/*', answer)
  )
})

afterEach(() => jest.restoreAllMocks())

const get = (urlPath, host = 'www.hylo.com') => new Promise((resolve, reject) => {
  nodeHttp.get({ host: '127.0.0.1', port: server.address().port, path: urlPath, headers: { Host: host } }, res => {
    let body = ''
    res.on('data', chunk => { body += chunk })
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
  }).on('error', reject)
})

const expectXml = (res, body) => {
  expect(res.status).toBe(200)
  expect(res.headers['content-type']).toMatch(/^application\/xml/)
  expect(res.headers['cache-control']).toBe('public, max-age=3600')
  expect(res.body).toBe(body)
}

const expectNotFound = res => {
  expect(res.status).toBe(404)
  expect(res.body).not.toContain(APP_HTML)
}

describe('the app sitemap', () => {
  const INDEX = '<sitemapindex><sitemap><loc>https://www.hylo.com/sitemaps/sitemap-12.xml</loc></sitemap></sitemapindex>'

  it('is served from storage as XML, and fetched once an hour', async () => {
    files[`${STORAGE}/sitemap.xml`] = { body: '<urlset/>' }
    expectXml(await get('/sitemap.xml'), '<urlset/>')
    expectXml(await get('/sitemap.xml?again'), '<urlset/>')
    expect(fetched).toEqual([`${STORAGE}/sitemap.xml`])
  })

  it('serves a part that the index names', async () => {
    files[`${STORAGE}/sitemap.xml`] = { body: INDEX }
    files[`${STORAGE}/sitemap-12.xml`] = { body: '<urlset>12</urlset>' }
    expectXml(await get('/sitemaps/sitemap-12.xml'), '<urlset>12</urlset>')
  })

  it('does not serve a stored part that the index does not name', async () => {
    files[`${STORAGE}/sitemap.xml`] = { body: INDEX }
    files[`${STORAGE}/sitemap-2.xml`] = { body: '<urlset>old</urlset>' }
    expectNotFound(await get('/sitemaps/sitemap-2.xml'))
    expect(fetched).toEqual([`${STORAGE}/sitemap.xml`])
  })

  it('fetches nothing for any other file name', async () => {
    for (const urlPath of ['/sitemaps/sitemap.xml', '/sitemaps/secret.xml', '/sitemaps/..%2Fsitemap-1.xml', '/sitemaps/a/sitemap-1.xml', '/sitemaps/']) {
      expectNotFound(await get(urlPath))
    }
    expect(fetched).toEqual([])
  })

  it('is a 404 when the file is missing', async () => {
    expectNotFound(await get('/sitemap.xml'))
    expect(fetched).toHaveLength(1)
  })

  it('is a 404 when SITEMAP_SOURCE_URL is not set', async () => {
    delete process.env.SITEMAP_SOURCE_URL
    expectNotFound(await get('/sitemap.xml'))
    expectNotFound(await get('/sitemaps/sitemap-1.xml'))
    expect(fetched).toEqual([])
  })

  it('is an error when storage fails, and recovers with it', async () => {
    files[`${STORAGE}/sitemap.xml`] = { status: 503, body: '<Error/>' }
    const res = await get('/sitemap.xml')
    expect(res.status).toBe(502)
    expect(res.headers['cache-control']).toBeUndefined()
    files[`${STORAGE}/sitemap.xml`] = { body: '<urlset/>' }
    expectXml(await get('/sitemap.xml'), '<urlset/>')
  })
})

describe('the marketing sitemap', () => {
  it('is forwarded from the landing site as XML', async () => {
    files[`${LANDING}/sitemap-index.xml`] = { body: '<sitemapindex/>', type: 'text/xml' }
    files[`${LANDING}/sitemap-0.xml`] = { body: '<urlset/>' }
    expectXml(await get('/sitemap-index.xml'), '<sitemapindex/>')
    expectXml(await get('/sitemap-0.xml'), '<urlset/>')
  })

  it('shows a new deploy of the landing site without a restart', async () => {
    files[`${LANDING}/sitemap-0.xml`] = { body: '<urlset>old</urlset>' }
    await get('/sitemap-0.xml')
    files[`${LANDING}/sitemap-0.xml`] = { body: '<urlset>new</urlset>' }
    expectXml(await get('/sitemap-0.xml'), '<urlset>new</urlset>')
  })

  it('is never an HTML page', async () => {
    files[`${LANDING}/sitemap-index.xml`] = { status: 404, body: '<html/>', type: 'text/html' }
    expectNotFound(await get('/sitemap-index.xml'))
    files[`${LANDING}/sitemap-index.xml`] = { body: '<html/>', type: 'text/html' }
    expectNotFound(await get('/sitemap-index.xml'))
    files[`${LANDING}/sitemap-index.xml`] = { status: 500, body: '<html/>', type: 'text/html' }
    expect((await get('/sitemap-index.xml')).status).toBe(502)
  })

  it('is a 404 when there is no landing site', async () => {
    delete process.env.PROXY_HOST
    expectNotFound(await get('/sitemap-index.xml'))
  })
})

describe('hosts other than the live site', () => {
  it.each(['staging.hylo.com', 'hylo-web.herokuapp.com', 'www.hylo.com.example.org', 'localhost:3000'])('asks search engines not to index %s', async host => {
    expect((await get('/groups/garden/about', host)).headers['x-robots-tag']).toBe('noindex, nofollow')
    expect((await get('/robots.txt', host)).headers['x-robots-tag']).toBe('noindex, nofollow')
  })

  it.each(['www.hylo.com', 'WWW.HYLO.COM:443', 'hylo.com'])('leaves %s indexable', async host => {
    expect((await get('/groups/garden/about', host)).headers['x-robots-tag']).toBeUndefined()
  })
})

describe('robots.txt', () => {
  const lines = fs.readFileSync(path.join(PUBLIC_DIR, 'robots.txt'), 'utf8').trim().split('\n')
  const rules = lines.flatMap(line => {
    const match = line.match(/^(Allow|Disallow): (\S+)$/)
    if (!match) return []
    const [, type, pattern] = match
    const source = pattern.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
    return [{ allow: type === 'Allow', length: pattern.length, regex: new RegExp(`^${source}`) }]
  })
  // The longest matching rule wins (RFC 9309)
  const isAllowed = urlPath => rules
    .filter(rule => rule.regex.test(urlPath))
    .sort((a, b) => b.length - a.length || b.allow - a.allow)[0].allow

  it('is served as text, not the app HTML', async () => {
    const res = await get('/robots.txt')
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/^text\/plain/)
    expect(res.body).toContain('User-agent: *')
  })

  it('ends with both sitemaps', () => {
    expect(lines.slice(-2)).toEqual([
      'Sitemap: https://www.hylo.com/sitemap.xml',
      'Sitemap: https://www.hylo.com/sitemap-index.xml'
    ])
  })

  it.each([
    ...staticPages.map(page => page || '/'),
    '/blog/a-post', '/_astro/index.css', '/v5/logo.svg',
    '/sitemap.xml', '/sitemaps/sitemap-1.xml', '/sitemap-index.xml', '/assets/index.js',
    '/groups/garden/about', '/groups/chat/about', '/groups/settings/about', '/groups/garden/requests-and-offers',
    '/post/123', '/public/stream', '/public/groups', '/noo/graphql'
  ])('allows %s', urlPath => {
    expect(isAllowed(urlPath)).toBe(true)
  })

  it.each([
    '/noo/upload', '/all', '/all/stream', '/my', '/my/posts', '/messages/1', '/search', '/notifications', '/settings',
    '/welcome', '/management/metrics', '/moderation', '/developer', '/themes', '/login', '/signup/finish',
    '/reset-password', '/oauth/login', '/h/use-invitation', '/invite/code', '/view/code', '/payment/success',
    '/create-group', '/members/1', '/public/members', '/public/settings', '/groups/garden/join/code',
    '/groups/garden/settings/details', '/groups/garden/members/1', '/groups/garden/chat/home',
    '/groups/garden/moderation', '/groups/garden/requests', '/groups/garden/welcome', '/groups/garden/payment/success',
    '/groups/garden/spaces/shed/settings'
  ])('blocks %s', urlPath => {
    expect(isAllowed(urlPath)).toBe(false)
  })
})
