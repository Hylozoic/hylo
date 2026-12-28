import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { holdToast } from './helpers/holdToast.js'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Tasks review round 6 (#1770): Undo after completing or reopening a task puts it back in the same
 * column and place on every board it is on, from the board and from the post. Each test uses
 * groups of its own (the e2e user administers them), so their tasks affect no other test.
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

async function openBoard (page, slug) {
  await page.goto(`/groups/${slug}/tasks`)
  await waitPastRootSessionLoading(page)
  const board = page.getByTestId('task-board')
  await expect(board).toBeVisible(uiTimeout)
  return board
}

const columnIn = board => name => board.locator(`[data-testid="task-column"][data-column-name="${name}"]`)

/** Which of these titles the cards in a column on screen show, top to bottom. */
const cardTitles = (column, titles) => column.getByTestId('task-card')
  .evaluateAll((cards, titles) => cards.map(card => titles.find(title => card.innerText.includes(title)) || card.innerText), titles)

/** Each column of a group's board as the server has it: name -> task ids, top to bottom. */
async function serverBoard (page, groupId) {
  const { group } = await graphql(page, 'query ($id: ID) { group(id: $id) { taskStatuses { name tasks(first: 50) { id } } } }', { id: groupId })
  return Object.fromEntries(group.taskStatuses.map(status => [status.name, status.tasks.map(task => task.id)]))
}

/**
 * Two boards with the same three tasks. On the first, the middle task is second in To do; on the
 * second it is at the top of In progress, above another task.
 */
async function twoBoards (page, name) {
  const first = await newGroup(page, `${name}-a`)
  const second = await newGroup(page, `${name}-b`)
  const stamp = `${test.info().project.name} ${Date.now()}`
  const titles = [`Above ${stamp}`, `Middle ${stamp}`, `Below ${stamp}`]
  const ids = []
  for (const title of titles) ids.push(await createTask(page, title, [first.id, second.id]))
  const { group } = await graphql(page, 'query ($id: ID) { group(id: $id) { taskStatuses { id name } } }', { id: second.id })
  const doing = group.taskStatuses.find(status => status.name === 'In progress')
  const move = (postId, index) => graphql(page, `mutation ($postId: ID, $groupId: ID, $taskStatusId: ID, $index: Int) {
    moveTask(postId: $postId, groupId: $groupId, taskStatusId: $taskStatusId, index: $index) { id }
  }`, { postId, groupId: second.id, taskStatusId: doing.id, index })
  await move(ids[2])
  await move(ids[1], 0)
  return { first, second, titles, ids }
}

test('Undo on the board puts a completed task back in its column and place on every board, also after a reload', async ({ page }) => {
  const { first, second, titles, ids } = await twoBoards(page, 'undo-board')
  const boardsBefore = [await serverBoard(page, first.id), await serverBoard(page, second.id)]
  expect(boardsBefore[0]['To do']).toEqual(ids)
  expect(boardsBefore[1]['In progress']).toEqual([ids[1], ids[2]])

  let board = await openBoard(page, first.slug)
  const todo = columnIn(board)('To do')
  await expect.poll(() => cardTitles(todo, titles), uiTimeout).toEqual(titles)
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: `Marked "${titles[1]}"` })

  // Completed with the card's check: it goes to the done column on both boards
  await holdToast(toast, () => todo.getByTestId('task-card').filter({ hasText: titles[1] }).getByTestId('task-card-done-toggle').click())
  await expect(toast).toContainText(`Marked "${titles[1]}" as done`, uiTimeout)
  await expect(columnIn(board)('Complete').getByTestId('task-card').filter({ hasText: titles[1] })).toBeVisible(uiTimeout)
  await expect.poll(async () => (await serverBoard(page, second.id)).Complete, uiTimeout).toEqual([ids[1]])

  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => cardTitles(todo, titles), uiTimeout).toEqual(titles)
  await screenshot(page, 'issue-1770-r6-undo-board')
  await expect.poll(async () => [await serverBoard(page, first.id), await serverBoard(page, second.id)], uiTimeout).toEqual(boardsBefore)

  board = await openBoard(page, first.slug)
  await expect.poll(() => cardTitles(columnIn(board)('To do'), titles), uiTimeout).toEqual(titles)
  board = await openBoard(page, second.slug)
  await expect.poll(() => cardTitles(columnIn(board)('In progress'), titles), uiTimeout).toEqual([titles[1], titles[2]])
})

test('Undo from the post puts a completed task back in its column and place on every board', async ({ page }) => {
  const { first, second, titles, ids } = await twoBoards(page, 'undo-post')
  const boardsBefore = [await serverBoard(page, first.id), await serverBoard(page, second.id)]
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: `Marked "${titles[1]}"` })

  await page.goto(`/groups/${first.slug}/tasks/post/${ids[1]}`)
  await waitPastRootSessionLoading(page)
  const stillOpen = page.locator('.PostCompletion').getByRole('switch')
  await expect(stillOpen).toBeVisible(uiTimeout)
  await holdToast(toast, () => stillOpen.click())
  await expect(toast).toContainText(`Marked "${titles[1]}" as done`, uiTimeout)
  await expect.poll(async () => (await serverBoard(page, first.id)).Complete, uiTimeout).toEqual([ids[1]])
  await screenshot(page, 'issue-1770-r6-undo-post')

  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(async () => [await serverBoard(page, first.id), await serverBoard(page, second.id)], uiTimeout).toEqual(boardsBefore)
  const { post } = await graphql(page, 'query ($id: ID) { post(id: $id) { fulfilledAt } }', { id: ids[1] })
  expect(post.fulfilledAt).toBe(null)

  const board = await openBoard(page, first.slug)
  await expect.poll(() => cardTitles(columnIn(board)('To do'), titles), uiTimeout).toEqual(titles)
})
