import { test, expect } from '@playwright/test'
import { spawnSync } from 'child_process'
import dotenv from 'dotenv'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'
import { ensureHyloCookieConsent } from './helpers/sessionAuth.js'
import { JOIN_LINK_FIXTURES } from './helpers/invitationLinksSeed.js'

dotenv.config({ path: path.resolve(import.meta.dirname, '../.env') })

/**
 * Where a new account first came from (#1898): kept in the browser from the first visit, sent
 * with sign-up, and saved on the account that is created. Reads the isolated E2E database.
 */

const KEY = 'hylo_acquisition_source'
const uiTimeout = { timeout: 60000 }

test.use({ storageState: { cookies: [], origins: [] } })
test.describe.configure({ timeout: 180000 })

function e2eDatabaseUrl () {
  const url = new URL(process.env.E2E_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5432/hylo_e2e_test')
  if (!/test/i.test(url.pathname)) throw new Error(`Refusing to read non-test database ${url.pathname}`)
  return url.toString()
}

function savedSettings (email) {
  const query = `select settings from users where email = '${email}'`
  const result = spawnSync('psql', [e2eDatabaseUrl(), '-v', 'ON_ERROR_STOP=1', '-tAc', query], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr}`)
  return JSON.parse(result.stdout.trim() || 'null')
}

const newEmail = (testInfo, label) => `e2e-source-${label}-${testInfo.project.name}-${Date.now()}-${testInfo.retry}@hylo.test`
const storedSource = page => page.evaluate(key => JSON.parse(window.localStorage.getItem(key)), KEY)

async function signUp (page, email) {
  await expect(page.locator('#email')).toBeVisible(uiTimeout)
  await page.locator('#email').fill(email)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/signup\/verify-email/, uiTimeout)
}

test('email sign-up saves the first tags and referrer, not later ones', async ({ page }, testInfo) => {
  await ensureHyloCookieConsent(page)
  await page.goto('/signup?utm_source=newsletter&utm_medium=email&utm_campaign=spring', { referer: 'https://news.example.org/story?id=5' })
  await waitPastRootSessionLoading(page)
  await page.goto('/signup?utm_source=later&utm_campaign=other')
  await waitPastRootSessionLoading(page)

  const email = newEmail(testInfo, 'email')
  await signUp(page, email)
  expect(savedSettings(email).acquisition_source).toEqual({
    referrer: 'news.example.org', utm_source: 'newsletter', utm_medium: 'email', utm_campaign: 'spring'
  })
})

test('an invite link saves only the channel, without the code', async ({ page }, testInfo) => {
  const { slug, accessCode } = JOIN_LINK_FIXTURES[0]
  await ensureHyloCookieConsent(page)
  await page.goto(`/groups/${slug}/join/${accessCode}`)
  await waitPastRootSessionLoading(page)
  await expect.poll(() => storedSource(page), uiTimeout).toEqual({ channel: 'invite' })

  await page.goto('/signup')
  await waitPastRootSessionLoading(page)
  const email = newEmail(testInfo, 'invite')
  await signUp(page, email)
  expect(savedSettings(email).acquisition_source).toEqual({ channel: 'invite' })
})

test('the sign-up button in the demo banner sets the channel', async ({ page }) => {
  await ensureHyloCookieConsent(page)
  await page.goto('/sandbox')
  await page.getByTestId('sandbox-banner').getByRole('link', { name: 'Sign up' }).click(uiTimeout)
  await expect(page).toHaveURL(/\/signup$/, uiTimeout)
  expect(await storedSource(page)).toEqual({ channel: 'sandbox_demo' })
})

test('the source goes along with the start of Google sign-in', async ({ page, context }) => {
  // Answered here, so the test never reaches Google
  let started
  await context.route('**/noo/login/google?*', route => {
    started = new URL(route.request().url())
    return route.fulfill({ contentType: 'text/html', body: 'stub' })
  })
  await ensureHyloCookieConsent(page)
  await page.goto('/signup?utm_source=newsletter')
  await waitPastRootSessionLoading(page)
  await page.getByLabel('Continue with Google').click(uiTimeout)
  await expect.poll(() => started?.searchParams.get('acquisitionSource'), uiTimeout).toBe('{"utm_source":"newsletter"}')
  await context.unrouteAll({ behavior: 'ignoreErrors' })
})

test('sign-up works when storage is blocked', async ({ page }, testInfo) => {
  await ensureHyloCookieConsent(page)
  // Only this feature's key, so the page is otherwise in its normal state
  await page.addInitScript(key => {
    for (const method of ['getItem', 'setItem', 'removeItem']) {
      const original = window.Storage.prototype[method]
      window.Storage.prototype[method] = function (name, ...rest) {
        if (name === key) {
          window.__blockedSourceCalls = (window.__blockedSourceCalls || 0) + 1
          throw new Error('SecurityError')
        }
        return original.call(this, name, ...rest)
      }
    }
  }, KEY)
  await page.goto('/signup?utm_source=newsletter')
  await waitPastRootSessionLoading(page)
  expect(await page.evaluate(() => window.__blockedSourceCalls)).toBeGreaterThan(0)
  const email = newEmail(testInfo, 'blocked')
  await signUp(page, email)
  expect(savedSettings(email)).not.toHaveProperty('acquisition_source')
})

test('rejecting analytics in the cookie banner deletes the stored source', async ({ page }) => {
  await page.goto('/signup?utm_source=newsletter')
  await waitPastRootSessionLoading(page)
  await expect(page.getByTestId('cookie-consent-reject')).toBeVisible(uiTimeout)
  expect(await storedSource(page)).toEqual({ utm_source: 'newsletter' })
  await page.getByTestId('cookie-consent-reject').click()
  await expect.poll(() => storedSource(page), uiTimeout).toBeNull()
})
