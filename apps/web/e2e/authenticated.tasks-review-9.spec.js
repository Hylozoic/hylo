import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Tasks review round 9 (#1770): the Assign list from a card's person-plus and avatars, a growing
 * "Add task" with a plus at its left, long titles opening the editor, a saved draft winning over
 * typed text, tasks kept out of the stream, and every dated post type (tasks in orange) on the
 * All Activity calendar. Each test uses a group of its own (the e2e user administers it).
 */

test.describe.configure({ timeout: 240000 })

const uiTimeout = { timeout: 60000 }
const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')
const isPhone = () => test.info().project.name === 'mobile-chrome'

async function screenshot (page, name) {
  fs.mkdirSync(screenshotDir, { recursive: true })
  await page.screenshot({ path: path.resolve(screenshotDir, `${name}${isPhone() ? '-mobile' : ''}.png`) })
}

/** Waits for an element's open animation to end, so a screenshot shows it fully drawn. */
const settled = locator => locator.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished.catch(() => {}))))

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

const createPost = async (page, data) =>
  (await graphql(page, 'mutation ($data: PostInput) { createPost(data: $data) { id } }', { data })).createPost.id

async function openBoard (page, url) {
  await page.goto(url)
  await waitPastRootSessionLoading(page)
  const board = page.getByTestId('task-board')
  await expect(board).toBeVisible(uiTimeout)
  return board
}

const columnIn = board => name => board.locator(`[data-testid="task-column"][data-column-name="${name}"]`)
const editorOf = page => page.locator('#create-modal-content')
const closeEditor = page => editorOf(page).locator(':scope > span').first().click()

test('a card\'s person-plus and its avatars open the Assign list; the post\'s Assign has the same icon', async ({ page }) => {
  const group = await newGroup(page, 'assign')
  const title = `Assign me ${test.info().project.name} ${Date.now()}`
  const postId = await createPost(page, { type: 'task', title, groupIds: [group.id] })

  const board = await openBoard(page, `/groups/${group.slug}/tasks?v=kanban`)
  const card = board.locator(`[data-testid="task-card"][data-task-title="${title}"]`)
  const plus = card.getByTestId('task-card-take')
  await expect(plus).toBeVisible(uiTimeout)
  await expect(plus).toHaveAccessibleName('Assign')
  await expect(plus.locator('svg.lucide-user-plus')).toHaveCount(1)
  const boardUrl = page.url()

  // The plus opens the Assign list (Me first), not the task
  await plus.click()
  const picker = page.getByTestId('task-assign-picker')
  await expect(picker).toBeVisible(uiTimeout)
  await expect(picker.getByTestId('task-assign-option').first()).toHaveText('Me', uiTimeout)
  await expect(page).toHaveURL(boardUrl)
  await settled(picker)
  await screenshot(page, 'issue-1770-r9-card-assign-list')
  await picker.getByTestId('task-assign-option').filter({ hasText: /^Me$/ }).click()
  await expect(plus).toHaveCount(0, uiTimeout)
  const avatars = card.getByTestId('task-card-assignees')
  await expect(avatars).toBeVisible(uiTimeout)

  // Hovering the avatars shows only the names (on a desktop)
  if (!isPhone()) {
    await avatars.hover()
    await expect(page.getByRole('tooltip')).toBeVisible(uiTimeout)
    await expect(picker).toHaveCount(0)
  }

  // Clicking the avatars opens the same list, not the person's profile or the task
  await avatars.click()
  await expect(picker).toBeVisible(uiTimeout)
  await expect(page).toHaveURL(boardUrl)
  await expect(picker.getByTestId('task-assign-option').filter({ hasText: /^Me$/ })).toHaveAttribute('aria-pressed', 'true')
  await settled(picker)
  await screenshot(page, 'issue-1770-r9-card-avatars-list')
  // Escape closes it (a tooltip left open by the tap closes first, so it may take two)
  await expect(async () => {
    await page.keyboard.press('Escape')
    await expect(picker).toHaveCount(0, { timeout: 1000 })
  }).toPass(uiTimeout)

  // After a reload the task still has its assignee
  const reloaded = await openBoard(page, `/groups/${group.slug}/tasks?v=kanban`)
  await expect(reloaded.locator(`[data-testid="task-card"][data-task-title="${title}"]`).getByTestId('task-card-assignees')).toBeVisible(uiTimeout)

  // The post's own Assign button has the person-plus too
  await page.goto(`/groups/${group.slug}/tasks/post/${postId}`)
  await waitPastRootSessionLoading(page)
  const assignButton = page.getByTestId('task-assign-button')
  await expect(assignButton).toBeVisible(uiTimeout)
  await expect(assignButton.locator('svg.lucide-user-plus')).toHaveCount(1)
  await assignButton.scrollIntoViewIfNeeded()
  await screenshot(page, 'issue-1770-r9-post-assign-button')
})

test('"Add task" grows to four lines then scrolls, with a plus at its left only once it is open', async ({ page }) => {
  const group = await newGroup(page, 'add-task')
  const board = await openBoard(page, `/groups/${group.slug}/tasks?v=kanban`)
  const second = columnIn(board)('In progress')

  // Closed: no plus anywhere
  await expect(board.getByTestId('task-column-new')).toHaveCount(0)
  await second.getByTestId('task-column-add').click()
  const field = second.getByTestId('task-column-add-field')
  const input = second.getByTestId('task-column-add-input')
  await expect(input).toBeFocused()
  const plus = field.getByTestId('task-column-new')
  await expect(plus).toBeVisible()
  await expect(plus).toHaveAccessibleName('New task in this column')
  // The plus is at the left of the text
  const plusBox = await plus.boundingBox()
  const inputBox = await input.boundingBox()
  expect(plusBox.x + plusBox.width).toBeLessThanOrEqual(inputBox.x + 1)
  await screenshot(page, 'issue-1770-r9-add-task-plus')

  const oneLine = inputBox.height
  await input.fill('Weed the beds, then water the roses and the tulips along the fence')
  await expect.poll(async () => (await input.boundingBox()).height).toBeGreaterThan(oneLine + 10)
  await screenshot(page, 'issue-1770-r9-add-task-grown')
  // Much more text: four lines at most, then it scrolls
  await input.fill(Array.from({ length: 12 }, (_, i) => `line ${i} of a very long task title`).join(' '))
  await expect.poll(async () => input.evaluate(el => el.scrollHeight > el.clientHeight + 2)).toBe(true)
  const lineHeight = await input.evaluate(el => parseFloat(getComputedStyle(el).lineHeight))
  const height = (await input.boundingBox()).height
  expect(height).toBeLessThanOrEqual(lineHeight * 4 + 16)
  expect(height).toBeGreaterThanOrEqual(lineHeight * 4)
  await screenshot(page, 'issue-1770-r9-add-task-scrolls')

  // Enter still adds a short task
  const title = `Quick ${test.info().project.name} ${Date.now()}`
  await input.fill(title)
  await input.press('Enter')
  await expect(second.getByTestId('task-card').filter({ hasText: title })).toHaveCount(1, uiTimeout)
  await expect(input).toHaveValue('')

  // The plus opens the editor with the typed text in this column
  const carried = `Via the plus ${test.info().project.name} ${Date.now()}`
  await input.fill(carried)
  await plus.click()
  await expect(editorOf(page).getByTestId('post-editor-title')).toHaveValue(carried, uiTimeout)
  await expect(page).toHaveURL(/newTaskStatusId=/)
})

test('text too long for a title opens the editor, split into title and details; cancel puts it back', async ({ page }) => {
  const group = await newGroup(page, 'long-title')
  const board = await openBoard(page, `/groups/${group.slug}/tasks?v=kanban`)
  const second = columnIn(board)('In progress')
  const text = `Long ${test.info().project.name} ` + Array.from({ length: 30 }, (_, i) => `step${i}`).join(' ') + ' and the end'
  expect(text.length).toBeGreaterThan(144)

  await second.getByTestId('task-column-add').click()
  const input = second.getByTestId('task-column-add-input')
  await input.fill(text)
  await input.press('Enter')

  const editor = editorOf(page)
  const titleField = editor.getByTestId('post-editor-title')
  await expect(titleField).toBeVisible(uiTimeout)
  const title = await titleField.inputValue()
  expect(title.length).toBeLessThanOrEqual(144)
  expect(title.endsWith('...')).toBe(true)
  // Cut at a word boundary, and the details carry on with the rest
  expect(text.startsWith(title.slice(0, -3))).toBe(true)
  const rest = text.slice(title.length - 3).trim()
  await expect(editor.locator('.hyloEditor')).toContainText(`...${rest}`, uiTimeout)
  await expect(page).toHaveURL(/newTaskStatusId=/)
  // Not added as a task
  await expect(board.getByTestId('task-card')).toHaveCount(0)
  await screenshot(page, 'issue-1770-r9-long-title-editor')

  await closeEditor(page)
  const dialog = page.getByRole('dialog')
  if (await dialog.filter({ hasText: 'Save draft before closing?' }).isVisible().catch(() => false)) {
    await dialog.getByRole('button', { name: /Discard/ }).click()
  }
  await expect(editor).toBeHidden(uiTimeout)
  await expect(second.getByTestId('task-column-add-input')).toHaveValue(text, uiTimeout)
})

test('a saved task draft is loaded instead of the typed text, which stays in the column', async ({ page }) => {
  const group = await newGroup(page, 'draft-wins')
  const draftTitle = `Saved draft ${test.info().project.name} ${Date.now()}`
  await graphql(page, `mutation ($data: String!, $groupId: ID) {
    saveDraft(type: "post", data: $data, groupId: $groupId, postType: "task", isEdit: false) { id }
  }`, { data: JSON.stringify({ title: draftTitle, details: '', type: 'task', groups: [group.id] }), groupId: group.id })

  const board = await openBoard(page, `/groups/${group.slug}/tasks?v=kanban`)
  const second = columnIn(board)('In progress')
  const typed = `Typed ${test.info().project.name} ${Date.now()}`
  await second.getByTestId('task-column-add').click()
  await second.getByTestId('task-column-add-input').fill(typed)
  await second.getByTestId('task-column-new').click()

  const editor = editorOf(page)
  await expect(editor.getByTestId('post-editor-title')).toHaveValue(draftTitle, uiTimeout)
  await expect(page.getByText('Load saved draft')).toHaveCount(0)
  await editor.getByTestId('post-editor-submit').click()
  await expect(editor).toBeHidden(uiTimeout)

  // The draft was posted; the typed text is back in the column, not lost
  await expect(board.getByTestId('task-card').filter({ hasText: draftTitle })).toHaveCount(1, uiTimeout)
  await expect(second.getByTestId('task-column-add-input')).toHaveValue(typed, uiTimeout)
})

test('a task made in the post editor from All Activity shows in its summary card, not as a post', async ({ page }) => {
  const group = await newGroup(page, 'stream')
  const title = `Stream task ${test.info().project.name} ${Date.now()}`
  await page.goto(`/groups/${group.slug}/all?create=post&newPostType=task`)
  await waitPastRootSessionLoading(page)
  const editor = editorOf(page)
  await editor.getByTestId('post-editor-title').fill(title)
  await editor.getByTestId('post-editor-submit').click()
  await expect(editor).toBeHidden(uiTimeout)

  const summary = page.getByTestId('task-activity-card')
  await expect(summary).toContainText(title, uiTimeout)
  await expect(page.getByTestId('post-card').filter({ hasText: title })).toHaveCount(0)
  await screenshot(page, 'issue-1770-r9-stream-summary')

  await page.reload()
  await waitPastRootSessionLoading(page)
  await expect(page.getByTestId('task-activity-card')).toContainText(title, uiTimeout)
  await expect(page.getByTestId('post-card').filter({ hasText: title })).toHaveCount(0)
})

test('the All Activity calendar shows every type of post with a date, tasks in the projects\' orange', async ({ page }) => {
  const group = await newGroup(page, 'calendar')
  const stamp = `${test.info().project.name} ${Date.now()}`
  // Today, so the phone's day view shows them too
  const at = hour => { const d = new Date(); d.setHours(hour, 0, 0, 0); return d.toISOString() }
  const titles = {
    event: `Cal event ${stamp}`,
    discussion: `Cal discussion ${stamp}`,
    task: `Cal task due ${stamp}`
  }
  await createPost(page, { type: 'event', title: titles.event, groupIds: [group.id], startTime: at(9), endTime: at(10), timezone: 'UTC' })
  await createPost(page, { type: 'discussion', title: titles.discussion, groupIds: [group.id], startTime: at(12), endTime: at(13) })
  // A task with only a due date (its end time)
  await createPost(page, { type: 'task', title: titles.task, groupIds: [group.id], endTime: at(15) })

  await page.goto(`/groups/${group.slug}/all?v=calendar`)
  await waitPastRootSessionLoading(page)
  if (isPhone()) {
    // A phone shows the day's posts as a list (today's), not the month's chips
    for (const title of Object.values(titles)) {
      await expect(page.getByText(title, { exact: true }).first()).toBeVisible(uiTimeout)
    }
    await screenshot(page, 'issue-1770-r9-calendar')
    return
  }
  for (const [type, title] of Object.entries(titles)) {
    const chip = page.locator(`[data-testid="calendar-event"][data-post-type="${type}"]:visible`).filter({ hasText: title }).first()
    await expect(chip).toBeVisible(uiTimeout)
  }
  const taskChip = page.locator('[data-testid="calendar-event"][data-post-type="task"]:visible').first()
  // The projects' colour: $color-projects-20 background, $color-projects-50 border
  await expect.poll(() => taskChip.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgba(252, 128, 0, 0.2)')
  await taskChip.scrollIntoViewIfNeeded()
  await screenshot(page, 'issue-1770-r9-calendar')
})
