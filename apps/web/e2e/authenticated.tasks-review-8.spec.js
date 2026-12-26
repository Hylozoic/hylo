import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Tasks review round 8 (#1770): a New button on each board column opens the post editor for a
 * task in that column, taking along the text typed in the column's "Add task".
 * Each test uses a group of its own (the e2e user administers it), so it affects no other test.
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

async function newGroup (page, name) {
  const slug = `e2e-${name}-${test.info().project.name}-${Date.now()}`
  const groupName = `Tasks ${slug}`
  const { createGroup } = await graphql(page, 'mutation ($data: GroupInput) { createGroup(data: $data) { id } }', {
    data: { name: groupName, slug, visibility: 1, accessibility: 1 }
  })
  // A member asking for the board creates its default columns
  await graphql(page, 'query ($id: ID) { group(id: $id) { taskStatuses { id } } }', { id: createGroup.id })
  return { id: createGroup.id, slug, name: groupName }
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

/** Types into a column's "Add task" field without pressing Enter. */
async function typeInAddTask (column, text) {
  await column.getByTestId('task-column-add').click()
  const input = column.getByTestId('task-column-add-input')
  await input.fill(text)
  return input
}

test('a column\'s New opens the editor with the typed text and that column, and the task lands there', async ({ page }) => {
  const group = await newGroup(page, 'column-new')
  const title = `From the column ${test.info().project.name} ${Date.now()}`

  const board = await openBoard(page, `/groups/${group.slug}/tasks?v=kanban`)
  const second = columnIn(board)('In progress')
  await typeInAddTask(second, title)
  const newButton = second.getByTestId('task-column-new')
  await expect(newButton).toHaveAccessibleName('New task in this column')
  await screenshot(page, 'issue-1770-r8-column-new')

  // Its label shows on hover
  await newButton.hover()
  await expect(page.getByRole('tooltip').filter({ hasText: 'New task in this column' })).toBeVisible(uiTimeout)
  await screenshot(page, 'issue-1770-r8-column-new-tooltip')

  await newButton.click()
  const editor = page.locator('#create-modal-content')
  await expect(editor).toBeVisible(uiTimeout)
  await expect(editor.getByTestId('post-editor-title')).toHaveValue(title, uiTimeout)
  await expect(columnSelect(page, group.id)).toHaveText('In progress', uiTimeout)
  await screenshot(page, 'issue-1770-r8-editor-carried')
  await editor.getByTestId('post-editor-submit').click()
  await expect(editor).toBeHidden(uiTimeout)

  // The text went to the editor, so the column's field is empty: the task isn't added twice
  await expect(second.getByTestId('task-column-add-input')).toHaveCount(0)
  await expect(second.getByTestId('task-card').filter({ hasText: title })).toHaveCount(1, uiTimeout)
  await expect(columnIn(board)('To do').getByTestId('task-card').filter({ hasText: title })).toHaveCount(0)

  const reloaded = await openBoard(page, `/groups/${group.slug}/tasks?v=kanban`)
  await expect(columnIn(reloaded)('In progress').getByTestId('task-card').filter({ hasText: title })).toHaveCount(1, uiTimeout)
  await expect(columnIn(reloaded)('To do').getByTestId('task-card').filter({ hasText: title })).toHaveCount(0)
})

test('closing the editor without posting puts the text back, and the board\'s New still starts on the first column', async ({ page }) => {
  const group = await newGroup(page, 'column-new-cancel')
  const title = `Not posted ${test.info().project.name} ${Date.now()}`

  const board = await openBoard(page, `/groups/${group.slug}/tasks?v=kanban`)
  const second = columnIn(board)('In progress')
  await typeInAddTask(second, title)
  await second.getByTestId('task-column-new').click()
  const editor = page.locator('#create-modal-content')
  await expect(editor.getByTestId('post-editor-title')).toHaveValue(title, uiTimeout)
  await expect(page).toHaveURL(/newTaskStatusId=/)

  // Closed untouched: no "save draft?" question, and the text is back in the column
  await editor.locator(':scope > span').first().click()
  await expect(editor).toBeHidden(uiTimeout)
  await expect(page).not.toHaveURL(/newTaskStatusId=/)
  await expect(second.getByTestId('task-column-add-input')).toHaveValue(title, uiTimeout)
  await expect(board.getByTestId('task-card').filter({ hasText: title })).toHaveCount(0)

  // The board's own New: the first column and an empty title
  await page.locator('[data-tour="new-post"]').click()
  await expect(editor).toBeVisible(uiTimeout)
  await expect(columnSelect(page, group.id)).toHaveText('To do', uiTimeout)
  await expect(editor.getByTestId('post-editor-title')).toHaveValue('')
})
