import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { holdToast } from './helpers/holdToast.js'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Tasks review round 5 (#1770): renaming columns (a new one and an existing one), the toast with
 * Undo when a task is completed or reopened, and the board's search as you type. Each test uses a
 * group of its own (the e2e user administers it), so its columns and tasks affect no other test.
 */

test.describe.configure({ timeout: 240000 })

const uiTimeout = { timeout: 60000 }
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

const createTask = async (page, title, groupIds) =>
  (await graphql(page, 'mutation ($data: PostInput) { createPost(data: $data) { id } }', { data: { type: 'task', title, groupIds } })).createPost.id

async function newGroup (page, name) {
  const slug = `e2e-${name}-${test.info().project.name}-${Date.now()}`
  const { createGroup } = await graphql(page, 'mutation ($data: GroupInput) { createGroup(data: $data) { id } }', {
    data: { name: `Tasks ${slug}`, slug, visibility: 1, accessibility: 1 }
  })
  return { id: createGroup.id, slug }
}

async function openBoard (page, slug, query = '') {
  await page.goto(`/groups/${slug}/tasks${query}`)
  await waitPastRootSessionLoading(page)
  const board = page.getByTestId('task-board')
  await expect(board).toBeVisible(uiTimeout)
  return board
}

const columnIn = board => name => board.locator(`[data-testid="task-column"][data-column-name="${name}"]`)
const columnNames = board => board.getByTestId('task-column').evaluateAll(els => els.map(el => el.dataset.columnName))

/** Clicks somewhere neutral on the page, taking focus off whatever had it. */
const clickAway = async page => page.getByTestId('task-board-progress').click()

test('a new column can be renamed after leaving its name, and the name stays after a reload', async ({ page }) => {
  const group = await newGroup(page, 'rename-new')
  let board = await openBoard(page, group.slug)
  await expect(board.getByTestId('task-column')).toHaveCount(3, uiTimeout)

  await board.getByTestId('task-board-add-column').click()
  await expect(board.getByTestId('task-column-name-input')).toBeFocused(uiTimeout)
  // Leave the name as it is first: this is where renaming used to fail
  await clickAway(page)
  const added = columnIn(board)('New column')
  await expect(added.getByTestId('task-column-name')).toBeVisible(uiTimeout)

  // From the column menu
  await added.getByTestId('task-column-menu').click()
  await page.getByTestId('task-column-rename').click()
  const input = board.getByTestId('task-column-name-input')
  await expect(input).toBeFocused(uiTimeout)
  // The field stays open (it used to close as the menu handed focus back to its button)
  await page.waitForTimeout(500)
  await expect(input).toBeFocused()
  await input.fill('Blocked')
  await screenshot(page, 'issue-1770-r5-rename-new-column')
  await page.keyboard.press('Enter')
  await expect(columnIn(board)('Blocked')).toBeVisible(uiTimeout)

  // By clicking the name
  await columnIn(board)('Blocked').getByTestId('task-column-name').click()
  await expect(input).toBeFocused(uiTimeout)
  await input.fill('Waiting on others')
  await page.keyboard.press('Enter')
  await expect(columnIn(board)('Waiting on others')).toBeVisible(uiTimeout)

  board = await openBoard(page, group.slug)
  await expect.poll(() => columnNames(board), uiTimeout).toEqual(['To do', 'In progress', 'Waiting on others', 'Complete'])
})

test('an existing column can still be renamed from its menu and by clicking its name', async ({ page }) => {
  const group = await newGroup(page, 'rename-existing')
  let board = await openBoard(page, group.slug)
  await expect(board.getByTestId('task-column')).toHaveCount(3, uiTimeout)
  const input = board.getByTestId('task-column-name-input')

  await columnIn(board)('To do').getByTestId('task-column-menu').click()
  await page.getByTestId('task-column-rename').click()
  await expect(input).toBeFocused(uiTimeout)
  await input.fill('Backlog')
  await page.keyboard.press('Enter')
  await expect(columnIn(board)('Backlog')).toBeVisible(uiTimeout)

  await columnIn(board)('In progress').getByTestId('task-column-name').click()
  await expect(input).toBeFocused(uiTimeout)
  await input.fill('Doing')
  await input.press('Enter')

  board = await openBoard(page, group.slug)
  await expect.poll(() => columnNames(board), uiTimeout).toEqual(['Backlog', 'Doing', 'Complete'])
})

test('completing or reopening a task shows a toast whose Undo reverses it, column included', async ({ page }) => {
  const group = await newGroup(page, 'undo-done')
  const title = `Undo me ${test.info().project.name} ${Date.now()}`
  const postId = await createTask(page, title, [group.id])
  const board = await openBoard(page, group.slug)
  const column = columnIn(board)
  const card = board.getByTestId('task-card').filter({ hasText: title })
  await expect(column('To do').getByTestId('task-card').filter({ hasText: title })).toBeVisible(uiTimeout)
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: `Marked "${title}"` })
  const placement = async () =>
    (await graphql(page, 'query ($id: ID) { post(id: $id) { fulfilledAt taskPlacements { statusName } } }', { id: postId })).post

  // From the card: done, then Undo puts it back in To do
  await holdToast(toast, () => card.getByTestId('task-card-done-toggle').click())
  await expect(toast).toContainText(`Marked "${title}" as done`, uiTimeout)
  await expect(column('Complete').getByTestId('task-card').filter({ hasText: title })).toBeVisible(uiTimeout)
  await expect.poll(async () => (await placement()).taskPlacements[0].statusName, uiTimeout).toBe('Complete')
  await screenshot(page, 'issue-1770-r5-undo-toast')
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(column('To do').getByTestId('task-card').filter({ hasText: title })).toBeVisible(uiTimeout)
  await expect.poll(placement, uiTimeout).toEqual({ fulfilledAt: null, taskPlacements: [{ statusName: 'To do' }] })

  // From the post: complete it there, then Undo
  await page.goto(`/groups/${group.slug}/tasks/post/${postId}`)
  await waitPastRootSessionLoading(page)
  const stillOpen = page.locator('.PostCompletion').getByRole('switch')
  await expect(stillOpen).toBeVisible(uiTimeout)
  await holdToast(toast, () => stillOpen.click())
  await expect(toast).toContainText(`Marked "${title}" as done`, uiTimeout)
  await expect.poll(async () => (await placement()).taskPlacements[0].statusName, uiTimeout).toBe('Complete')
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(placement, uiTimeout).toEqual({ fulfilledAt: null, taskPlacements: [{ statusName: 'To do' }] })
})

test('the board searches as you type from 3 characters, shows it is searching, and clears below 3', async ({ page }) => {
  const group = await newGroup(page, 'live-search')
  const word = `zq${Date.now().toString(36)}`
  await createTask(page, `Prune ${word} hedge`, [group.id])
  await createTask(page, 'Rake the leaves', [group.id])
  const board = await openBoard(page, group.slug)
  const cards = board.getByTestId('task-card')
  await expect(cards).toHaveCount(2, uiTimeout)

  // Hold the search's answer back for a moment so the spinner can be seen
  let delay = true
  await page.route('**/noo/graphql', async route => {
    const body = route.request().postData() || ''
    if (delay && body.includes('FetchTaskBoard') && body.includes(word)) await new Promise(resolve => setTimeout(resolve, 1500))
    await route.fallback()
  })

  await page.getByRole('button', { name: 'Search posts' }).click()
  const input = page.getByTestId('stream-search-input')
  await input.pressSequentially('zq', { delay: 50 })
  await page.waitForTimeout(800)
  // Under 3 characters nothing is searched
  await expect(page).not.toHaveURL(/search=/)
  await expect(cards).toHaveCount(2)

  await input.pressSequentially(word.slice(2), { delay: 50 })
  await expect(board.getByTestId('task-board-searching')).toBeVisible(uiTimeout)
  await screenshot(page, 'issue-1770-r5-board-searching')
  await expect(page).toHaveURL(new RegExp(`search=${word}`), uiTimeout)
  await expect(cards).toHaveCount(1, uiTimeout)
  await expect(cards.first()).toContainText(word)
  await expect(board.getByTestId('task-board-searching')).toBeHidden(uiTimeout)
  await screenshot(page, 'issue-1770-r5-board-search-results')
  delay = false

  // Back under 3 characters: the whole board again
  await input.fill('zq')
  await expect(page).not.toHaveURL(/search=zq/, uiTimeout)
  await expect(cards).toHaveCount(2, uiTimeout)
})
