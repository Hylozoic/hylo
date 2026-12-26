import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Tasks review round 2 (#1770): the Assign picker, the status menu over the post dialog, live
 * board updates, no completed filter on the board, board search, the board skeleton, a new
 * column's name ready to type, and dragging columns into a new order. Tests that change columns
 * use a group of their own; the rest use uniquely titled tasks on the seeded e2e-public-group.
 */

test.describe.configure({ timeout: 240000 })

const uiTimeout = { timeout: 60000 }
const GROUP_SLUG = 'e2e-public-group'
const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')
const isPhone = () => test.info().project.name === 'mobile-chrome'

async function screenshot (page, name) {
  fs.mkdirSync(screenshotDir, { recursive: true })
  await page.screenshot({ path: path.resolve(screenshotDir, `${name}${isPhone() ? '-mobile' : ''}.png`) })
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

/** A group of this test's own (the e2e user administers it), so changing its columns affects no other test. */
async function newGroup (page, name) {
  const slug = `e2e-${name}-${test.info().project.name}-${Date.now()}`
  const { createGroup } = await graphql(page, 'mutation ($data: GroupInput) { createGroup(data: $data) { id } }', {
    data: { name: `Tasks ${slug}`, slug, visibility: 1, accessibility: 1 }
  })
  return { id: createGroup.id, slug }
}

async function openBoard (page, slug = GROUP_SLUG, query = '') {
  await page.goto(`/groups/${slug}/tasks${query}`)
  await waitPastRootSessionLoading(page)
  const board = page.getByTestId('task-board')
  await expect(board).toBeVisible(uiTimeout)
  return board
}

const columnIn = board => name => board.locator(`[data-testid="task-column"][data-column-name="${name}"]`)
const columnNames = board => board.getByTestId('task-column').evaluateAll(els => els.map(el => el.dataset.columnName))

test('Assign lists Me first, and assigns and unassigns people', async ({ page }) => {
  const title = `Assign me ${test.info().project.name} ${Date.now()}`
  const postId = await createTask(page, title, [await groupId(page, GROUP_SLUG)])
  const members = async () =>
    (await graphql(page, 'query ($id: ID) { post(id: $id) { members { items { name } } } }', { id: postId })).post.members.items.map(m => m.name)

  await page.goto(`/groups/${GROUP_SLUG}/tasks/post/${postId}`)
  await waitPastRootSessionLoading(page)
  const assign = page.getByTestId('task-assign-button')
  await expect(assign).toHaveText('Assign', uiTimeout)
  await assign.click()
  const options = page.getByTestId('task-assign-option')
  await expect(options.first()).toHaveText('Me', uiTimeout)
  await expect(options.nth(1)).toBeVisible(uiTimeout)
  await screenshot(page, 'issue-1770-r2-assign-picker')

  // Someone else, found by name
  await page.getByTestId('task-assign-search').fill('E2E Member A')
  await options.filter({ hasText: 'E2E Member A' }).click()
  await expect.poll(members, uiTimeout).toEqual(['E2E Member A'])

  // Me, then off again
  await assign.click()
  await options.first().click()
  await expect.poll(async () => (await members()).length, uiTimeout).toBe(2)
  await assign.click()
  await expect(options.first()).toHaveAttribute('aria-pressed', 'true', uiTimeout)
  await options.first().click()
  await expect.poll(members, uiTimeout).toEqual(['E2E Member A'])
})

test('a task opened from the board changes column from its status menu', async ({ page }) => {
  const title = `Status menu ${test.info().project.name} ${Date.now()}`
  await createTask(page, title, [await groupId(page, GROUP_SLUG)])
  const board = await openBoard(page)
  const column = columnIn(board)
  await column('To do').locator(`[data-task-title="${title}"]`).getByText(title).click()

  // The post opens in a dialog over the board; its status menu opens on top of the dialog
  const chip = page.getByTestId('task-status-chip').last()
  await expect(chip).toHaveText(/To do/, uiTimeout)
  await chip.click()
  const inProgress = page.getByTestId('task-status-option').filter({ hasText: 'In progress' })
  await expect(inProgress).toBeVisible(uiTimeout)
  await screenshot(page, 'issue-1770-r2-status-menu')
  await inProgress.click()
  await expect(chip).toHaveText(/In progress/, uiTimeout)

  await page.keyboard.press('Escape')
  await expect(column('In progress').locator(`[data-task-title="${title}"]`)).toBeVisible(uiTimeout)
})

test('the board updates live when its tasks change in another tab', async ({ page }) => {
  const title = `Live ${test.info().project.name} ${Date.now()}`
  const id = await groupId(page, GROUP_SLUG)
  const board = await openBoard(page)
  const column = columnIn(board)
  await expect(column('To do')).toBeVisible(uiTimeout)

  const other = await page.context().newPage()
  await other.goto('/')
  const postId = await createTask(other, title, [id])
  // No reload: the new task shows up on the open board
  await expect(column('To do').locator(`[data-task-title="${title}"]`)).toBeVisible(uiTimeout)

  const { group } = await graphql(other, 'query ($id: ID) { group(id: $id) { taskStatuses { id name } } }', { id })
  const inProgress = group.taskStatuses.find(s => s.name === 'In progress')
  await graphql(other, 'mutation ($postId: ID, $groupId: ID, $taskStatusId: ID) { moveTask(postId: $postId, groupId: $groupId, taskStatusId: $taskStatusId) { id } }',
    { postId, groupId: id, taskStatusId: inProgress.id })
  await expect(column('In progress').locator(`[data-task-title="${title}"]`)).toBeVisible(uiTimeout)
  await expect(column('To do').locator(`[data-task-title="${title}"]`)).toHaveCount(0)
  await other.close()
})

test('the board has no completed filter; the list view keeps it', async ({ page }) => {
  await openBoard(page)
  await expect(page.getByTestId('task-board-progress')).toBeVisible(uiTimeout)
  await expect(page.getByRole('button', { name: 'Hide complete posts, show only active ones' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Show both active and completed posts' })).toHaveCount(0)
  await screenshot(page, 'issue-1770-r2-board-controls')

  await page.goto(`/groups/${GROUP_SLUG}/tasks?v=list`)
  await waitPastRootSessionLoading(page)
  await expect(page.getByRole('button', { name: /Hide complete posts|Show both active and completed posts/ }).first()).toBeVisible(uiTimeout)
})

test('search on the board shows only the matching tasks', async ({ page }) => {
  const word = `zq${Date.now()}${isPhone() ? 'p' : 'd'}`
  const id = await groupId(page, GROUP_SLUG)
  await createTask(page, `Find ${word} here`, [id])
  await createTask(page, `Not this one ${Date.now()}`, [id])

  const board = await openBoard(page)
  await page.getByRole('button', { name: 'Search posts' }).first().click()
  // The board searches as you type; Enter searches straight away
  const input = page.getByTestId('stream-search-input')
  await input.fill(word)
  await input.press('Enter')
  await expect(page).toHaveURL(new RegExp(`search=${word}`), uiTimeout)
  await expect(board.locator(`[data-task-title="Find ${word} here"]`)).toBeVisible(uiTimeout)
  await expect(board.getByTestId('task-card')).toHaveCount(1, uiTimeout)
  await expect(columnIn(board)('To do').getByTestId('task-column-count')).toHaveText('1')
  await screenshot(page, 'issue-1770-r2-board-search')
})

test('the board shows a board-shaped skeleton while it loads', async ({ page }) => {
  // Hold the board's query back so the skeleton can be seen
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/noo/graphql', async route => {
    if ((route.request().postData() || '').includes('FetchTaskBoard')) await held
    await route.fallback()
  })
  await page.goto(`/groups/${GROUP_SLUG}/tasks`)
  await waitPastRootSessionLoading(page)
  await expect(page.getByTestId('task-board-skeleton')).toBeVisible(uiTimeout)
  await expect(page.getByLabel('Loading post')).toHaveCount(0)
  await screenshot(page, 'issue-1770-r2-board-skeleton')
  release()
  await expect(page.getByTestId('task-board')).toBeVisible(uiTimeout)
})

test('a new column opens with its name ready to type', async ({ page }) => {
  const group = await newGroup(page, 'new-column')
  const board = await openBoard(page, group.slug)
  await expect(board.getByTestId('task-column')).toHaveCount(3, uiTimeout)

  await board.getByTestId('task-board-add-column').click()
  const input = board.getByTestId('task-column-name-input')
  await expect(input).toBeFocused(uiTimeout)
  await expect(input).toHaveValue('New column')
  await screenshot(page, 'issue-1770-r2-new-column')
  await page.keyboard.type('Blocked')
  await page.keyboard.press('Enter')
  await expect(columnIn(board)('Blocked')).toBeVisible(uiTimeout)
})

test('people who manage the board drag columns into a new order', async ({ page }) => {
  const group = await newGroup(page, 'column-order')
  const board = await openBoard(page, group.slug)
  await expect(board.getByTestId('task-column')).toHaveCount(3, uiTimeout)
  const column = columnIn(board)
  const handle = column('Complete').getByTestId('task-column-drag-handle')

  if (isPhone()) {
    // Not on phones: the handle is never shown there
    await expect(handle).toBeHidden()
    await screenshot(page, 'issue-1770-r2-column-handle')
    return
  }

  await column('Complete').hover()
  await expect(handle).toBeVisible(uiTimeout)
  await screenshot(page, 'issue-1770-r2-column-handle')

  const from = await handle.boundingBox()
  const to = await column('To do').boundingBox()
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x - 20, from.y + 20, { steps: 5 })
  await page.mouse.move(to.x + 20, to.y + 40, { steps: 15 })
  await page.mouse.up()

  await expect.poll(() => columnNames(board), uiTimeout).toEqual(['Complete', 'To do', 'In progress'])
  const reloaded = await openBoard(page, group.slug)
  await expect.poll(() => columnNames(reloaded), uiTimeout).toEqual(['Complete', 'To do', 'In progress'])
})
