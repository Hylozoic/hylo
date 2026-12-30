/* eslint-env jest */
import appMiddleware from './appMiddleware'
import { groupMetaCache } from './groupMetaTags'

const INDEX_HTML = '<html><head><title>Hylo</title></head><body><div id="root"></div></body></html>'

const request = (originalUrl, host = 'hylo.com') => ({
  originalUrl,
  query: {},
  protocol: 'https',
  get: name => ({ host })[name]
})

const graphqlResponse = data => ({ ok: true, json: async () => ({ data }) })

async function render (originalUrl, host) {
  const res = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), send: jest.fn() }
  await appMiddleware(request(originalUrl, host), res)
  expect(res.status).toHaveBeenCalledWith(200)
  return res.send.mock.calls[0][0]
}

const count = (html, text) => html.split(text).length - 1

describe('appMiddleware', () => {
  const originalFetch = global.fetch
  const originalGetIndexFile = appMiddleware.getIndexFile

  beforeEach(() => {
    groupMetaCache.reset()
    appMiddleware.getIndexFile = () => INDEX_HTML
    global.fetch = jest.fn()
  })

  afterEach(() => {
    global.fetch = originalFetch
    appMiddleware.getIndexFile = originalGetIndexFile
  })

  it('keeps the post tags on a public post page and adds no group or default tags', async () => {
    global.fetch.mockResolvedValue(graphqlResponse({
      post: { id: '42', title: 'Garden day', details: '<p>Hello</p>', attachments: [] }
    }))

    const html = await render('/groups/garden-club/post/42')

    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(html).toContain('<meta property="og:title" content="Garden day" />')
    expect(count(html, 'property="og:title"')).toBe(1)
    expect(count(html, '<title>')).toBe(1)
  })

  it('gives a public group page its group tags and no default tags', async () => {
    global.fetch.mockResolvedValue(graphqlResponse({
      group: { name: 'Garden Club', description: 'We grow food.', visibility: 2 }
    }))

    const html = await render('/groups/garden-club')

    expect(html).toContain('<meta property="og:title" content="Garden Club" />')
    expect(count(html, 'property="og:title"')).toBe(1)
    expect(count(html, '<title>')).toBe(1)
  })

  it('gives any other page the Hylo tags', async () => {
    const html = await render('/login')

    expect(global.fetch).not.toHaveBeenCalled()
    expect(html).toContain('<meta property="og:title" content="Hylo" />')
    expect(html).toContain('<meta property="og:image" content="https://hylo.com/hylo-merkaba.png" />')
  })

  describe('iOS Smart App Banner', () => {
    const bannerContent = html => {
      expect(count(html, 'apple-itunes-app')).toBe(1)
      return html.match(/<meta name="apple-itunes-app" content="([^"]*)" \/>/)[1]
    }

    it('opens the current page in the app', async () => {
      expect(bannerContent(await render('/all/all', 'www.hylo.com')))
        .toBe('app-id=1002185140, app-argument=https://www.hylo.com/all/all')
      expect(bannerContent(await render('/all/all', 'staging.hylo.com')))
        .toBe('app-id=1002185140, app-argument=https://staging.hylo.com/all/all')
    })

    it('is added once next to group tags', async () => {
      global.fetch.mockResolvedValue(graphqlResponse({ group: { name: 'Garden Club', visibility: 2 } }))
      const html = await render('/groups/garden-club')
      expect(html).toContain('<meta property="og:title" content="Garden Club" />')
      expect(bannerContent(html)).toContain('app-argument=https://www.hylo.com/groups/garden-club')
    })

    it('is not added to a page that already has one', async () => {
      appMiddleware.getIndexFile = () => INDEX_HTML.replace('</head>', '<meta name="apple-itunes-app" content="x" /></head>')
      expect(bannerContent(await render('/login'))).toBe('x')
    })

    it('ignores a Host header or request URL that names another site', async () => {
      expect(bannerContent(await render('/all/all', 'example.com"><script>'))).toBe('app-id=1002185140, app-argument=https://www.hylo.com/all/all')
      expect(bannerContent(await render('//example.com/x', 'example.com'))).toBe('app-id=1002185140, app-argument=https://www.hylo.com//example.com/x')
      expect(bannerContent(await render('http://example.com/x'))).toBe('app-id=1002185140, app-argument=https://www.hylo.com/')
    })

    it('escapes the URL', async () => {
      const html = await render('/all/a,b"><script>$\'&$`?q=x,"<y>&s=name', 'www.hylo.com')
      expect(bannerContent(html)).toBe('app-id=1002185140, app-argument=https://www.hylo.com/all/a%2Cb%22%3E%3Cscript%3E$\'&amp;$%60?q=x%2C%22%3Cy%3E&amp;s=name')
      expect(html).not.toContain('<script>')
    })

    it('leaves secrets in the query out', async () => {
      global.fetch.mockResolvedValue(graphqlResponse({}))
      expect(bannerContent(await render('/login?returnToUrl=%2Fgroups%2Fa%2Fjoin%2Fsecret&email=a%40b.org')))
        .toBe('app-id=1002185140, app-argument=https://www.hylo.com/login')
      for (const path of ['/h/use-invitation?token=secret', '/groups/garden/about?accessCode=secret']) {
        expect(bannerContent(await render(path))).toBe('app-id=1002185140')
      }
    })
  })
})
