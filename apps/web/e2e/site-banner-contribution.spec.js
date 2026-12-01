/**
 * Screenshots for the Contribution site banner type and the Preview button in
 * /management/banners.
 *
 * Titled "capture screenshot" so the default e2e run skips it: the page needs a
 * Hylo admin, which needs HYLO_ADMINS to include the e2e user's id, e.g.
 *   HYLO_ADMINS=1 yarn node scripts/run-isolated-e2e.js site-banner-contribution --project=chromium
 * If apps/web/.env sets VITE_SOCKET_HOST, also pin both to the test API:
 *   E2E_BACKEND_PORT=3101 VITE_SOCKET_HOST=http://localhost:3101
 */
import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'

const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')

async function graphql (page, query, variables = {}) {
  return page.evaluate(async ({ query, variables }) => {
    const res = await fetch('/noo/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ query, variables })
    })
    return res.json()
  }, { query, variables })
}

test('capture screenshot contribution site banner preview', async ({ page }) => {
  fs.mkdirSync(screenshotDir, { recursive: true })
  // The management bundle is lazy-loaded and slow on a cold dev server
  test.setTimeout(120000)
  await page.goto('/management/banners')

  const me = await graphql(page, 'query { me { id isAdmin } }')
  test.skip(!me.data?.me?.isAdmin, `e2e user ${me.data?.me?.id} is not in HYLO_ADMINS`)

  await expect(page.getByRole('heading', { name: 'New Banner' })).toBeVisible({ timeout: 30000 })
  await page.getByPlaceholder('Optional').fill('Help keep Hylo thriving in 2027')
  await page.locator('.ProseMirror').first().click()
  await page.keyboard.type('Hylo is built by a small non-profit team and funded by the people who use it. A year-end contribution of any size keeps it free and open for every community.')
  await page.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Contribution' }).click()
  await page.getByPlaceholder('e.g. Learn more').fill('Contribute')
  await page.getByPlaceholder('https://... or /groups/...').fill('https://opencollective.com/hylo')
  await page.mouse.move(0, 0)
  await page.screenshot({ path: path.resolve(screenshotDir, 'site-banner-contribution-form.png') })

  // Preview shows the unsaved draft in the same overlay people get
  await page.getByRole('button', { name: 'Preview' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Help keep Hylo thriving in 2027')
  await expect(dialog).toHaveClass(/border-selected/)
  await expect(dialog.getByRole('button', { name: 'Contribute' })).toBeVisible()
  await page.waitForFunction(() => document.getAnimations().length === 0)
  await page.screenshot({ path: path.resolve(screenshotDir, 'site-banner-contribution-preview.png') })

  // Closing the preview dismisses nothing and leaves the draft in the form
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByPlaceholder('Optional')).toHaveValue('Help keep Hylo thriving in 2027')

  // With more text than fits, the body scrolls and the buttons stay pinned below it
  await page.locator('.ProseMirror').first().click()
  await page.keyboard.press('ControlOrMeta+End')
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('Enter')
    await page.keyboard.type('Your contribution pays for hosting, development and support for thousands of groups.')
  }
  await page.getByRole('button', { name: 'Preview' }).first().click()
  const overflows = await dialog.locator('.overflow-y-auto').evaluate(el => el.scrollHeight > el.clientHeight)
  expect(overflows).toBe(true)
  await expect(dialog.getByRole('button', { name: 'Contribute' })).toBeInViewport({ ratio: 1 })
  await page.waitForFunction(() => document.getAnimations().length === 0)
  await page.screenshot({ path: path.resolve(screenshotDir, 'site-banner-contribution-long.png') })
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // The backend keeps the new type rather than falling back to info
  await page.getByRole('button', { name: 'Save as draft' }).click()
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeVisible()
  const saved = await graphql(page, 'query { allSiteBanners { id title type } }')
  expect(saved.data.allSiteBanners.find(b => b.title === 'Help keep Hylo thriving in 2027')?.type).toBe('contribution')

  // A saved banner can be previewed from the list too
  await page.getByRole('listitem').getByRole('button', { name: 'Preview' }).click()
  await expect(dialog).toContainText('Help keep Hylo thriving in 2027')
  await dialog.getByRole('button', { name: 'Dismiss' }).last().click()
  await expect(dialog).toHaveCount(0)
})
