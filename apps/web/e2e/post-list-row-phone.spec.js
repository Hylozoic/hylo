import { test, expect } from '@playwright/test'
import { spawnSync } from 'child_process'
import dotenv from 'dotenv'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * #1843: in list view at phone width the 160px creator column and the comments pill left the
 * post title almost no room, so titles were cut to a character or two. At phone width the title
 * now gets its own line (up to 2 lines); from sm up the 3-column layout stays, but the comments
 * pill shrinks before the title does. Uses a group of its own, so no other test sees its posts.
 */

dotenv.config({ path: path.resolve(import.meta.dirname, '../.env') })

test.describe.configure({ timeout: 180000 })

const uiTimeout = { timeout: 60000 }
const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')
const isPhone = () => test.info().project.name.startsWith('mobile')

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

/** Width of the part of el that its clipping ancestors leave visible. */
const visibleWidth = el => el.evaluate(node => {
  let { left, right } = node.getBoundingClientRect()
  for (let p = node.parentElement; p; p = p.parentElement) {
    if (getComputedStyle(p).overflowX !== 'visible') {
      const r = p.getBoundingClientRect()
      left = Math.max(left, r.left)
      right = Math.min(right, r.right)
    }
  }
  return Math.max(0, right - left)
})

/** Narrow row: the title spans most of the row, above the creator line. */
async function expectStacked (row) {
  const title = row.getByTestId('post-list-row-title')
  await expect.poll(async () => (await visibleWidth(title)) / (await row.boundingBox()).width).toBeGreaterThan(0.6)
  const titleBox = await title.boundingBox()
  const creatorBox = await row.getByTestId('post-list-row-creator').boundingBox()
  expect(creatorBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1)
}

/** Wide row: creator column on the left, the title next to it with plenty of room. */
async function expectThreeColumns (row) {
  const title = row.getByTestId('post-list-row-title')
  const titleBox = await title.boundingBox()
  const creatorBox = await row.getByTestId('post-list-row-creator').boundingBox()
  expect(creatorBox.x + creatorBox.width).toBeLessThanOrEqual(titleBox.x)
  expect(await visibleWidth(title)).toBeGreaterThan(200)
}

for (const lang of ['en', 'de']) {
  test(`list rows keep the post title visible (${lang})`, async ({ page }) => {
    if (lang !== 'en') {
      await page.addInitScript(l => { window.localStorage.setItem('hylo-i18n-lng', l) }, lang)
    }
    if (!isPhone()) await page.setViewportSize({ width: 1280, height: 900 })

    const stamp = `${test.info().project.name}-${lang}-${Date.now()}`
    const slug = `e2e-list-row-${stamp}`
    const { createGroup } = await graphql(page, 'mutation ($data: GroupInput) { createGroup(data: $data) { id } }', {
      data: { name: `List rows ${stamp}`, slug, visibility: 1, accessibility: 1 }
    })
    const title = 'Where should we hold the autumn gathering this year?'
    const { createPost } = await graphql(page, 'mutation ($data: PostInput) { createPost(data: $data) { id } }', {
      data: { type: 'discussion', title, details: '<p>Hallo zusammen, wir planen das Herbsttreffen.</p>', groupIds: [createGroup.id] }
    })
    // A comments pill makes the old layout cut the title down the most
    sql(`update posts set num_comments = 12 where id = ${Number(createPost.id)}`)

    await page.goto(`/groups/${slug}/discussions?v=list`)
    await waitPastRootSessionLoading(page)
    const row = page.getByTestId('post-list-row').filter({ hasText: title })
    await expect(row).toBeVisible(uiTimeout)
    const titleEl = row.getByTestId('post-list-row-title')
    await expect(titleEl).toHaveText(title)
    // The post type label is translated
    await expect(row.getByText(lang === 'de' ? 'Diskussion' : 'Discussion', { exact: true })).toBeVisible()

    fs.mkdirSync(screenshotDir, { recursive: true })
    const shot = name => page.screenshot({ path: path.resolve(screenshotDir, `issue-1843-after-${name}-${lang}.png`) })

    if (isPhone()) {
      await expectStacked(row)
      await expect(row.getByText(lang === 'de' ? /12 Kommentare/ : /12 comments/).first()).toBeVisible()
      await shot('phone')
    } else {
      // Wide stream column: the creator column stays to the left of the title
      await expectThreeColumns(row)
      await shot('desktop')
      // A window just past `sm` with the sidebars open leaves a narrow stream column: it stacks like a phone
      await page.setViewportSize({ width: 660, height: 900 })
      await expect.poll(async () => (await row.boundingBox()).width).toBeLessThan(400)
      await expectStacked(row)
      await shot('narrow')
    }
  })
}
