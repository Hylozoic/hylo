import { expect } from '@playwright/test'

/**
 * RootRouter blocks on checkLogin behind fullscreen `<Loading type="fullscreen" />`, which
 * is the only production use of `loading-container` with `h-screen`. Route-level loaders
 * (e.g. ThreadList, MessageSection) reuse the same test id without `h-screen`, so counting
 * all loading containers would hang on `/messages` and similar routes.
 *
 * @param {import('@playwright/test').Page} page
 * @param {object} [options]
 * @param {number} [options.loaderGoneTimeoutMs] - wait for all fullscreen loaders to unmount (cold API / CI)
 * @param {number} [options.waitForLoaderVisibleTimeoutMs] - wait for loader to appear first; 0 skips (default 15000). Auth setup uses a larger value so we do not "pass" before React paints the loader.
 * @param {boolean} [options.keepContextMenuOpen] - leave the phone drawer menu open after a cold load
 */
export async function waitPastRootSessionLoading (page, options = {}) {
  const loaderGoneTimeoutMs = options.loaderGoneTimeoutMs ?? 90000
  const waitForLoaderVisibleTimeoutMs =
    options.waitForLoaderVisibleTimeoutMs !== undefined
      ? options.waitForLoaderVisibleTimeoutMs
      : 15000

  const loader = page.locator('[data-testid="loading-container"].h-screen')
  if (waitForLoaderVisibleTimeoutMs > 0) {
    await loader.first().waitFor({ state: 'visible', timeout: waitForLoaderVisibleTimeoutMs }).catch(() => {})
  }
  await expect(loader).toHaveCount(0, { timeout: loaderGoneTimeoutMs })
  await page.locator('#hylo-boot-loader').waitFor({ state: 'detached', timeout: 8000 }).catch(() => {})

  // Phone cold loads open the context menu over the view. Most specs then
  // interact with the view, so dismiss the drawer unless the test asks to keep it.
  if (!options.keepContextMenuOpen) {
    await closeDrawerContextMenuIfOpen(page, { timeoutMs: loaderGoneTimeoutMs })
  }
}

/**
 * Closes the slide-out context menu when a drawer layout opened it on load.
 * Desktop widths skip this so specs do not wait on a drawer that never opens.
 * @param {import('@playwright/test').Page} page
 * @param {object} [options]
 * @param {number} [options.timeoutMs]
 */
export async function closeDrawerContextMenuIfOpen (page, options = {}) {
  const viewport = page.viewportSize()
  if (!viewport || viewport.width >= 640) return

  const timeoutMs = options.timeoutMs ?? 90000
  await page.getByTestId('loading-screen').waitFor({ state: 'hidden', timeout: timeoutMs }).catch(() => {})

  const closeBg = page.locator('.ContextMenuCloseBg')
  // After bootstrap the drawer is already open when this cold load asked for it.
  const opened = await closeBg.first().waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false)
  if (!opened) return
  await closeBg.first().click({ force: true })
  await closeBg.first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})
}
