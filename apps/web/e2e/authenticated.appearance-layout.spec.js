import { test, expect } from '@playwright/test'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * The Appearance tab: Group layout sits below Group theme with the same kind of
 * heading, and text set to the same colour as the selected colour is flagged.
 * Requires the E2E seed's Administrator role for the login user on e2e-public-group.
 */

test.describe.configure({ timeout: 120000 })

const uiTimeout = { timeout: 60000 }

test('Group layout is below Group theme, and text on the selected colour is checked', async ({ page }) => {
  test.skip(test.info().project.name !== 'chromium', 'Checked on desktop')
  await page.goto('/groups/e2e-public-group/settings/appearance')
  await waitPastRootSessionLoading(page)

  const theme = page.getByRole('heading', { name: 'Group theme' })
  const layout = page.getByRole('heading', { name: 'Group layout' })
  await expect(theme).toBeVisible(uiTimeout)
  await expect(layout).toBeVisible()
  expect((await layout.boundingBox()).y).toBeGreaterThan((await theme.boundingBox()).y)
  expect(await layout.evaluate(element => getComputedStyle(element).fontSize)).toBe(await theme.evaluate(element => getComputedStyle(element).fontSize))

  const editor = page.getByTestId('group-theme-editor')
  await editor.getByLabel(/^Text/).fill('#336699')
  await editor.getByLabel(/^Selected/).fill('#336699')
  const selected = page.getByTestId('group-theme-role-selected')
  await expect(selected).toContainText('Low contrast: foreground on selected is 1:1 (needs 3:1)')
  await selected.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'e2e-screenshots/appearance-selected-contrast.png' })

  await layout.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'e2e-screenshots/appearance-group-layout.png' })
})
