import { test, expect } from '@playwright/test'
import { spawnSync } from 'child_process'
import dotenv from 'dotenv'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Public tasks (#1770): a post can be public only when one of its groups is in The Commons (a
 * space is in the Commons when its parent group is), and none of them is hidden or a space of a
 * hidden group. The editor's Make Public switch follows the same rule as the backend. Uses a
 * group and space of its own, so no other test sees them.
 */

dotenv.config({ path: path.resolve(import.meta.dirname, '../.env') })

test.describe.configure({ timeout: 240000 })

const uiTimeout = { timeout: 60000 }
const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')
const isPhone = () => test.info().project.name === 'mobile-chrome'
const COMMONS_TEXT = 'Public Post - This post will be publicly visible and shareable. This post will be visible in The Commons.'
const HIDDEN_TEXT = "Make Public - Posts in hidden groups or spaces can't be public."
const NOT_IN_COMMONS_TEXT = 'Make Public - Only posts in a group in The Commons, or in one of its spaces, can be public.'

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

// The Commons stream, asked for tasks (the default stream types don't include them)
const publicStreamIds = async page =>
  (await graphql(page, 'query { posts(context: "public", types: ["task"], first: 500) { items { id } } }')).posts.items.map(p => p.id)

test('a task in a space of a Commons group can be public; not in a hidden space or outside the Commons', async ({ page, browser }) => {
  const stamp = `${test.info().project.name}-${Date.now()}`
  const slug = `e2e-public-task-${stamp}`
  const { createGroup } = await graphql(page, 'mutation ($data: GroupInput) { createGroup(data: $data) { id } }', {
    data: { name: `Public task ${stamp}`, slug, visibility: 1, accessibility: 1 }
  })
  const { createSpace } = await graphql(page,
    'mutation ($parentGroupId: ID!, $name: String!, $slug: String) { createSpace(parentGroupId: $parentGroupId, name: $name, slug: $slug) { id slug } }',
    { parentGroupId: createGroup.id, name: `Space ${stamp}`, slug: `${slug}-space` })
  const groupId = Number(createGroup.id)
  const spaceId = Number(createSpace.id)
  // The group is in the Commons; the space only through its parent
  sql(`update groups set allow_in_public = (id = ${groupId}), visibility = 1 where id in (${groupId}, ${spaceId})`)

  const title = `Public task ${stamp}`
  const { createPost } = await graphql(page, 'mutation ($data: PostInput) { createPost(data: $data) { id } }', {
    data: { type: 'task', title, groupIds: [createSpace.id] }
  })
  const postId = createPost.id
  const editUrl = `/groups/${slug}/spaces/${createSpace.slug}/post/${postId}/edit`

  // In the space of a Commons group the switch is offered, and the post shows in the Commons
  const toggleText = await openEditor(page, editUrl)
  await expect(toggleText).toHaveText(/^Make Public - Currently/, uiTimeout)
  await expect(page.getByTestId('public-toggle')).toHaveAttribute('aria-disabled', 'false')
  await toggleText.click()
  await expect(toggleText).toHaveText(COMMONS_TEXT, uiTimeout)
  await screenshot(page, 'issue-1770-r4-public-commons-space')
  await page.getByTestId('post-editor-submit').click()
  await expect.poll(() => isPublic(page, postId), uiTimeout).toBe(true)

  // Still public after a reload, in the API and in the editor, and listed in the Commons
  await page.reload()
  await waitPastRootSessionLoading(page)
  expect(await isPublic(page, postId)).toBe(true)
  await expect(await openEditor(page, editUrl)).toHaveText(COMMONS_TEXT, uiTimeout)
  expect(await publicStreamIds(page)).toContain(String(postId))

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
  } finally {
    await loggedOut.close()
  }

  // A hidden space: the switch is off and disabled, and the post isn't listed in the Commons
  sql(`update groups set visibility = 0 where id = ${spaceId}`)
  const hiddenText = await openEditor(page, editUrl)
  await expect(hiddenText).toHaveText(HIDDEN_TEXT, uiTimeout)
  await expect(page.getByTestId('public-toggle')).toHaveAttribute('aria-disabled', 'true')
  await hiddenText.click({ force: true }) // a click does nothing while it's disabled
  await expect(hiddenText).toHaveText(HIDDEN_TEXT)
  await screenshot(page, 'issue-1770-r4-public-hidden-space')
  expect(await publicStreamIds(page)).not.toContain(String(postId))
  // The backend drops public on save too, even when asked directly
  await graphql(page, 'mutation ($id: ID, $data: PostInput) { updatePost(id: $id, data: $data) { id } }', {
    id: postId, data: { type: 'task', title, groupIds: [createSpace.id], isPublic: true }
  })
  expect(await isPublic(page, postId)).toBe(false)

  // Outside the Commons: off and disabled, with that reason
  sql(`update groups set visibility = 1, allow_in_public = false where id in (${groupId}, ${spaceId})`)
  const outsideText = await openEditor(page, editUrl)
  await expect(outsideText).toHaveText(NOT_IN_COMMONS_TEXT, uiTimeout)
  await expect(page.getByTestId('public-toggle')).toHaveAttribute('aria-disabled', 'true')
  await screenshot(page, 'issue-1770-r4-public-outside-commons')
})
