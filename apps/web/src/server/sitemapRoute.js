import LRU from 'lru-cache'
import { transformPathname } from './proxy.js'

/*
 * www.hylo.com has two sitemaps, both named in public/robots.txt:
 *
 * - The app's, built daily by the backend (apps/backend/api/services/Sitemap.js) and stored
 *   in the folder at SITEMAP_SOURCE_URL:
 *     /sitemap.xml            -> <SITEMAP_SOURCE_URL>/sitemap.xml
 *     /sitemaps/sitemap-2.xml -> <SITEMAP_SOURCE_URL>/sitemap-2.xml
 * - The marketing site's, built with that site and forwarded from PROXY_HOST:
 *     /sitemap-index.xml, /sitemap-0.xml, ...
 *
 * Every failure answers with an error status, never the app HTML.
 */

const INDEX_FILE = 'sitemap.xml'
const APP_SITEMAP_PATHS = ['/sitemap.xml', '/sitemaps/*']
const APP_SITEMAP_PART = /^\/sitemaps\/(sitemap-\d+\.xml)$/
const MARKETING_SITEMAP_PATH = /^\/sitemap-(?:index|\d+)\.xml$/
const FETCH_TIMEOUT_MS = 10 * 1000

// A full part is several MB, so the limit is on total size. Marketing sitemaps are not
// kept: they change whenever that site is deployed.
export const sitemapCache = LRU({
  max: 20 * 1024 * 1024,
  length: xml => xml.length,
  maxAge: 60 * 60 * 1000
})

/** The XML at this address, or null when there is none. Throws when the host can't answer. */
async function fetchXml (url) {
  const response = await fetch(url, { signal: AbortSignal.timeout?.(FETCH_TIMEOUT_MS) })
  if (response.status >= 500) throw new Error(`${url} answered ${response.status}`)
  // S3 answers 403 for a missing file; a website may answer with an HTML page
  if (!response.ok || !/xml/.test(response.headers.get('content-type'))) return null
  return response.text()
}

async function loadAppSitemap (source, file) {
  const url = `${source}/${file}`
  const cached = sitemapCache.get(url)
  if (cached) return cached
  const xml = await fetchXml(url)
  if (xml) sitemapCache.set(url, xml)
  return xml
}

async function appSitemap (path) {
  const source = (process.env.SITEMAP_SOURCE_URL || '').replace(/\/$/, '')
  const part = path.match(APP_SITEMAP_PART)?.[1]
  if (!source || !(part || path === '/sitemap.xml')) return null

  const index = await loadAppSitemap(source, INDEX_FILE)
  if (!part) return index
  // Parts left over from a larger, older sitemap stay in storage but must not be served
  if (!index?.includes(`/sitemaps/${part}</loc>`)) return null
  return loadAppSitemap(source, part)
}

async function marketingSitemap (path) {
  if (process.env.DISABLE_PROXY || !process.env.PROXY_HOST) return null
  return fetchXml(transformPathname(path))
}

const serveXml = load => async (req, res) => {
  try {
    const xml = await load(req.path)
    if (!xml) return res.status(404).type('text/plain').send('Not found')
    res.set('Cache-Control', 'public, max-age=3600')
    return res.type('application/xml').send(xml)
  } catch (err) {
    console.error(`[sitemap] ${req.path}: ${err.message}`)
    return res.status(502).type('text/plain').send('Sitemap unavailable')
  }
}

export function handleSitemaps (server) {
  server.get(APP_SITEMAP_PATHS, serveXml(appSitemap))
  server.get(MARKETING_SITEMAP_PATH, serveXml(marketingSitemap))
}
