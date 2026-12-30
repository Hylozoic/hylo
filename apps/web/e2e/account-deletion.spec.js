import { test, expect } from '@playwright/test'
import crypto from 'crypto'
import { spawnSync } from 'child_process'
import dotenv from 'dotenv'
import path from 'path'
import { ensureHyloCookieConsent } from './helpers/sessionAuth.js'
import { gotoLoginAndWaitForEmail } from './helpers/waitForLoginEmailVisible.js'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

dotenv.config({ path: path.resolve(import.meta.dirname, '../.env') })

/**
 * Deleting an account (#1855). Each test signs in as its own throwaway user, copied from the seeded
 * session-mutate user in the isolated E2E database.
 */

const PASSWORD = 'e2e-password-123'
const uiTimeout = { timeout: 60000 }

function sql (query) {
  const url = new URL(process.env.E2E_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5432/hylo_e2e_test')
  if (!/test/i.test(url.pathname)) throw new Error(`Refusing to modify non-test database ${url.pathname}`)
  const result = spawnSync('psql', [url.toString(), '-v', 'ON_ERROR_STOP=1', '-qtAc', query], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr}`)
  return result.stdout.trim()
}

function createUser () {
  const email = `e2e.delete-${crypto.randomUUID()}@hylo.test`
  const id = sql(`
    with source as (select id, settings from users where email = 'e2e.session-mutate@hylo.test'),
    created as (
      insert into users (name, email, active, email_validated, settings, created_at, updated_at)
      select 'E2E Leaving Person', '${email}', true, true, settings, now(), now() from source returning id
    ),
    account as (
      insert into linked_account (user_id, provider_key, provider_user_id)
      select created.id, 'password', provider_user_id from created, linked_account
      where linked_account.user_id = (select id from source) and provider_key = 'password'
    )
    select id from created`)
  return { id, email }
}

async function fillLogin (page, email) {
  await ensureHyloCookieConsent(page)
  const emailInput = await gotoLoginAndWaitForEmail(page)
  await emailInput.fill(email)
  await page.getByLabel('password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: /sign\s*in/i }).click()
}

async function login (page, email) {
  await fillLogin(page, email)
  await expect(page.locator('#center-column-container')).toBeVisible(uiTimeout)
}

async function openDeleteDialog (page) {
  await page.goto('/my/account')
  await waitPastRootSessionLoading(page)
  await page.getByRole('button', { name: 'Delete Account' }).click(uiTimeout)
  return page.getByTestId('popup-inner')
}

const isDeleteRequest = request => (request.postData() || '').includes('deleteMe')

test.describe('Account deletion', () => {
  test.describe.configure({ timeout: 240000 })
  test.use({ storageState: { cookies: [], origins: [] } })

  test('logs the person out on every device, for good', async ({ page, browser }) => {
    const user = createUser()
    await login(page, user.email)
    const otherDevice = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: test.info().project.use.baseURL })
    const otherPage = await otherDevice.newPage()
    await login(otherPage, user.email)

    const dialog = await openDeleteDialog(page)
    await dialog.getByRole('button', { name: 'Delete my account' }).click()
    await expect(page).toHaveURL(/\/login/, uiTimeout)

    await otherPage.goto('/my/account')
    await expect(otherPage).toHaveURL(/\/login/, uiTimeout)
    await otherDevice.close()

    expect(sql(`select active, name from users where id = ${user.id}`)).toBe('f|Deleted User')

    await fillLogin(page, user.email)
    await expect(page.getByText('that Email and Password combination didn\'t work')).toBeVisible(uiTimeout)
  })

  test('says so when it fails, and lets the person try again', async ({ page }) => {
    const user = createUser()
    await login(page, user.email)
    const dialog = await openDeleteDialog(page)

    let requests = 0
    let respond
    const responded = new Promise(resolve => { respond = resolve })
    await page.route('**/noo/graphql', async route => {
      if (!isDeleteRequest(route.request())) return route.fallback()
      requests++
      await responded
      return route.fulfill({ status: 503, body: 'Service Unavailable' })
    })

    await dialog.getByRole('button', { name: 'Delete my account' }).click()
    await expect(dialog.getByRole('button', { name: 'Deleting your account...' })).toBeDisabled()
    await page.keyboard.press('Enter')
    if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/issue-1855-deleting-${test.info().project.name}.png` })
    respond()

    await expect(dialog.getByRole('alert')).toContainText('We couldn\'t delete your account')
    await expect(dialog.getByRole('button', { name: 'Delete my account' })).toBeEnabled()
    if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/issue-1855-failed-${test.info().project.name}.png` })
    expect(requests).toBe(1)
    expect(sql(`select active from users where id = ${user.id}`)).toBe('t')
  })
})
