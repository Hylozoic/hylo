import { test, expect } from '@playwright/test'
import { spawnSync } from 'child_process'
import dotenv from 'dotenv'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Public tasks outside the Commons (#1770): any post can be made public so people can link to
 * it from elsewhere, but only public posts in the Commons are listed there. Uses a group and
 * space of its own, taken out of the Commons, so no other test sees it.
 */

dotenv.config({ path: path.resolve(import.meta.dirname, '../.env') })

test.describe.configure({ timeout: 240000 })

const uiTimeout = { timeout: 60000 }
const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')
const isPhone = () => test.info().project.name === 'mobile-chrome'
const LINK_ONLY_TEXT = "Public Post - Anyone with the link can see this post, but it won't be listed in The Commons."

async function screenshot (page, name) {
  fs.mkdirSync(screenshotDir, { recursive: true })
  await page.screenshot({ path: path.resolve(screenshotDir, `${name}${isPhone() ? '-mobile' : ''}.png`) })
}

async function graphql (page, query, variables) {
  const res = await page.request.post('/noo/graphql', { data: { query, variables } })
  const json = await res.json()
  if (json.errors) throw new Error(JSON.stringify(json.errors))
  return json.data
}

function e2eDatabaseUrl () {
  const url = new URL(process.env.E2E_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5432/hylo_e2e_test')
  if (!/test/i.test(url.pathname)) throw new Error(`Refusing to query non-test database ${url.pathname}`)
  return url.toString()
}

function sql (query) {
  const result = spawnSync('psql', [e2eDatabaseUrl(), '-v', 'ON_ERROR_STOP=1', '-tAc', query], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr}`)
  return result.stdout.trim()
}

const isPublic = async (page, id) =>
  (await graphql(page, 'query ($id: ID) { post(id: $id) { isPublic } }', { id })).post.isPublic

async function openEditor (page, url) {
  await page.goto(url)
  await waitPastRootSessionLoading(page)
  const text = page.getByTestId('public-toggle-text')
  await expect(text).toBeVisible(uiTimeout)
  return text
}

test('a task made public in a space outside the Commons stays public and opens by link, but is not listed in the Commons', async ({ page, browser }) => {
  const stamp = `${test.info().project.name}-${Date.now()}`
  const slug = `e2e-public-link-${stamp}`
  const { createGroup } = await graphql(page, 'mutation ($data: GroupInput) { createGroup(data: $data) { id } }', {
    data: { name: `Public link ${stamp}`, slug, visibility: 1, accessibility: 1 }
  })
  const { createSpace } = await graphql(page,
    'mutation ($parentGroupId: ID!, $name: String!, $slug: String) { createSpace(parentGroupId: $parentGroupId, name: $name, slug: $slug) { id slug } }',
    { parentGroupId: createGroup.id, name: `Space ${stamp}`, slug: `${slug}-space` })
  // New groups join the Commons in development; take both out of it
  sql(`update groups set allow_in_public = false where id in (${Number(createGroup.id)}, ${Number(createSpace.id)})`)

  const title = `Public link task ${stamp}`
  const { createPost } = await graphql(page, 'mutation ($data: PostInput) { createPost(data: $data) { id } }', {
    data: { type: 'task', title, groupIds: [createSpace.id] }
  })
  const postId = createPost.id
  const editUrl = `/groups/${slug}/spaces/${createSpace.slug}/post/${postId}/edit`

  // The switch is offered, and says the post will be public by link only
  const toggleText = await openEditor(page, editUrl)
  await expect(toggleText).toHaveText(/^Make Public/, uiTimeout)
  await toggleText.click()
  await expect(toggleText).toHaveText(LINK_ONLY_TEXT, uiTimeout)
  await screenshot(page, 'issue-1770-r3-public-link-editor')
  await page.getByTestId('post-editor-submit').click()
  await expect.poll(() => isPublic(page, postId), uiTimeout).toBe(true)

  // Still public after a reload, in the API and in the editor
  await page.reload()
  await waitPastRootSessionLoading(page)
  expect(await isPublic(page, postId)).toBe(true)
  await expect(await openEditor(page, editUrl)).toHaveText(LINK_ONLY_TEXT, uiTimeout)

  // Not listed in the Commons stream
  const { posts } = await graphql(page, 'query { posts(context: "public", first: 500) { items { id } } }')
  expect(posts.items.map(p => p.id)).not.toContain(String(postId))

  // Anyone with the link can open it, logged out
  const loggedOut = await browser.newContext({
    ...(isPhone() ? { viewport: page.viewportSize(), isMobile: true, hasTouch: true } : {}),
    baseURL: new URL(page.url()).origin,
    storageState: { cookies: [], origins: [] }
  })
  try {
    const visitor = await loggedOut.newPage()
    await visitor.goto(`/post/${postId}`)
    await expect(visitor.getByText(title).first()).toBeVisible(uiTimeout)
    await expect(visitor).toHaveURL(new RegExp(`/post/${postId}`))
    await screenshot(visitor, 'issue-1770-r3-public-link-logged-out')
  } finally {
    await loggedOut.close()
  }
})
