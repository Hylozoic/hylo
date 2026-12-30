/**
 * #1879: the "Conversation options" menu of a direct message conversation: Block, Report
 * to Hylo and Leave. Every test signs in as a person made for it, with their own
 * conversations, so nothing here changes what other specs see.
 */
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { test, expect } from '@playwright/test'
import { ensureHyloCookieConsent } from './helpers/sessionAuth.js'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')
const PASSWORD = 'e2e-password-123' // the seeded users' password; its hash is copied below
const uiTimeout = { timeout: 60000 }

test.use({ storageState: { cookies: [], origins: [] } })
test.setTimeout(240000)

function sql (statement) {
  const dbUrl = process.env.E2E_DATABASE_URL
  if (!dbUrl || !/test/i.test(dbUrl)) throw new Error('E2E_DATABASE_URL must point at a test database')
  return execFileSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-At', '-c', statement], { encoding: 'utf8' }).trim()
}

/** A person who can sign in. In no group, so they don't show up in other specs' member lists. */
function createPerson (name, tag) {
  const [first, last] = name.split(' ')
  return sql(`
    WITH u AS (
      INSERT INTO users (email, name, first_name, last_name, active, email_validated, created_at, updated_at, settings)
      VALUES ('dm-menu-${tag}-${first.toLowerCase()}@hylo.test', '${name}', '${first}', '${last}', true, true, now(), now(), '{"locale":"en"}')
      RETURNING id
    ), l AS (
      INSERT INTO linked_account (user_id, provider_user_id, provider_key)
      SELECT u.id, (SELECT la.provider_user_id FROM linked_account la JOIN users s ON s.id = la.user_id
        WHERE s.email = 'e2e.user@hylo.test' AND la.provider_key = 'password' LIMIT 1), 'password' FROM u
    )
    SELECT id FROM u`)
}

/** A conversation with one message from each person after the first, which connects them all. */
function createConversation (personIds, minutesAgo) {
  const threadId = sql(`
    INSERT INTO posts (type, user_id, active, visibility, num_comments, created_at, updated_at)
    VALUES ('thread', ${personIds[0]}, true, 0, ${personIds.length - 1}, now() - interval '${minutesAgo} minutes', now() - interval '${minutesAgo} minutes')
    RETURNING id`)
  personIds.forEach((personId, index) => {
    sql(`INSERT INTO posts_users (post_id, user_id, following, active, last_read_at, created_at, updated_at)
      VALUES (${threadId}, ${personId}, true, true, now(), now(), now())`)
    if (index > 0) {
      sql(`INSERT INTO comments (post_id, user_id, text, active, created_at)
        VALUES (${threadId}, ${personId}, '<p>Hello, this is message ${index}</p>', true, now() - interval '${minutesAgo} minutes')`)
    }
  })
  personIds.forEach(personId => personIds.filter(id => id !== personId).forEach(otherId => {
    sql(`INSERT INTO user_connections (user_id, other_user_id, type, created_at, updated_at)
      VALUES (${personId}, ${otherId}, 'message', now(), now())`)
  }))
  return threadId
}

function setUpPeople (testInfo) {
  const tag = `${testInfo.project.name}-${testInfo.testId}-${testInfo.retry}-${Date.now()}`
  return {
    viewer: createPerson('Vera Viewer', tag),
    ana: createPerson('Ana Lopez', tag),
    bo: createPerson('Bo Jansen', tag),
    email: `dm-menu-${tag}-vera@hylo.test`
  }
}

async function graphql (page, query, variables = {}) {
  return page.evaluate(async ({ query, variables }) => {
    const res = await fetch('/noo/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ query, variables })
    })
    return res.json()
  }, { query, variables })
}

async function signInAndOpen (page, email, threadId) {
  await ensureHyloCookieConsent(page)
  await page.goto('/login')
  const result = await graphql(page, 'mutation ($email: String, $password: String) { login(email: $email, password: $password) { error } }', { email, password: PASSWORD })
  expect(result.data?.login?.error).toBeFalsy()
  await page.goto(`/messages/${threadId}`)
  await waitPastRootSessionLoading(page)
  await expect(page.locator('#message-list')).toContainText('Hello, this is message 1', uiTimeout)
}

// On a phone the composer takes the focus 100 ms after a conversation opens, which closes
// a menu opened before that. So check that the menu stays open, and open it again if not.
async function openMenu (page) {
  const menu = page.getByRole('menu')
  await expect(async () => {
    if (await menu.count() === 0) {
      await page.getByRole('button', { name: 'Conversation options' }).click({ timeout: 10000 })
    }
    await page.waitForTimeout(300)
    await expect(menu).toHaveAttribute('data-state', 'open', { timeout: 1000 })
  }).toPass(uiTimeout)
}

async function shot (page, name) {
  fs.mkdirSync(screenshotDir, { recursive: true })
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running' || a.effect.getComputedTiming().endTime === Infinity)) // finish opening
  const size = test.info().project.name.includes('mobile') ? 'phone' : 'desktop'
  await page.screenshot({ path: path.resolve(screenshotDir, `issue-1879-${name}-${size}.png`) })
}

function acceptNextDialog (page) {
  const dialog = { message: null }
  page.once('dialog', d => {
    dialog.message = d.message()
    d.accept()
  })
  return dialog
}

test('leaving a conversation opens the next one, and the same person can be messaged again', async ({ page }) => {
  const { viewer, ana, bo, email } = setUpPeople(test.info())
  const anaThread = createConversation([viewer, ana], 1)
  const groupThread = createConversation([viewer, ana, bo], 5)
  const boThread = createConversation([viewer, bo], 10)
  await signInAndOpen(page, email, anaThread)

  await openMenu(page)
  await expect(page.getByRole('menuitem')).toHaveText(['Block Ana Lopez', 'Report to Hylo', 'Leave conversation'])
  const dialog = acceptNextDialog(page)
  await page.getByRole('menuitem', { name: 'Leave conversation' }).click()
  await expect(page).toHaveURL(new RegExp(`/messages/${groupThread}$`), uiTimeout)
  expect(dialog.message).toContain('Leave this conversation?')

  await expect(page.locator('#thread-header')).toContainText('Bo Jansen', uiTimeout)
  await openMenu(page)
  acceptNextDialog(page)
  await page.getByRole('menuitem', { name: 'Leave conversation' }).click()
  await expect(page).toHaveURL(new RegExp(`/messages/${boThread}$`), uiTimeout)

  // Someone else writing in a conversation the viewer left doesn't bring it back
  const anaContext = await page.context().browser().newContext({ baseURL: new URL(page.url()).origin, storageState: { cookies: [], origins: [] } })
  const anaPage = await anaContext.newPage()
  await signInAndOpen(anaPage, email.replace('-vera@', '-ana@'), groupThread)
  const sent = await graphql(anaPage, 'mutation ($id: String, $text: String) { createMessage(data: { messageThreadId: $id, text: $text }) { id } }', { id: groupThread, text: 'Are you still there?' })
  expect(sent.data?.createMessage?.id).toBeTruthy()
  await anaContext.close()
  const inbox = await graphql(page, 'query { me { messageThreads(first: 20) { items { id } } } }')
  expect(inbox.data.me.messageThreads.items.map(thread => thread.id)).toEqual([boThread])
  await expect(page.locator(`a[href="/messages/${boThread}"]`)).toHaveCount(1)
  await expect(page.locator(`a[href="/messages/${groupThread}"]`)).toHaveCount(0)
  await expect(page.locator(`a[href="/messages/${anaThread}"]`)).toHaveCount(0)

  // A new message to the same person starts a new conversation
  await page.goto('/messages/new')
  await waitPastRootSessionLoading(page)
  const picker = page.getByPlaceholder('Send a new message to...')
  await picker.fill('Ana Lopez', uiTimeout)
  await page.locator('[data-people-selector-dropdown] li', { hasText: 'Ana Lopez' }).first().click(uiTimeout)
  const textarea = page.locator('#center-column textarea')
  await textarea.fill('Hello again')
  await textarea.press('Enter')
  await expect(page).toHaveURL(/\/messages\/\d+$/, uiTimeout)
  expect(page.url()).not.toMatch(new RegExp(`/messages/${anaThread}$`))
  await expect(page.locator('#message-list')).toContainText('Hello again', uiTimeout)
})

test('blocking one person keeps a group conversation, blocking the last ends it', async ({ page }) => {
  const { viewer, ana, bo, email } = setUpPeople(test.info())
  const threadId = createConversation([viewer, ana, bo], 1)
  await signInAndOpen(page, email, threadId)

  await openMenu(page)
  await expect(page.getByRole('menuitem')).toHaveText(['Block Ana Lopez', 'Block Bo Jansen', 'Report to Hylo', 'Leave conversation'])
  await shot(page, 'menu')

  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  const textarea = page.locator('#center-column textarea')
  await textarea.fill('Not sent yet')
  await openMenu(page)
  const dialog = acceptNextDialog(page)
  await page.getByRole('menuitem', { name: 'Block Bo Jansen' }).click()
  await expect(page.locator('#thread-header')).not.toContainText('Bo Jansen', uiTimeout)
  expect(dialog.message).toContain('Are you sure you want to block this member?')
  await expect(page.locator('#thread-header')).toContainText('Ana Lopez', uiTimeout)
  await expect(page).toHaveURL(new RegExp(`/messages/${threadId}$`))
  await expect(textarea).toHaveValue('Not sent yet')
  await expect(page.locator('#message-list')).toContainText('Hello, this is message 1')
  await expect(page.locator('#message-list')).not.toContainText('Hello, this is message 2')

  await openMenu(page)
  acceptNextDialog(page)
  await page.getByRole('menuitem', { name: 'Block Ana Lopez' }).click()
  await expect(page.getByTestId('conversation-ended-notice')).toBeVisible(uiTimeout)
  await expect(textarea).toHaveCount(0)
  await shot(page, 'notice')
  await page.getByRole('link', { name: 'Start a new message' }).click()
  await expect(page).toHaveURL(/\/messages\/new$/)
})

test('reporting a conversation sends it to Hylo staff', async ({ page }) => {
  const { viewer, ana, email } = setUpPeople(test.info())
  const threadId = createConversation([viewer, ana], 1)
  await signInAndOpen(page, email, threadId)

  await openMenu(page)
  await page.getByRole('menuitem', { name: 'Report to Hylo' }).click()
  await expect(page.getByTestId('staff-report-explainer')).toContainText("It isn't anonymous")
  await page.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Other' }).click()
  await page.getByRole('button', { name: 'Submit' }).click()
  await expect(page.getByText('Please explain what happened')).toBeVisible()
  await page.getByRole('textbox', { name: 'What happened?' }).fill('They keep asking me for money.')
  await shot(page, 'report')
  await page.getByRole('button', { name: 'Submit' }).click()
  await expect(page.getByText('Thanks. Your report went to the Hylo team.')).toBeVisible(uiTimeout)
  await expect(page.getByTestId('staff-report-explainer')).toHaveCount(0)

  expect(sql(`SELECT queue, category, text, anonymous, reported_user_id FROM moderation_actions WHERE message_thread_id = ${threadId} AND reporter_id = ${viewer}`))
    .toBe(`staff|other|They keep asking me for money.|false|${ana}`)
})

test('a failed action says so and changes nothing', async ({ page }) => {
  const { viewer, ana, email } = setUpPeople(test.info())
  const threadId = createConversation([viewer, ana], 1)
  await signInAndOpen(page, email, threadId)
  await page.route('**/noo/graphql', async route => {
    const body = route.request().postData() || ''
    const field = ['blockUser', 'leaveMessageThread', 'createMessage'].find(name => body.includes(name))
    if (!field) return route.fallback()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { [field]: null }, errors: [{ message: 'nope' }] })
    })
  })

  for (const item of ['Block Ana Lopez', 'Leave conversation']) {
    await openMenu(page)
    acceptNextDialog(page)
    await page.getByRole('menuitem', { name: item }).click()
    const toast = page.getByText('Something went wrong. Please try again.')
    await expect(toast).toBeVisible(uiTimeout)
    await expect(page.locator('#thread-header')).toContainText('Ana Lopez')
    await expect(toast).toHaveCount(0, uiTimeout)
  }

  const textarea = page.locator('#center-column textarea')
  await textarea.fill('Will this arrive?')
  await textarea.press('Enter')
  await expect(page.getByText('Your message could not be sent. Please try again.')).toBeVisible(uiTimeout)
  await expect(textarea).toHaveValue('Will this arrive?')
})
