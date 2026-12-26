import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Tasks review round 7 (#1770):
 * 1. The post editor opened with New on a board lets you choose the task's column on each board.
 * 2. Every task view has a due date filter: tasks with due dates, without them, or both.
 * 3. A space's Tasks view doesn't offer the "posts from child groups and spaces" toggle.
 * Each test uses groups of its own (the e2e user administers them), so it affects no other test.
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

const createTask = async (page, title, groupIds, extra = {}) =>
  (await graphql(page, 'mutation ($data: PostInput) { createPost(data: $data) { id } }', { data: { type: 'task', title, groupIds, ...extra } })).createPost.id

async function newGroup (page, name) {
  const slug = `e2e-${name}-${test.info().project.name}-${Date.now()}`
  const groupName = `Tasks ${slug}`
  const { createGroup } = await graphql(page, 'mutation ($data: GroupInput) { createGroup(data: $data) { id } }', {
    data: { name: groupName, slug, visibility: 1, accessibility: 1 }
  })
  return { id: createGroup.id, slug, name: groupName }
}

/** The board's columns as the server has them (a member asking creates the default ones): name -> { id, taskIds }. */
async function serverBoard (page, groupId) {
  const { group } = await graphql(page, 'query ($id: ID) { group(id: $id) { taskStatuses { id name tasks(first: 50) { id } } } }', { id: groupId })
  return Object.fromEntries(group.taskStatuses.map(status => [status.name, { id: status.id, taskIds: status.tasks.map(task => task.id) }]))
}

async function openBoard (page, url) {
  await page.goto(url)
  await waitPastRootSessionLoading(page)
  const board = page.getByTestId('task-board')
  await expect(board).toBeVisible(uiTimeout)
  return board
}

const columnIn = board => name => board.locator(`[data-testid="task-column"][data-column-name="${name}"]`)
const columnSelect = (page, groupId) =>
  page.locator(`[data-testid="task-column-select-row"][data-group-id="${groupId}"]`).getByTestId('task-column-select')

async function chooseColumn (page, groupId, name) {
  await columnSelect(page, groupId).click()
  await page.getByRole('option', { name, exact: true }).click()
  await expect(columnSelect(page, groupId)).toHaveText(name)
}

test('New on a board starts a task in the column chosen on each of two boards, also after a reload', async ({ page }) => {
  const first = await newGroup(page, 'columns-a')
  const second = await newGroup(page, 'columns-b')
  const unused = await newGroup(page, 'columns-unused')
  // Both boards exist, the second with a column of its own before Complete
  await serverBoard(page, first.id)
  await serverBoard(page, second.id)
  await graphql(page, 'mutation ($groupId: ID, $name: String) { createTaskStatus(groupId: $groupId, name: $name) { id } }', { groupId: second.id, name: 'Review' })
  const title = `Chosen columns ${test.info().project.name} ${Date.now()}`

  const board = await openBoard(page, `/groups/${first.slug}/tasks?v=kanban`)
  await page.locator('[data-tour="new-post"]').click()
  const editor = page.getByTestId('post-editor')
  await expect(editor).toBeVisible(uiTimeout)
  await editor.getByTestId('post-editor-title').fill(title)
  // Opened from this board: its row starts on its first column
  await expect(columnSelect(page, first.id)).toHaveText('To do', uiTimeout)

  // Adding the second group (and one whose board nobody has used) to the To field
  const toInput = editor.locator('.PostEditorTo input')
  for (const group of [second, unused]) {
    await toInput.click()
    await toInput.fill(group.slug)
    await editor.locator('.PostEditorTo a').filter({ hasText: group.name }).click()
  }
  await expect(columnSelect(page, second.id)).toHaveText('To do', uiTimeout)
  await expect(page.getByTestId('task-column-select-row')).toHaveCount(2)
  await expect(page.locator(`[data-testid="task-column-select-row"][data-group-id="${unused.id}"]`)).toHaveCount(0)

  await chooseColumn(page, first.id, 'In progress')
  await chooseColumn(page, second.id, 'Review')
  await screenshot(page, 'issue-1770-r7-column-choice')
  await editor.getByTestId('post-editor-submit').click()
  await expect(editor).toBeHidden(uiTimeout)

  await expect(columnIn(board)('In progress').getByTestId('task-card').filter({ hasText: title })).toBeVisible(uiTimeout)
  await expect(columnIn(board)('To do').getByTestId('task-card').filter({ hasText: title })).toHaveCount(0)

  // After a reload, on both boards
  const reloaded = await openBoard(page, `/groups/${first.slug}/tasks?v=kanban`)
  await expect(columnIn(reloaded)('In progress').getByTestId('task-card').filter({ hasText: title })).toBeVisible(uiTimeout)
  const other = await openBoard(page, `/groups/${second.slug}/tasks?v=kanban`)
  await expect(columnIn(other)('Review').getByTestId('task-card').filter({ hasText: title })).toBeVisible(uiTimeout)
  await expect(columnIn(other)('To do').getByTestId('task-card').filter({ hasText: title })).toHaveCount(0)
  // The unused group's board was only created by posting the task to it
  const unusedBoard = await serverBoard(page, unused.id)
  expect(Object.values(unusedBoard)[0].taskIds).toHaveLength(1)
})

/** Picks a choice of the due date filter and checks the URL follows. */
async function filterDueDates (page, pillText, choice, param) {
  await page.getByText(pillText, { exact: true }).click()
  await page.locator('li').getByText(choice, { exact: true }).click()
  if (param) await expect(page).toHaveURL(new RegExp(`dueDate=${param}`), uiTimeout)
  else await expect(page).not.toHaveURL(/dueDate=/, uiTimeout)
}

test('the due date filter shows tasks with due dates, without them, or both, on the board and in the list', async ({ page }) => {
  const group = await newGroup(page, 'due-filter')
  const stamp = `${test.info().project.name} ${Date.now()}`
  const day = 24 * 60 * 60 * 1000
  const dated = [`Dated one ${stamp}`, `Dated two ${stamp}`]
  const undated = [`Undated ${stamp}`]
  for (const [i, title] of dated.entries()) await createTask(page, title, [group.id], { endTime: Date.now() + (i + 1) * day })
  for (const title of undated) await createTask(page, title, [group.id])
  const all = [...dated, ...undated]

  // The board
  const board = await openBoard(page, `/groups/${group.slug}/tasks?v=kanban`)
  const cards = board.getByTestId('task-card')
  const shown = async () => (await cards.allInnerTexts()).map(text => all.find(title => text.includes(title))).filter(Boolean).sort()
  await expect.poll(shown, uiTimeout).toEqual([...all].sort())

  await filterDueDates(page, 'Any due date', 'Show tasks with due dates', 'with')
  await expect.poll(shown, uiTimeout).toEqual([...dated].sort())
  await expect(page.getByTestId('task-board-progress')).toContainText('0 of 2 done')
  await screenshot(page, 'issue-1770-r7-due-filter-board')

  await filterDueDates(page, 'With due date', 'Show tasks without due dates', 'without')
  await expect.poll(shown, uiTimeout).toEqual(undated)
  await filterDueDates(page, 'No due date', 'Both', null)
  await expect.poll(shown, uiTimeout).toEqual([...all].sort())

  // The list of the same Tasks view
  await page.goto(`/groups/${group.slug}/tasks?v=list`)
  await waitPastRootSessionLoading(page)
  const center = page.locator('#stream-inner-container')
  const listed = async () => {
    const text = await center.innerText()
    return all.filter(title => text.includes(title)).sort()
  }
  await expect.poll(listed, uiTimeout).toEqual([...all].sort())
  await filterDueDates(page, 'Any due date', 'Show tasks with due dates', 'with')
  await expect.poll(listed, uiTimeout).toEqual([...dated].sort())
  await screenshot(page, 'issue-1770-r7-due-filter-list')
  await filterDueDates(page, 'With due date', 'Show tasks without due dates', 'without')
  await expect.poll(listed, uiTimeout).toEqual(undated)
  // Still filtered after a reload
  await page.reload()
  await waitPastRootSessionLoading(page)
  await expect.poll(listed, uiTimeout).toEqual(undated)
  await filterDueDates(page, 'No due date', 'Both', null)
  await expect.poll(listed, uiTimeout).toEqual([...all].sort())
})

test('a space\'s board has no child groups toggle; a group\'s board has it', async ({ page }) => {
  const group = await newGroup(page, 'child-toggle')
  const { createSpace } = await graphql(page,
    'mutation ($parentGroupId: ID!, $name: String!, $slug: String) { createSpace(parentGroupId: $parentGroupId, name: $name, slug: $slug) { id slug } }',
    { parentGroupId: group.id, name: `Space ${group.slug}`, slug: 'project' })
  // The space's URL uses its own slug; createSpace returns the stored one, prefixed with the group's
  const spaceUrl = `/groups/${group.slug}/spaces/${createSpace.slug.replace(`${group.slug}-`, '')}`
  const childToggle = page.locator('[data-tour="stream-child-toggle"]')

  await openBoard(page, `/groups/${group.slug}/tasks?v=kanban`)
  await expect(childToggle).toBeVisible(uiTimeout)

  await openBoard(page, `${spaceUrl}/tasks?v=kanban`)
  // The rest of the controls are there
  await expect(page.getByRole('button', { name: 'Search posts' })).toBeVisible(uiTimeout)
  await expect(page.getByText('Any due date', { exact: true })).toBeVisible(uiTimeout)
  await expect(childToggle).toHaveCount(0)
  await screenshot(page, 'issue-1770-r7-space-board-controls')

  // Nor in the space's list of tasks
  await page.goto(`${spaceUrl}/tasks?v=list`)
  await waitPastRootSessionLoading(page)
  await expect(page.getByText('Any due date', { exact: true })).toBeVisible(uiTimeout)
  await expect(childToggle).toHaveCount(0)
})
