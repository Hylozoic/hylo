import crypto from 'crypto'
import { test, expect } from '@playwright/test'
import { graphql, newGroup } from './helpers/newGroup.js'
import { ensureHyloCookieConsent } from './helpers/sessionAuth.js'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Unsubscribing from an email (#1884): opening the link changes nothing, the button does, and it works
 * signed in or out. Also the banner for an address that bounces.
 */

test.describe.configure({ timeout: 180000 })

const uiTimeout = { timeout: 60000 }
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR

async function screenshot (page, name) {
  if (!SCREENSHOT_DIR) return
  await page.screenshot({ path: `${SCREENSHOT_DIR}/issue-1884-${name}-${test.info().project.name}.png` })
}

// The same token as the backend's lib/email/unsubscribeToken.js. The runner shares the backend's OIDC_KEYS
function unsubscribeToken (claims) {
  const secret = Buffer.from(crypto.hkdfSync('sha256', process.env.OIDC_KEYS.split(',')[0], '', 'email-unsubscribe', 32))
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const exp = Math.floor(Date.now() / 1000) + 3600
  const content = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ aud: 'email-unsubscribe', exp, ...claims })}`
  return `${content}.${crypto.createHmac('sha256', secret).update(content).digest('base64url')}`
}

const oneClickPath = token => `/noo/email/unsubscribe?token=${token}`

async function groupDigestEmail (page) {
  const group = await newGroup(page, 'unsubscribe')
  const { me } = await graphql(page, '{ me { id } }')
  const digestFrequency = async () => {
    const { me } = await graphql(page, '{ me { memberships { group { id } settings { digestFrequency } } } }')
    return me.memberships.find(m => m.group.id === group.id).settings.digestFrequency
  }
  return { group, digestFrequency, token: unsubscribeToken({ sub: me.id, kind: 'group_digest', group: group.id }) }
}

test('the link asks first, and the button stops only that email', async ({ page }) => {
  const { group, digestFrequency, token } = await groupDigestEmail(page)
  const before = await digestFrequency()
  expect(before).not.toBe('never')

  await page.goto(oneClickPath(token))
  await expect(page).toHaveURL(/\/email\/unsubscribe#token=/)
  await waitPastRootSessionLoading(page)
  await expect(page.getByText(`You will stop getting email digests and chat emails from ${group.name}.`)).toBeVisible(uiTimeout)
  expect(await digestFrequency()).toBe(before)

  await page.getByRole('button', { name: 'Unsubscribe' }).click()
  await expect(page.getByRole('heading', { name: 'You are unsubscribed' })).toBeVisible(uiTimeout)
  expect(await digestFrequency()).toBe('never')

  await page.getByRole('link', { name: 'Notification Settings' }).click()
  await expect(page).toHaveURL(/\/my\/notifications/, uiTimeout)
})

test.describe('signed out', () => {
  let guest

  test.beforeEach(async ({ browser }) => {
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    guest = await context.newPage()
    await ensureHyloCookieConsent(guest)
  })

  test.afterEach(() => guest.context().close())

  test('asks, unsubscribes and does not sign anyone in', async ({ page }) => {
    const { digestFrequency, token } = await groupDigestEmail(page)

    await guest.goto(oneClickPath(token))
    const button = guest.getByRole('button', { name: 'Unsubscribe' })
    await expect(button).toBeVisible(uiTimeout)
    await screenshot(guest, 'ask')
    await button.click()
    await expect(guest.getByRole('heading', { name: 'You are unsubscribed' })).toBeVisible(uiTimeout)
    await screenshot(guest, 'done')
    expect(await digestFrequency()).toBe('never')
    expect((await graphql(guest, '{ me { id } }')).me).toBeNull()
  })

  test('a mail app can unsubscribe with one POST', async ({ page }) => {
    const { digestFrequency, token } = await groupDigestEmail(page)
    const res = await guest.request.post(oneClickPath(token), { form: { 'List-Unsubscribe': 'One-Click' } })
    expect(res.status()).toBe(200)
    expect(await digestFrequency()).toBe('never')
  })

  test('says so when the link is invalid', async () => {
    await guest.goto(oneClickPath('altered.token'))
    await expect(guest.getByRole('heading', { name: 'This link has expired or is no longer valid.' })).toBeVisible(uiTimeout)
    await expect(guest.getByRole('link', { name: 'Log in to change your notification settings' })).toBeVisible()
    await expect(guest.getByRole('button', { name: 'Unsubscribe' })).toHaveCount(0)
    await screenshot(guest, 'invalid')
  })

  test('is translated', async ({ page }) => {
    const { me } = await graphql(page, '{ me { id } }')
    await guest.addInitScript(() => window.localStorage.setItem('hylo-i18n-lng', 'es'))
    await guest.goto(oneClickPath(unsubscribeToken({ sub: me.id, kind: 'combined_digest', frequency: 'weekly' })))
    await expect(guest.getByRole('heading', { name: '¿Dejar de recibir estos correos?' })).toBeVisible(uiTimeout)
    await screenshot(guest, 'ask-es')
  })

  test('refuses unsigned delivery events', async () => {
    const res = await guest.request.post('/noo/hook/email-events', { data: [{ event: 'bounce', type: 'bounce', email: 'a@example.com' }] })
    expect(res.status()).toBe(403)
  })
})

test('shows a banner for an address that bounces, until it is dismissed', async ({ page }) => {
  // Changed in the response, not the database: every other spec shares this user
  await page.route('**/noo/graphql', async route => {
    if (!route.request().postData()?.includes('query MeQuery')) return route.fallback()
    const response = await route.fetch()
    const json = await response.json()
    json.data.me.emailUndeliverable = true
    await route.fulfill({ response, json })
  })

  await page.goto('/my/posts')
  await waitPastRootSessionLoading(page)
  const banner = page.getByTestId('email-undeliverable-banner')
  await expect(banner).toBeInViewport(uiTimeout)
  await screenshot(page, 'banner')

  await banner.getByRole('link').click()
  await expect(page).toHaveURL(/\/my\/account/, uiTimeout)
  await banner.getByRole('button', { name: 'Dismiss' }).click()
  await expect(banner).toHaveCount(0)

  await page.reload()
  await waitPastRootSessionLoading(page)
  // The banner's parent. The loading skeleton doesn't have it, though it does have #center-column
  await expect(page.locator('#center-column-container')).toBeVisible(uiTimeout)
  await expect(banner).toHaveCount(0)

  // The page can load the current user a second time, and that request may still be open when the test ends
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})
