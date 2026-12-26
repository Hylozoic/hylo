import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'
import { openGlobalNavDrawerIfNeeded } from './helpers/sessionAuth.js'

/**
 * Screenshots for the Tasks review rounds (#1770): the task editor without a donation link,
 * project management link or budget,
 * the board-column rows in the create-space dialog, and the demo sandbox's staff board.
 * Titles start with "capture screenshot", so the normal e2e runs skip them; run them with
 * `--grep "capture screenshot"` in both projects (desktop and phone shots).
 */

test.use({ storageState: 'e2e/.auth/session.json' })
test.describe.configure({ timeout: 240000 })

const uiTimeout = { timeout: 60000 }
const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')
const suffix = () => test.info().project.name === 'mobile-chrome' ? '-mobile' : ''

async function screenshot (page, name, options = {}) {
  fs.mkdirSync(screenshotDir, { recursive: true })
  await page.screenshot({ path: path.resolve(screenshotDir, `${name}${suffix()}.png`), ...options })
}

test('capture screenshot: task editor has no donation link, project management link or budget', async ({ page }) => {
  await page.goto('/groups/e2e-public-group/tasks?create=post&newPostType=task')
  await waitPastRootSessionLoading(page)
  const editor = page.locator('#create-modal-content')
  await expect(editor).toBeVisible(uiTimeout)
  await editor.getByTestId('post-editor-title').fill('Water the plants')
  await expect(editor.getByTestId('task-assignees-field')).toBeVisible(uiTimeout)
  await expect(editor.getByText('Donation Link')).toHaveCount(0)
  await expect(editor.getByText('Project Management')).toHaveCount(0)
  await expect(editor.getByText('Budget Total')).toHaveCount(0)
  await editor.getByTestId('task-assignees-field').scrollIntoViewIfNeeded()
  await screenshot(page, 'issue-1770-r2-task-editor')
})

test('capture screenshot: board columns in the create-space dialog', async ({ page }) => {
  await page.goto('/groups/e2e-public-group/more-spaces?edit=true')
  await waitPastRootSessionLoading(page)
  await openGlobalNavDrawerIfNeeded(page)
  const addToMenu = page.getByRole('button', { name: 'Add to Menu' }).first()
  await expect(async () => {
    if (!await addToMenu.isVisible()) await page.getByRole('link', { name: 'Edit Menu' }).click()
    await expect(addToMenu).toBeVisible({ timeout: 5000 })
  }).toPass({ timeout: 60000 })
  await addToMenu.scrollIntoViewIfNeeded()
  await addToMenu.click()
  await page.getByText('Add Space', { exact: true }).click()
  await page.getByTestId('space-type-project').click()
  const columns = page.getByTestId('project-columns')
  await expect(columns.getByTestId('project-column-row')).toHaveCount(3, uiTimeout)
  await columns.scrollIntoViewIfNeeded()
  await screenshot(page, 'issue-1770-project-columns')
  await columns.screenshot({ path: path.resolve(screenshotDir, `issue-1770-project-columns-closeup${suffix()}.png`) })
})

test('capture screenshot: sandbox staff group kanban board', async ({ page }) => {
  await page.goto('/sandbox/groups/worker-coop-staff/tasks')
  const board = page.getByTestId('task-board')
  await expect(board).toBeVisible(uiTimeout)
  await expect(board.locator('[data-task-title="Reconcile the October books"]')).toBeVisible(uiTimeout)
  await screenshot(page, 'issue-1770-sandbox-staff-board')
})
