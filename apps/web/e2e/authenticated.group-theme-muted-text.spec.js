import { test, expect } from '@playwright/test'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Screenshots of the group theme editor's derived muted text color: as it
 * first shows under the text role, and after the steward changes the text
 * color. Trying colors needs no Hylo Pro, only saving does.
 * Requires the E2E seed's Administrator role for the login user on e2e-public-group.
 */

test.describe.configure({ timeout: 180000 })

const GROUP_SLUG = 'e2e-public-group'

test('capture screenshot: derived muted text color in the theme editor', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Desktop only')
  await page.setViewportSize({ width: 1400, height: 1000 })
  await page.goto(`/groups/${GROUP_SLUG}/settings/appearance`)
  await waitPastRootSessionLoading(page)
  await expect(page.getByTestId('group-theme-editor')).toBeVisible({ timeout: 60000 })

  const roles = page.getByTestId('group-theme-role-background').locator('..')
  const derived = page.getByTestId('group-theme-derived-muted-text')
  await derived.scrollIntoViewIfNeeded()
  await expect(derived).toContainText('Muted text')
  const before = await page.getByTestId('group-theme-derived-muted-text-hex').textContent()
  await roles.screenshot({ path: `${process.env.SCREENSHOT_DIR || 'e2e-screenshots'}/issue-1781-muted-text-derived.png` })

  await page.getByLabel(/Main text color/).fill('#1a3d8f')
  await expect(page.getByTestId('group-theme-derived-muted-text-change')).toContainText('Updated with your text color')
  await expect(page.getByTestId('group-theme-derived-muted-text-hex')).not.toHaveText(before)
  await expect(page.getByTestId('group-theme-derived-muted-text-swatch')).toHaveAttribute('data-highlighted', 'true')
  await roles.screenshot({ path: `${process.env.SCREENSHOT_DIR || 'e2e-screenshots'}/issue-1781-muted-text-after-text-change.png`, animations: 'disabled' })
})
