import { test, expect } from '@playwright/test'
import path from 'path'
import { ensureHyloCookieConsent, openGlobalNavDrawerIfNeeded, openGlobalNavSettingsMenu } from './helpers/sessionAuth.js'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * #1877 parts C and D: the shared "?" menu, the "Need help?" links, and the
 * navigation preferences under "Advanced". Nothing here saves a setting: the
 * e2e user's settings are shared, so the top bar is switched on in responses.
 */

test.describe.configure({ timeout: 180000 })

const uiTimeout = { timeout: 60000 }
const ABOUT_PATH = '/groups/building-hylo/about'
const PREFERENCES = ['Global Navigation', 'Group Nav Stacking', 'Group Menu Style']
const LINKS = ['Feedback & Support', 'Join Building Hylo', 'User Guide', 'Developer', 'Terms & Privacy', 'Contribute to Hylo']
const isPhone = () => test.info().project.name.startsWith('mobile')

const shot = (page, name) => page.screenshot({
  animations: 'disabled',
  path: path.resolve(import.meta.dirname, 'screenshots', `issue-1877-${name}-${isPhone() ? 'phone' : 'desktop'}.png`)
})

async function openPage (page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await waitPastRootSessionLoading(page)
  await expect(page.locator('#center-column-container')).toBeVisible(uiTimeout)
}

async function openHelpMenu (page) {
  await openGlobalNavDrawerIfNeeded(page)
  await page.getByTestId('help-menu-trigger').click()
  const menu = page.getByTestId('help-menu')
  await expect(menu).toBeVisible(uiTimeout)
  return menu
}

/** Answers every query as if the user had chosen the top bar layout. */
async function useTopBarLayout (page) {
  await page.route('**/noo/graphql', async route => {
    if (!(route.request().postData() || '').includes('globalNavStyle')) return route.fallback()
    const response = await route.fetch()
    const body = (await response.text()).replace(/"globalNavStyle":(null|"[^"]*")/g, '"globalNavStyle":"tabs"')
    await route.fulfill({ response, body })
  })
}

test.describe('help menu', () => {
  test('side rail: tours and every link', async ({ page }) => {
    await openPage(page, '/my/posts')
    const menu = await openHelpMenu(page)
    await expect(menu.getByTestId('take-a-tour')).toBeVisible()
    for (const name of LINKS) await expect(menu.getByRole('menuitem', { name })).toBeVisible()
    await shot(page, 'help-menu-side-rail')

    await menu.getByRole('menuitem', { name: 'Join Building Hylo' }).click()
    await expect(page).toHaveURL(new RegExp(`${ABOUT_PATH}$`), uiTimeout)
    // On phones the slide-out navigation is out of the way
    if (isPhone()) await expect(page.getByTestId('global-nav-create')).not.toBeInViewport(uiTimeout)
  })

  test('top bar: the same links, no tours', async ({ page }) => {
    test.skip(isPhone(), 'Phones always use the side rail')
    await useTopBarLayout(page)
    await openPage(page, '/my/posts')
    await expect(page.locator('.TopNav')).toBeVisible(uiTimeout)
    const menu = await openHelpMenu(page)
    await expect(menu.getByRole('menuitem')).toHaveText(LINKS)
    await expect(menu.getByTestId('take-a-tour')).toHaveCount(0)
    await shot(page, 'help-menu-top-bar')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  for (const layout of ['side rail', 'top bar']) {
    test(`support chat disabled: the dialog links to Building Hylo (${layout})`, async ({ page, context }) => {
      test.skip(layout === 'top bar' && isPhone(), 'Phones always use the side rail')
      if (layout === 'top bar') await useTopBarLayout(page)
      // Turn support off in this browser only
      await context.addCookies((await context.cookies())
        .filter(cookie => cookie.name === 'hylo_cookie_consent')
        .map(cookie => ({
          ...cookie,
          value: encodeURIComponent(JSON.stringify({ ...JSON.parse(decodeURIComponent(cookie.value)), support: false }))
        })))
      await openPage(page, '/my/posts')
      const menu = await openHelpMenu(page)
      await menu.getByRole('menuitem', { name: 'Feedback & Support' }).click()
      await expect(page.getByText('Support Chat Disabled')).toBeVisible(uiTimeout)
      const link = page.getByTestId('support-modal-building-hylo')
      await expect(link).toHaveAttribute('href', ABOUT_PATH)
      await shot(page, `support-chat-disabled-${layout.replace(' ', '-')}`)

      await link.click()
      await expect(page).toHaveURL(new RegExp(`${ABOUT_PATH}$`), uiTimeout)
      await expect(page.getByText('Support Chat Disabled')).toHaveCount(0)
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    })
  }
})

test.describe('navigation preferences under Advanced', () => {
  test('Appearance settings', async ({ page }) => {
    await openPage(page, '/my/appearance')
    const toggle = page.getByRole('button', { name: 'Advanced', exact: true })
    await expect(toggle).toBeVisible(uiTimeout)
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    for (const name of PREFERENCES) await expect(page.getByText(name, { exact: true })).toBeHidden()

    await toggle.press('Enter')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    for (const name of PREFERENCES) await expect(page.getByText(name, { exact: true })).toBeVisible()
    await page.getByText('Group Menu Style', { exact: true }).scrollIntoViewIfNeeded()
    await shot(page, 'appearance-advanced')
  })

  test('settings dropdown', async ({ page }) => {
    await openPage(page, '/my/posts')
    await openGlobalNavSettingsMenu(page)
    await page.getByRole('menuitem', { name: 'Appearance', exact: true }).click()
    const advanced = page.getByRole('menuitem', { name: 'Advanced', exact: true })
    await expect(advanced).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByRole('menuitem', { name: 'Group Nav Stacking' })).toHaveCount(0)

    await advanced.click()
    await expect(advanced).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('menuitem', { name: 'Group Nav Stacking' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Group Menu Style' })).toBeVisible()
    // Phones have no top bar, so that choice isn't offered there
    await expect(page.getByRole('menuitem', { name: 'Global Navigation' })).toHaveCount(isPhone() ? 0 : 1)
    await shot(page, 'settings-dropdown-advanced')
  })
})

test.describe('Need help? while signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test.beforeEach(async ({ page }) => {
    await ensureHyloCookieConsent(page)
  })

  for (const route of ['login', 'signup']) {
    test(`/${route}`, async ({ page }) => {
      await page.goto(`/${route}`, { waitUntil: 'domcontentloaded' })
      await waitPastRootSessionLoading(page)
      const link = page.getByRole('link', { name: 'Need help?' })
      await expect(link).toBeVisible(uiTimeout)
      await link.scrollIntoViewIfNeeded()
      await shot(page, route)

      const pageLoad = page.waitForRequest(r => r.isNavigationRequest() && new URL(r.url()).pathname === ABOUT_PATH)
      await link.click()
      await pageLoad
    })
  }

  test('the loading screen offers help in the visitor\'s language without any app code', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('hylo-i18n-lng', 'de')
      // index.html drops the loading screen for automated browsers
      Object.defineProperty(window.navigator, 'webdriver', { get: () => false })
    })
    await page.route('**/*', route => route.request().resourceType() === 'script' ? route.abort() : route.fallback())
    await page.clock.install()
    await page.goto('/login', { waitUntil: 'domcontentloaded' })
    const link = page.locator('#hylo-boot-help a')
    await expect(link).toHaveCount(0)
    await page.clock.runFor(21000)
    await expect(link).toHaveText('Brauchst du Hilfe?')
    await shot(page, 'boot-help-de')

    const pageLoad = page.waitForRequest(r => r.isNavigationRequest() && new URL(r.url()).pathname === ABOUT_PATH)
    await link.click()
    await pageLoad
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })
})
