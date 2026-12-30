/**
 * My Home items with nothing in them are faint, in the side menu and the card menu (#1877).
 *
 * The shared e2e user is in tracks and other specs change what it has, so the answers about
 * what is empty, and the card menu setting, are changed in the browser only.
 */
import { test, expect } from '@playwright/test'
import { openGlobalNavDrawerIfNeeded } from './helpers/sessionAuth.js'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

test.describe.configure({ timeout: 120000 })

const uiTimeout = { timeout: 60000 }
const NOTHING = { hasTracks: false, hasFundingRounds: false, hasTransactions: false, hasSavedSearches: false }
const ITEMS = [
  ['Tracks', /\/my\/tracks/],
  ['Funding Rounds', /\/my\/funding-rounds/],
  ['My Transactions', /\/my\/transactions/],
  ['Saved Searches', /\/my\/saved-searches/]
]

/** Changes what the server says about the current user. Returns what it said about the four fields. */
async function patchMe (page, { fields = {}, settings = {} }) {
  const real = {}
  await page.route('**/noo/graphql', async route => {
    const body = route.request().postData() || ''
    if (!body.includes('query MeQuery') && !body.includes('query CheckLogin')) return route.fallback()
    const response = await route.fetch()
    const json = await response.json()
    const me = json.data?.me
    if (me && body.includes('query MeQuery')) {
      Object.keys(NOTHING).forEach(key => { real[key] = me[key] })
      Object.assign(me, fields)
    }
    if (me) me.settings = { ...me.settings, ...settings }
    await route.fulfill({ response, json })
  })
  return real
}

async function open (page, path) {
  await page.goto(path)
  await waitPastRootSessionLoading(page)
  await expect(page.locator('#center-column-container')).toBeVisible(uiTimeout)
}

async function screenshot (page, name) {
  if (!process.env.E2E_SCREENSHOT_DIR) return
  await page.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/issue-1877-${name}-${test.info().project.name}.png` })
}

const sideItem = (page, name) => page.locator('.ContextMenu').getByRole('link', { name, exact: true })
const card = (page, name) => page.locator('.ContextMenuGrid').getByRole('button', { name, exact: true })

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('the server answers the four fields for the current user', async ({ page }) => {
  const real = await patchMe(page, {})
  await open(page, '/my/posts')
  await expect.poll(() => Object.values(real).map(value => typeof value)).toEqual(['boolean', 'boolean', 'boolean', 'boolean'])
})

test('side menu: empty items are faint and still open', async ({ page }) => {
  await patchMe(page, { fields: NOTHING })
  await open(page, '/my/posts')
  await openGlobalNavDrawerIfNeeded(page)

  for (const [name] of ITEMS) {
    await expect(sideItem(page, name)).toHaveCSS('opacity', '0.5', uiTimeout)
    await expect(sideItem(page, name)).toHaveAccessibleDescription('Nothing here yet')
  }
  await expect(sideItem(page, 'My Drafts')).not.toHaveCSS('opacity', '0.5')
  await sideItem(page, 'Saved Searches').scrollIntoViewIfNeeded()
  await screenshot(page, 'side-menu')

  if (test.info().project.name === 'chromium') {
    await sideItem(page, 'My Transactions').hover()
    await expect(sideItem(page, 'My Transactions')).toHaveCSS('opacity', '0.7')
    await expect(page.getByRole('tooltip')).toHaveText('Nothing here yet')
    await screenshot(page, 'side-menu-tooltip')
  }

  for (const [name, url] of ITEMS) {
    await openGlobalNavDrawerIfNeeded(page)
    await sideItem(page, name).click()
    await expect(page).toHaveURL(url)
    // The item you're on is not faint
    await openGlobalNavDrawerIfNeeded(page)
    await expect(sideItem(page, name)).not.toHaveCSS('opacity', '0.5')
    await expect(sideItem(page, name)).toHaveAccessibleDescription('')
  }
})

test('card menu: empty items are faint and still open', async ({ page }) => {
  await patchMe(page, { fields: NOTHING, settings: { groupNavStyle: 'one-column' } })
  await open(page, '/my')

  for (const [name] of ITEMS) {
    await expect(card(page, name)).toHaveCSS('opacity', '0.5', uiTimeout)
    await expect(card(page, name)).toHaveAccessibleDescription('Nothing here yet')
  }
  await expect(card(page, 'My Drafts')).toHaveCSS('opacity', '1')
  await card(page, 'Tracks').scrollIntoViewIfNeeded()
  await screenshot(page, 'card-menu')

  for (const [name, url] of ITEMS) {
    await card(page, name).click()
    await expect(page).toHaveURL(url)
    await page.goBack()
    await expect(card(page, name)).toBeVisible(uiTimeout)
  }
})

test('an item stops being faint without a reload once there is something in it', async ({ page }) => {
  await patchMe(page, { fields: NOTHING })
  await page.route('**/noo/graphql', async route => {
    if (!(route.request().postData() || '').includes('savedSearches(')) return route.fallback()
    await route.fulfill({
      json: { data: { savedSearches: { total: 1, hasMore: false, items: [{ id: '1', name: 'Gardens', context: 'all', topics: [], postTypes: [], isActive: true }] } } }
    })
  })
  await open(page, '/my/posts')
  await openGlobalNavDrawerIfNeeded(page)
  await expect(sideItem(page, 'Saved Searches')).toHaveCSS('opacity', '0.5', uiTimeout)
  await sideItem(page, 'Saved Searches').click()
  await expect(page.getByText('Gardens')).toBeVisible(uiTimeout)

  await openGlobalNavDrawerIfNeeded(page)
  await sideItem(page, 'My Drafts').click()
  await expect(page).toHaveURL(/\/my\/drafts/)
  await openGlobalNavDrawerIfNeeded(page)
  await expect(sideItem(page, 'Saved Searches')).not.toHaveCSS('opacity', '0.5')
  await expect(sideItem(page, 'Saved Searches')).toHaveAccessibleDescription('')
  await expect(sideItem(page, 'Tracks')).toHaveCSS('opacity', '0.5')
})
