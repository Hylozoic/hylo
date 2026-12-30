/* globals bookshelf, sails */
import { writeStringToS3 } from '../../lib/uploader/storage'
import sentry from '../../lib/sentry'

/*
 * The sitemap of what groups have made public: the about pages of public groups in the
 * Commons, and the public posts in those groups. cron.js rebuilds it daily and stores it
 * next to the other uploads; the web server serves it (apps/web/src/server/sitemapRoute.js).
 *
 * Up to 50,000 addresses go in sitemap.xml itself. Above that, sitemap.xml is an index of
 * sitemap-1.xml, sitemap-2.xml, ...
 */

// The most addresses the sitemap protocol allows in one file
const MAX_URLS_PER_FILE = 50000
const BATCH_SIZE = 5000
const INDEX_FILE = 'sitemap.xml'

// Post types that make sense on their own page. New types stay out until added here.
const POST_TYPES = ['discussion', 'request', 'offer', 'project', 'proposal', 'event', 'resource']

const origin = () => `${process.env.PROTOCOL}://${process.env.DOMAIN}`

export const storageKey = name => `${process.env.UPLOADER_PATH_PREFIX}/sitemaps/${name}`

const escapeXml = value => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;')

export function entryXml (tag, loc, lastmod) {
  const lastmodXml = lastmod ? `<lastmod>${escapeXml(new Date(lastmod).toISOString())}</lastmod>` : ''
  return `<${tag}><loc>${escapeXml(loc)}</loc>${lastmodXml}</${tag}>`
}

const documentXml = (root, entries) => [
  '<?xml version="1.0" encoding="UTF-8"?>',
  `<${root} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
  ...entries,
  `</${root}>`,
  ''
].join('\n')

function listedGroups () {
  return Group.excludeSpaces(bookshelf.knex('groups').where({
    'groups.active': true,
    'groups.allow_in_public': true,
    'groups.status': Group.Status.PUBLISHED,
    'groups.visibility': Group.Visibility.PUBLIC
  }))
}

function listedPosts () {
  const inGroups = groupIds => function () {
    this.select('groups_posts.post_id')
      .from('groups_posts')
      .whereRaw('groups_posts.post_id = posts.id')
      .whereIn('groups_posts.group_id', groupIds)
  }

  return bookshelf.knex('posts')
    .join('users', 'users.id', 'posts.user_id')
    .where({ 'posts.active': true, 'posts.is_public': true, 'users.active': true })
    .whereIn('posts.type', POST_TYPES)
    .whereExists(inGroups(listedGroups().select('groups.id')))
    // The same rule as the Commons: a post that is also in a hidden group is never listed
    .whereNotExists(inGroups(Group.selectHiddenIds()))
}

/** Yields the query's rows in id order, a batch at a time, so they are never all in memory. */
async function * inBatches (makeQuery, table, columns, batchSize) {
  let lastId = 0
  while (true) {
    const rows = await makeQuery()
      .select([`${table}.id`, `${table}.updated_at`, `${table}.created_at`, ...columns])
      .where(`${table}.id`, '>', lastId)
      .orderBy(`${table}.id`)
      .limit(batchSize)
    yield * rows
    if (rows.length < batchSize) return
    lastId = rows[rows.length - 1].id
  }
}

async function * sitemapEntries (batchSize) {
  for await (const group of inBatches(listedGroups, 'groups', ['groups.slug'], batchSize)) {
    yield entryXml('url', `${origin()}/groups/${encodeURIComponent(group.slug)}/about`, group.updated_at || group.created_at)
  }
  for await (const post of inBatches(listedPosts, 'posts', [], batchSize)) {
    yield entryXml('url', `${origin()}/post/${post.id}`, post.updated_at || post.created_at)
  }
}

const store = (name, xml) => writeStringToS3(xml, storageKey(name), { ContentType: 'application/xml' })

/**
 * Builds and stores the sitemap. Holds at most one file's entries in memory, and writes
 * the index last so it never names a missing file.
 * @returns {Promise<number>} how many addresses the sitemap lists
 */
export async function generate ({ maxUrlsPerFile = MAX_URLS_PER_FILE, batchSize = BATCH_SIZE } = {}) {
  const parts = []
  let entries = []
  let count = 0

  const storePart = async () => {
    const name = `sitemap-${parts.length + 1}.xml`
    await store(name, documentXml('urlset', entries))
    parts.push(name)
    entries = []
  }

  for await (const entry of sitemapEntries(batchSize)) {
    if (entries.length === maxUrlsPerFile) await storePart()
    entries.push(entry)
    count++
  }

  if (parts.length === 0) {
    await store(INDEX_FILE, documentXml('urlset', entries))
    return count
  }

  await storePart()
  const now = new Date()
  await store(INDEX_FILE, documentXml('sitemapindex',
    parts.map(name => entryXml('sitemap', `${origin()}/sitemaps/${name}`, now))))
  return count
}

/** The daily job: a failure is logged and reported, and never rejects. */
export async function runDaily () {
  try {
    const count = await generate()
    sails.log.debug(`Sitemap lists ${count} addresses`)
    return count
  } catch (err) {
    sails.log.error('Sitemap build failed; continuing daily tasks', err)
    sentry.error(err)
    await sentry.flush() // the cron process may exit as soon as its jobs settle
    return 0
  }
}
