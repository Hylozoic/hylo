import { test, expect } from '@playwright/test'
import { spawnSync } from 'child_process'
import dotenv from 'dotenv'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'
import { openGlobalNavDrawerIfNeeded } from './helpers/sessionAuth.js'

/**
 * Tasks review round (#1770): a task made with the New button shows on the board, the plus
 * that claims an unassigned card, no sort selector on the board, Add view offering a Tasks
 * view, the fulfil switch on a task's post, and columns counting a task posted to two
 * groups once. Every test makes its own uniquely titled tasks, so both projects can run
 * at once on the seeded e2e-public-group board.
 */

dotenv.config({ path: path.resolve(import.meta.dirname, '../.env') })

test.describe.configure({ timeout: 240000 })

const uiTimeout = { timeout: 60000 }
const GROUP_SLUG = 'e2e-public-group'
const OTHER_GROUP_SLUG = 'e2e-private-group'
const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')

async function screenshot (page, name) {
  fs.mkdirSync(screenshotDir, { recursive: true })
  await page.screenshot({ path: path.resolve(screenshotDir, `${name}.png`) })
}

async function graphql (page, query, variables) {
  const res = await page.request.post('/noo/graphql', { data: { query, variables } })
  const json = await res.json()
  if (json.errors) throw new Error(JSON.stringify(json.errors))
  return json.data
}

const groupId = async (page, slug) =>
  (await graphql(page, 'query ($slug: String) { group(slug: $slug) { id } }', { slug })).group.id

const createTask = async (page, title, groupIds) =>
  (await graphql(page, 'mutation ($data: PostInput) { createPost(data: $data) { id } }', { data: { type: 'task', title, groupIds } })).createPost.id

function e2eDatabaseUrl () {
  const url = new URL(process.env.E2E_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5432/hylo_e2e_test')
  if (!/test/i.test(url.pathname)) throw new Error(`Refusing to query non-test database ${url.pathname}`)
  return url.toString()
}

function sql (query) {
  const result = spawnSync('psql', [e2eDatabaseUrl(), '-v', 'ON_ERROR_STOP=1', '-tAc', query], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr}`)
  return result.stdout.trim()
}

async function openBoard (page, slug = GROUP_SLUG) {
  await page.goto(`/groups/${slug}/tasks`)
  await waitPastRootSessionLoading(page)
  const board = page.getByTestId('task-board')
  await expect(board).toBeVisible(uiTimeout)
  return board
}

const columnIn = board => name => board.locator(`[data-testid="task-column"][data-column-name="${name}"]`)

test('a task made with the New button shows on the board straight away', async ({ page }) => {
  const title = `New button task ${test.info().project.name} ${Date.now()}`
  const board = await openBoard(page)
  const column = columnIn(board)
  await expect(column('To do')).toBeVisible(uiTimeout)

  await page.locator('[data-tour="new-post"]').filter({ visible: true }).first().click()
  const editor = page.locator('#create-modal-content')
  await expect(editor).toBeVisible(uiTimeout)
  await expect(editor.getByTestId('task-assignees-field')).toBeVisible(uiTimeout)
  await editor.getByTestId('post-editor-title').fill(title)
  await page.getByTestId('post-editor-submit').click()
  await expect(editor).toBeHidden(uiTimeout)

  // No reload: the board picks the new task up when the editor closes
  await expect(column('To do').locator(`[data-task-title="${title}"]`)).toBeVisible(uiTimeout)
})

test('the plus on an unassigned card says "Assign" and opens the Assign list, where Me claims the task', async ({ page }) => {
  const projectName = test.info().project.name
  const isPhone = projectName === 'mobile-chrome'
  const title = `Claim me ${projectName} ${Date.now()}`
  await createTask(page, title, [await groupId(page, GROUP_SLUG)])

  const board = await openBoard(page)
  const card = columnIn(board)('To do').locator(`[data-task-title="${title}"]`)
  await expect(card).toBeVisible(uiTimeout)
  const plus = card.getByTestId('task-card-take')
  await expect(plus).toBeVisible(uiTimeout)
  await plus.scrollIntoViewIfNeeded()

  if (isPhone) {
    // A long press shows the label and doesn't open the list
    const box = await plus.boundingBox()
    const cdp = await page.context().newCDPSession(page)
    const touch = [{ x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), id: 1 }]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touch })
    await expect(page.getByRole('tooltip', { name: 'Assign', exact: true })).toBeVisible(uiTimeout)
    await screenshot(page, 'issue-1770-assign-to-me-mobile')
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    // The label goes away by itself, and the long press didn't open the list
    await expect(page.getByRole('tooltip', { name: 'Assign', exact: true })).toBeHidden(uiTimeout)
    await expect(page.getByTestId('task-assign-picker')).toHaveCount(0)
    await expect(plus).toBeVisible()
  } else {
    await plus.hover()
    await expect(page.getByRole('tooltip', { name: 'Assign', exact: true })).toBeVisible(uiTimeout)
    await screenshot(page, 'issue-1770-assign-to-me')
  }

  // A tap opens the Assign list, without opening the task; Me claims it, and the plus gives way to an avatar
  await plus.click()
  const picker = page.getByTestId('task-assign-picker')
  await expect(picker).toBeVisible(uiTimeout)
  await picker.getByTestId('task-assign-option').filter({ hasText: /^Me$/ }).click()
  await expect(plus).toHaveCount(0, uiTimeout)
  await expect(card.getByTestId('task-card-assignees')).toBeVisible(uiTimeout)
  await expect(page).toHaveURL(/\/tasks(\?|$)/)
  await page.reload()
  await waitPastRootSessionLoading(page)
  const reloaded = columnIn(page.getByTestId('task-board'))('To do').locator(`[data-task-title="${title}"]`)
  await expect(reloaded).toBeVisible(uiTimeout)
  await expect(reloaded.getByTestId('task-card-take')).toHaveCount(0)
})

test('the board has no sort selector; the list view of the same tasks keeps it', async ({ page }) => {
  await openBoard(page)
  const controls = page.locator('#stream-inner-container').locator('..')
  await expect(page.getByTestId('task-board-progress')).toBeVisible(uiTimeout)
  await expect(controls.getByText('Post Date', { exact: true })).toHaveCount(0)
  await screenshot(page, test.info().project.name === 'mobile-chrome' ? 'issue-1770-board-no-sort-mobile' : 'issue-1770-board-no-sort')

  await page.goto(`/groups/${GROUP_SLUG}/tasks?v=list`)
  await waitPastRootSessionLoading(page)
  await expect(page.getByText('Post Date', { exact: true }).first()).toBeVisible(uiTimeout)
})

test('Add view offers Tasks in a group that does not take tasks, and adding it opens a board', async ({ page }) => {
  // A group of its own that takes every post type but task and has no Tasks view, so no
  // other test's group changes under it
  const slug = `e2e-add-view-${test.info().project.name}-${Date.now()}`
  await graphql(page, 'mutation ($data: GroupInput) { createGroup(data: $data) { id } }', {
    data: { name: `Add view ${slug}`, slug, visibility: 1, accessibility: 1, acceptedPostTypes: ['chat', 'discussion', 'event', 'offer', 'proposal', 'request', 'resource'] }
  })
  sql(`delete from group_views where type = 'tasks' and group_id = (select id from groups where slug = '${slug}')`)

  await page.goto(`/groups/${slug}`)
  await waitPastRootSessionLoading(page)
  await openGlobalNavDrawerIfNeeded(page)
  const addToMenu = page.getByText('Add to Menu', { exact: true })
  await expect(async () => {
    if (!await addToMenu.isVisible()) await page.getByRole('link', { name: 'Edit Menu' }).click()
    await expect(addToMenu).toBeVisible({ timeout: 5000 })
  }).toPass({ timeout: 60000 })
  await addToMenu.click()
  await page.getByRole('menuitem').filter({ hasText: 'Add View' }).click()

  const dialog = page.getByRole('dialog', { name: 'Add View' })
  const tasksRow = dialog.getByRole('button', { name: /Kanban board of tasks/ })
  await expect(tasksRow).toBeVisible(uiTimeout)
  await tasksRow.click()
  await screenshot(page, test.info().project.name === 'mobile-chrome' ? 'issue-1770-add-view-tasks-mobile' : 'issue-1770-add-view-tasks')
  await dialog.getByRole('button', { name: 'Add View', exact: true }).click()
  await expect(dialog).toBeHidden(uiTimeout)

  // The group now takes tasks, and its new Tasks view opens on the board
  await expect.poll(() => sql(`select accepted_post_types::text from groups where slug = '${slug}'`), uiTimeout).toContain('"task"')
  await page.goto(`/groups/${slug}/tasks`)
  await waitPastRootSessionLoading(page)
  await expect(page.getByTestId('task-board')).toBeVisible(uiTimeout)
})

test('the fulfil switch on a task\'s post completes and reopens it, and the board follows', async ({ page }) => {
  const isPhone = test.info().project.name === 'mobile-chrome'
  const title = `Fulfil me ${test.info().project.name} ${Date.now()}`
  const postId = await createTask(page, title, [await groupId(page, GROUP_SLUG)])

  await page.goto(`/groups/${GROUP_SLUG}/tasks/post/${postId}`)
  await waitPastRootSessionLoading(page)
  await expect(page.getByText('Is this task still open?')).toBeVisible(uiTimeout)
  const chip = page.getByTestId('task-status-chip').last()
  await expect(chip).toHaveText(/To do/, uiTimeout)
  const toggle = page.locator('.PostCompletion').getByRole('switch')
  await expect(toggle).toHaveAttribute('aria-checked', 'true')

  // "No, it isn't open": done, in the board's done column
  await toggle.click()
  await expect(chip).toHaveText(/Complete/, uiTimeout)
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await screenshot(page, isPhone ? 'issue-1770-task-fulfil-mobile' : 'issue-1770-task-fulfil')

  const board = await openBoard(page)
  await expect(columnIn(board)('Complete').locator(`[data-task-title="${title}"]`)).toBeVisible(uiTimeout)

  // Reopen it from the post: back to the first column that isn't done
  await page.goto(`/groups/${GROUP_SLUG}/tasks/post/${postId}`)
  await waitPastRootSessionLoading(page)
  await page.locator('.PostCompletion').getByRole('switch').click()
  await expect(page.getByTestId('task-status-chip').last()).toHaveText(/To do/, uiTimeout)
  const again = await openBoard(page)
  await expect(columnIn(again)('To do').locator(`[data-task-title="${title}"]`)).toBeVisible(uiTimeout)
})

test('a column counts a task posted to two groups once, with no Load more', async ({ page }) => {
  const stamp = `${test.info().project.name} ${Date.now()}`
  const ids = [await groupId(page, GROUP_SLUG), await groupId(page, OTHER_GROUP_SLUG)]
  for (const n of [1, 2, 3]) await createTask(page, `Two groups ${n} ${stamp}`, ids)

  const board = await openBoard(page)
  const todo = columnIn(board)('To do')
  await expect(todo.locator(`[data-task-title="Two groups 3 ${stamp}"]`)).toBeVisible(uiTimeout)

  // The count matches the cards: each task once, however many groups it is in
  const cards = await todo.getByTestId('task-card').count()
  await expect(todo.getByTestId('task-column-count')).toHaveText(String(cards))
  await expect(todo.getByTestId('task-column-load-more')).toHaveCount(0)

  // And the same through the API, which is what the count persisted across reloads came from
  const { group } = await graphql(page, 'query ($slug: String) { group(slug: $slug) { taskStatuses { name tasksTotal tasks(first: 500) { id } } } }', { slug: GROUP_SLUG })
  const column = group.taskStatuses.find(s => s.name === 'To do')
  expect(column.tasksTotal).toBe(column.tasks.length)
  expect(new Set(column.tasks.map(t => t.id)).size).toBe(column.tasks.length)
})
