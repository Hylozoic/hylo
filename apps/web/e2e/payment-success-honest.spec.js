/**
 * #1895: the page after Stripe Checkout says access was granted only when the server
 * says so. The fulfilment call is answered here, so nothing reaches Stripe.
 */
import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { seedGroupMembershipLastViewed } from './helpers/seedGroupMembershipLastViewed.js'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')
const GROUP = 'e2e-public-group'
const PAGE = `/groups/${GROUP}/payment/success?session_id=cs_test_e2e1895&offering_id=1`
const REDIRECT_MS = 5000
const TEST_TIMEOUT_MS = 180000
const uiTimeout = { timeout: 60000 }

const granted = { data: { fulfillStripeCheckoutSession: { success: true, message: 'Access granted' } } }
const refused = (message, code) => ({
  data: { fulfillStripeCheckoutSession: null },
  errors: [{ message, path: ['fulfillStripeCheckoutSession'], extensions: { code } }]
})

test.setTimeout(TEST_TIMEOUT_MS)

/**
 * Opens the page and pauses its clock before the first fulfilment call is answered, so the
 * 5 second redirect only happens when a test runs the clock. Answers each call with the
 * next response, then keeps repeating the last one.
 */
async function openPaymentPage (page, ...responses) {
  const calls = []
  let release
  const paused = new Promise(resolve => { release = resolve })
  await page.route('**/noo/graphql', async route => {
    const body = route.request().postData() || ''
    if (!body.includes('fulfillStripeCheckoutSession')) return route.fallback()
    calls.push(body)
    const response = responses[Math.min(calls.length, responses.length) - 1]
    await paused
    await route.fulfill({ json: response })
  })

  await seedGroupMembershipLastViewed(page, GROUP)
  await page.clock.install()
  await page.goto(PAGE)
  await waitPastRootSessionLoading(page, { waitForLoaderVisibleTimeoutMs: 0 })
  await expect(page.getByRole('heading', { name: 'Checking your purchase' })).toBeVisible(uiTimeout)
  // pauseAt throws if the page's clock has already passed the target. A slow machine can take
  // seconds to get here, so aim further ahead than the test is allowed to run. The jump can't
  // fire the redirect: its timer only starts once the call is answered.
  await page.clock.pauseAt(await page.evaluate(ms => Date.now() + ms, TEST_TIMEOUT_MS * 2))
  await expect(page.getByRole('heading', { name: 'Checking your purchase' })).toBeVisible(uiTimeout)
  release()
  return calls
}

async function screenshot (page, name) {
  fs.mkdirSync(screenshotDir, { recursive: true })
  await page.screenshot({ path: path.resolve(screenshotDir, `issue-1895-${name}-${test.info().project.name}.png`) })
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('a failed grant says access is being set up, stays put, and can be tried again', async ({ page }) => {
  const calls = await openPaymentPage(page, refused('Could not grant access'), granted)
  const column = page.locator('#center-column-container')

  await expect(column.getByRole('heading', { name: 'Payment received' })).toBeVisible(uiTimeout)
  await expect(column.getByRole('link', { name: 'My Transactions' })).toHaveAttribute('href', '/my/transactions')
  await screenshot(page, 'being-set-up')

  const callsBefore = calls.length
  await page.clock.runFor(REDIRECT_MS * 3)
  await expect(page).toHaveURL(/\/payment\/success/)
  await expect(column).not.toContainText('has been granted')
  expect(calls).toHaveLength(callsBefore)

  await column.getByRole('button', { name: 'Try again' }).click()
  await expect(column.getByText('Your access to this group has been granted.')).toBeVisible(uiTimeout)
  expect(calls[calls.length - 1]).toBe(calls[0])
})

test('a granted purchase says so and goes to the group', async ({ page }) => {
  await openPaymentPage(page, granted)

  await expect(page.getByText('Your access to this group has been granted.')).toBeVisible(uiTimeout)
  await screenshot(page, 'granted')

  await page.clock.runFor(REDIRECT_MS - 1000)
  await expect(page).toHaveURL(/\/payment\/success/)
  await page.clock.runFor(2000)
  await expect(page).not.toHaveURL(/\/payment\/success/, uiTimeout)
})

test('an unpaid checkout does not say the payment was received', async ({ page }) => {
  await openPaymentPage(page, refused('Payment is not complete yet', 'CHECKOUT_NOT_PAID'))
  const column = page.locator('#center-column-container')

  await expect(column.getByRole('heading', { name: 'Payment not confirmed yet' })).toBeVisible(uiTimeout)
  await expect(column).not.toContainText('We received your payment')
  await screenshot(page, 'not-paid')
})
