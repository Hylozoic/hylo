/**
 * #1839 — a reaction appeared for half a second, then vanished. The backend threw on every
 * country flag in the picker, and the web app silently rolled the whole store back.
 *
 * Post 2 (seed-e2e-baseline.js) is public and in two groups the E2E user isn't a member of.
 * Desktop only: picking from the emoji picker isn't what this checks, and other specs react on
 * the seeded posts the phone project would need.
 */
import { test, expect } from '@playwright/test'
import { createRequire } from 'module'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

const POST_ID = '2'
const FLAG = '🇧🇷'
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR
const uiTimeout = { timeout: 60000 }
// The picker fetches its emoji data from jsdelivr; serve the backend's copy (same version) instead
const EMOJI_DATA = createRequire(path.resolve(import.meta.dirname, '../../backend/package.json')).resolve('@emoji-mart/data')

test.skip(({ isMobile }) => isMobile, 'Desktop only, see above')
test.describe.configure({ timeout: 180000 })

const deleteReaction = (page, emojiFull) => page.evaluate(async ({ postId, emojiFull }) => {
  await fetch('/noo/graphql', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'mutation ($entityId: ID, $data: ReactionInput) { deleteReaction(entityId: $entityId, data: $data) { id } }',
      variables: { entityId: postId, data: { emojiFull, entityType: 'post' } }
    })
  })
}, { postId: POST_ID, emojiFull })

async function openPost (page) {
  await page.route('https://cdn.jsdelivr.net/npm/@emoji-mart/data**', route => route.fulfill({ path: EMOJI_DATA }))
  await page.goto(`/post/${POST_ID}`)
  await waitPastRootSessionLoading(page)
  await expect(page.getByText('E2E Multi Public Post').first()).toBeVisible(uiTimeout)
}

async function pickFlag (page) {
  await page.locator('.lucide-smile-plus').first().click()
  const picker = page.locator('em-emoji-picker')
  await expect(picker).toBeVisible(uiTimeout)
  await picker.locator('input[type="search"]').fill('brazil')
  await picker.locator(`button[aria-label="${FLAG}"]`).first().click(uiTimeout)
}

// The pill shows the emoji and its count
const flagPill = page => page.locator('#center-column, #detail-column').getByText(FLAG, { exact: true })

async function screenshot (page, name) {
  if (!SCREENSHOT_DIR) return
  await page.screenshot({ path: `${SCREENSHOT_DIR}/issue-1839-${name}.png` })
}

test.describe.serial('adding a reaction', () => {
  test('a country flag reaction saves and stays', async ({ page }) => {
    await openPost(page)
    await deleteReaction(page, FLAG)
    await openPost(page)

    const saved = page.waitForResponse(r => (r.request().postData() || '').includes('reactOn'))
    await pickFlag(page)
    const response = await (await saved).json()
    expect(response.errors).toBeUndefined()

    await expect(flagPill(page).first()).toBeVisible(uiTimeout)
    await page.waitForTimeout(1500) // it used to vanish about half a second after the response
    await expect(flagPill(page).first()).toBeVisible()
    await screenshot(page, 'flag-reaction-saved')

    await openPost(page)
    await expect(flagPill(page).first()).toBeVisible(uiTimeout)
    await deleteReaction(page, FLAG)
  })

  test('a reaction the server refuses is taken back with an error', async ({ page }) => {
    await openPost(page)
    await deleteReaction(page, FLAG)
    await page.route('**/noo/graphql', route => {
      if ((route.request().postData() || '').includes('reactOn')) {
        return route.fulfill({ json: { errors: [{ message: 'Something went wrong' }], data: { reactOn: null } } })
      }
      return route.fallback()
    })
    await openPost(page)

    await pickFlag(page)
    await expect(page.getByText("Couldn't add your reaction. Please try again.")).toBeVisible(uiTimeout)
    await expect(flagPill(page)).toHaveCount(0)
    await screenshot(page, 'reaction-failed-toast')
  })
})
