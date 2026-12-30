/**
 * The Android app prompt (#1882). It takes its own row at the bottom of the page, so nothing
 * people need is behind it: the post composer, a chat or comment box, the navigation drawer
 * and the cookie banner all stay usable while it is open.
 */
import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'
import { openGlobalNavDrawerIfNeeded } from './helpers/sessionAuth.js'

test.use({ storageState: 'e2e/.auth/session.json' })
test.describe.configure({ timeout: 240000 })

const uiTimeout = { timeout: 60000 }
const HIDDEN_UNTIL_STORAGE_KEY = 'hylo:appInstallPrompt:hiddenUntil'
const screenshotDir = process.env.E2E_SCREENSHOT_DIR || path.resolve(import.meta.dirname, 'screenshots')

const card = page => page.getByTestId('app-install-prompt')

async function shot (page, name) {
  fs.mkdirSync(screenshotDir, { recursive: true })
  await page.screenshot({ path: path.resolve(screenshotDir, `issue-1882-${name}.png`) })
}

/** The saved session has the prompt closed: bring it back, once, for this page */
async function bringPromptBack (page) {
  await page.addInitScript(key => {
    if (window.sessionStorage.getItem('e2e-prompt-reset')) return
    window.sessionStorage.setItem('e2e-prompt-reset', '1')
    window.localStorage.removeItem(key)
  }, HIDDEN_UNTIL_STORAGE_KEY)
}

/** Counts this test server as a host the app handles, so "Open in app" shows as on www.hylo.com */
async function handleThisHost (page) {
  await page.route('**/src/util/appLinks.js*', async route => {
    const response = await route.fetch()
    const { host } = new URL(route.request().url())
    const body = await response.text()
    expect(body).toContain('staging.hylo.com')
    await route.fulfill({ response, body: body.replace('staging.hylo.com', host) })
  })
}

async function open (page, url) {
  await page.goto(url)
  await waitPastRootSessionLoading(page)
}

/** Whether a tap in the middle of the element reaches it */
async function expectNotCovered (locator) {
  await expect(locator).toBeVisible(uiTimeout)
  await locator.click({ trial: true })
}

async function graphql (page, query, variables) {
  const response = await page.request.post('/noo/graphql', { data: { query, variables } })
  const { data, errors } = await response.json()
  if (errors) throw new Error(JSON.stringify(errors))
  return data
}

/** A group for one test, so the shared seeded groups don't change */
async function createGroup (page) {
  const slug = `e2e-app-prompt-${Date.now()}-${test.info().workerIndex}`
  const { createGroup } = await graphql(page, 'mutation ($data: GroupInput) { createGroup(data: $data) { id slug } }', {
    data: { name: 'App Prompt Garden', slug, visibility: 1, accessibility: 1 }
  })
  return createGroup
}

async function createPost (page, group, attrs = {}) {
  const { createPost } = await graphql(page, 'mutation ($data: PostInput) { createPost(data: $data) { id } }', {
    data: { type: 'discussion', title: 'Saturday planting', details: '<p>Bring gloves.</p>', groupIds: [group.id], ...attrs }
  })
  return createPost
}

test('desktop browsers never see it', async ({ page }) => {
  test.skip(test.info().project.name !== 'chromium', 'desktop only')
  await bringPromptBack(page)
  await open(page, '/all/all')
  await expect(page.locator('#center-column')).toBeVisible(uiTimeout)
  await expect(card(page)).toHaveCount(0)
})

test.describe('on an Android phone', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(test.info().project.name !== 'mobile-chrome', 'needs an Android user agent')
    await handleThisHost(page)
    await bringPromptBack(page)
  })

  test('offers this page in the app, and stays closed after a reload', async ({ page }) => {
    const group = await createGroup(page)
    await createPost(page, group)
    const url = `/groups/${group.slug}/all`
    await open(page, url)
    await expect(card(page)).toBeVisible(uiTimeout)
    await expect(page.getByText('Saturday planting').first()).toBeVisible(uiTimeout)
    const { host } = new URL(page.url())
    expect(await card(page).getByRole('link', { name: 'Open in app' }).getAttribute('href'))
      .toMatch(new RegExp(`^intent://${host}${url}(\\?[^#]*)?#Intent;scheme=https;package=com\\.hylo\\.hyloandroid;`))
    await shot(page, 'group-page')

    // The page ends above the card
    const cardBox = await card(page).boundingBox()
    const pageBox = await page.locator('#center-column').boundingBox()
    expect(pageBox.y + pageBox.height).toBeLessThanOrEqual(cardBox.y + 1)
    expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(page.viewportSize().height + 1)

    await card(page).getByRole('button', { name: 'Dismiss' }).click()
    await expect(card(page)).toHaveCount(0)
    await page.reload()
    await waitPastRootSessionLoading(page)
    await expect(page.getByText('Saturday planting').first()).toBeVisible(uiTimeout)
    await expect(card(page)).toHaveCount(0)
  })

  test('Install opens the Play Store and closes the prompt', async ({ page, context }) => {
    await context.route('https://play.google.com/**', route => route.fulfill({ body: 'Play Store' }))
    await open(page, '/all/all')
    const popup = page.waitForEvent('popup')
    await card(page).getByRole('link', { name: 'Install' }).click()
    await expect(await popup).toHaveURL('https://play.google.com/store/apps/details?id=com.hylo.hyloandroid')
    await expect(card(page)).toHaveCount(0)
  })

  test('stays under the post composer', async ({ page }) => {
    const group = await createGroup(page)
    await open(page, `/groups/${group.slug}/all?create=post&newPostType=discussion`)
    await expect(card(page)).toBeVisible(uiTimeout)
    await page.getByTestId('post-editor-title').fill('Saturday planting')
    await expectNotCovered(page.getByTestId('post-editor-submit'))
    await shot(page, 'composer')
    await expect(card(page).getByRole('link', { name: 'Install' }).click({ trial: true, timeout: 2000 })).rejects.toThrow()
  })

  test('leaves the chat box and the comment box free', async ({ page }) => {
    const group = await createGroup(page)
    const post = await createPost(page, group, { details: '<p>Bring gloves and water.</p>'.repeat(40) })
    await open(page, `/groups/${group.slug}/chat`)
    await expect(card(page)).toBeVisible(uiTimeout)
    await expectNotCovered(page.locator('.ChatBoxContainer .ProseMirror'))
    await shot(page, 'chat')

    await open(page, `/post/${post.id}`)
    await expect(card(page)).toBeVisible(uiTimeout)
    const commentBox = page.locator('.CommentFormWrapper .ProseMirror')
    await commentBox.scrollIntoViewIfNeeded()
    await expectNotCovered(commentBox)
    await shot(page, 'comment-box')
  })

  test('stays under the navigation drawer, and beside the navigation in a one-column group', async ({ page }) => {
    await open(page, '/all/all')
    await expect(card(page)).toBeVisible(uiTimeout)
    await openGlobalNavDrawerIfNeeded(page)
    await expectNotCovered(page.getByTestId('global-nav-settings-trigger'))
    await shot(page, 'navigation')

    await open(page, '/groups/e2e-one-column-group')
    await expect(card(page)).toBeVisible(uiTimeout)
    await expectNotCovered(page.getByTestId('global-nav-settings-trigger'))
    await shot(page, 'one-column-group')
  })

  test('waits for the cookie banner', async ({ page, context }) => {
    // This account has a saved cookie choice, so take that out of the answers as well
    await context.clearCookies({ name: 'hylo_cookie_consent' })
    await page.route('**/noo/graphql', async route => {
      const response = await route.fetch()
      const json = await response.json()
      if (json.data?.me?.cookieConsentPreferences) json.data.me.cookieConsentPreferences = null
      await route.fulfill({ response, json })
    })
    await open(page, '/all/all')
    await expect(page.getByTestId('cookie-consent-reject')).toBeVisible(uiTimeout)
    await expect(card(page)).toHaveCount(0)
    await shot(page, 'cookie-banner')
    await page.getByTestId('cookie-consent-reject').click()
    await expect(card(page)).toBeVisible(uiTimeout)
  })

  test('sits above the post column on the map, which can scroll past it', async ({ page }) => {
    const group = await createGroup(page)
    const post = await createPost(page, group, { details: '<p>Bring gloves and water.</p>'.repeat(40) })
    await open(page, `/groups/${group.slug}/map/post/${post.id}`)
    await expectNotCovered(card(page).getByRole('link', { name: 'Install' }))
    const commentBox = page.locator('.DetailColumn .CommentFormWrapper .ProseMirror')
    await expect(commentBox).toBeVisible(uiTimeout)
    await page.locator('.DetailColumn').evaluate(el => { el.scrollTop = el.scrollHeight })
    await expectNotCovered(commentBox)
    await shot(page, 'map-post')
  })

  test('fits in languages with longer words', async ({ page }) => {
    for (const lang of ['de', 'fr']) {
      await page.addInitScript(l => { window.localStorage.setItem('hylo-i18n-lng', l) }, lang)
      await open(page, '/all/all')
      await expect(card(page)).toBeVisible(uiTimeout)
      await expect(card(page).getByRole('link')).toHaveText(lang === 'de'
        ? ['In der App öffnen', 'Installieren']
        : ['Ouvrir dans l’application', 'Installer'])
      expect(await card(page).evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
      await shot(page, lang)
    }
  })
})
