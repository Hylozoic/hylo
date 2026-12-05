/**
 * #1815: when the server refuses to start a conversation with one of the chosen
 * recipients, the composer names them instead of failing silently, and keeps the
 * recipients and text so the sender can remove that person and resend.
 * The FindOrCreateThread response is stubbed with the backend's error shape, so no
 * seeded data is changed and no thread is created.
 */
import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')
const RECIPIENT = 'E2E Member A'

test.use({ storageState: 'e2e/.auth/session.json' })
test.setTimeout(240000)

test('new message composer explains a rejected recipient', async ({ page }) => {
  fs.mkdirSync(screenshotDir, { recursive: true })
  let threadCalls = 0
  let createMessageCalls = 0
  await page.route('**/noo/graphql', async (route) => {
    const body = route.request().postData() || ''
    if (body.includes('CreateMessageMutation')) createMessageCalls++
    if (!body.includes('FindOrCreateThreadMutation')) return route.fallback()
    threadCalls++
    const { variables } = JSON.parse(body)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: { findOrCreateThread: null },
        errors: [{
          message: "You can't start a conversation with some of these people",
          path: ['findOrCreateThread'],
          extensions: { code: 'CANNOT_MESSAGE_PARTICIPANTS', participantIds: variables.participantIds }
        }]
      })
    })
  })

  await page.goto('/messages/new')
  await waitPastRootSessionLoading(page)
  const picker = page.getByPlaceholder('Send a new message to...')
  await expect(picker).toBeVisible({ timeout: 60000 })
  await picker.fill('E2E Member')
  await page.locator('[data-people-selector-dropdown] li', { hasText: RECIPIENT }).first().click({ timeout: 60000 })

  const textarea = page.locator('#center-column textarea')
  await textarea.fill('Hello from #1815')
  await textarea.press('Enter')

  const error = page.getByTestId('new-thread-error')
  await expect(error).toContainText(`You can't start a conversation with ${RECIPIENT}.`, { timeout: 30000 })
  expect(threadCalls).toBe(1)
  expect(createMessageCalls).toBe(0)
  // The sender's work is kept so they can fix the recipients and resend
  await expect(textarea).toHaveValue('Hello from #1815')
  await expect(page).toHaveURL(/\/messages\/new/)

  await page.screenshot({ path: path.resolve(screenshotDir, `issue-1815-rejected-recipient-${test.info().project.name}.png`) })
})
