/**
 * #1603: group and space descriptions are edited with the rich text editor (on the About page,
 * in group settings and in space settings) and saved as sanitized HTML. Descriptions saved as
 * plain text before that still show their paragraphs. Each test uses a group of its own.
 */
import { test, expect } from '@playwright/test'
import { randomUUID } from 'crypto'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

test.use({ storageState: 'e2e/.auth/session.json' })
test.describe.configure({ timeout: 240000 })

const uiTimeout = { timeout: 60000 }
const LEGACY = 'First paragraph.\n\nSecond paragraph\nwith a line of its own.'

async function graphql (page, query, variables) {
  const res = await page.request.post('/noo/graphql', { data: { query, variables } })
  const json = await res.json()
  if (json.errors) throw new Error(JSON.stringify(json.errors))
  return json.data
}

async function newGroup (page, description) {
  const slug = `e2e-description-${randomUUID().slice(0, 13)}`
  const { createGroup } = await graphql(page, 'mutation ($data: GroupInput) { createGroup(data: $data) { id } }', {
    data: { name: `Description ${slug}`, slug, description, visibility: 1, accessibility: 1 }
  })
  return { id: createGroup.id, slug }
}

const savedDescription = async (page, id) =>
  (await graphql(page, 'query ($id: ID) { group(id: $id) { description } }', { id })).group.description

const saved = page => page.waitForResponse(res =>
  /updateGroupSettings|updateSpace/.test(res.request().postData() || '') && res.ok(), uiTimeout)

const descriptionCard = page =>
  page.locator('section').filter({ has: page.getByRole('heading', { name: 'Description', exact: true }) })

async function openAbout (page, path) {
  await page.goto(path)
  await waitPastRootSessionLoading(page)
  await expect(descriptionCard(page)).toBeVisible(uiTimeout)
  return descriptionCard(page)
}

/** Replaces the editor's text with a heading and a paragraph that has a bold word. */
async function typeFormatted (page, editor) {
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('## Who we are')
  await page.keyboard.press('Enter')
  await page.keyboard.type('We are ')
  await page.keyboard.press('ControlOrMeta+b')
  await page.keyboard.type('open')
  await page.keyboard.press('ControlOrMeta+b')
  await page.keyboard.type(' to all.')
}

const FORMATTED = '<h2>Who we are</h2><p>We are <strong>open</strong> to all.</p>'

async function expectFormatted (container) {
  await expect(container.locator('h2', { hasText: 'Who we are' })).toBeVisible(uiTimeout)
  await expect(container.locator('strong', { hasText: 'open' })).toBeVisible()
}

test('About page: edit a plain-text description inline, cancel, save, reload and clear it', async ({ page }) => {
  const group = await newGroup(page, LEGACY)
  let card = await openAbout(page, `/groups/${group.slug}/about`)
  await expect(card.locator('p')).toHaveCount(2, uiTimeout)
  await expect(card.locator('p').nth(1).locator('br')).toHaveCount(1)

  // The editor opens on the same paragraphs, and Cancel leaves them alone
  const editor = card.locator('.ProseMirror')
  await card.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(editor.locator('p')).toHaveCount(2, uiTimeout)
  await typeFormatted(page, editor)
  await card.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(editor).toHaveCount(0)
  await expect(card.locator('p').first()).toHaveText('First paragraph.')

  await card.getByRole('button', { name: 'Edit', exact: true }).click()
  await typeFormatted(page, editor)
  await Promise.all([saved(page), card.getByRole('button', { name: 'Save', exact: true }).click()])
  await expect(editor).toHaveCount(0, uiTimeout)
  await expectFormatted(card)
  expect(await savedDescription(page, group.id)).toBe(FORMATTED)

  card = await openAbout(page, `/groups/${group.slug}/about`)
  await expectFormatted(card)

  await card.getByRole('button', { name: 'Edit', exact: true }).click()
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await Promise.all([saved(page), card.getByRole('button', { name: 'Save', exact: true }).click()])
  expect(await savedDescription(page, group.id)).toBe('')
})

test('Group settings: a formatted description saves with the other fields and can be cleared', async ({ page }) => {
  const group = await newGroup(page, LEGACY)
  await page.goto(`/groups/${group.slug}/settings/details`)
  await waitPastRootSessionLoading(page)
  // The form resets to the stored values whenever its own query lands, so let the page settle before typing
  await page.waitForLoadState('networkidle')
  const editor = page.locator('.ProseMirror')
  await expect(editor.locator('p')).toHaveCount(2, uiTimeout)

  // A field changed before the description must survive the editor's updates
  await page.locator('#nameField').fill('Renamed group')
  await typeFormatted(page, editor)
  await Promise.all([saved(page), page.getByText('Save Changes', { exact: true }).click()])
  expect(await savedDescription(page, group.id)).toBe(FORMATTED)

  await page.reload()
  await waitPastRootSessionLoading(page)
  await expect(page.locator('#nameField')).toHaveValue('Renamed group', uiTimeout)
  await expectFormatted(editor)

  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await Promise.all([saved(page), page.getByText('Save Changes', { exact: true }).click()])
  expect(await savedDescription(page, group.id)).toBe('')
})

test('Space settings: a formatted description saves and shows on the space\'s About', async ({ page }) => {
  const group = await newGroup(page)
  const { createSpace } = await graphql(page,
    'mutation ($parentGroupId: ID!, $name: String!, $slug: String, $description: String) { createSpace(parentGroupId: $parentGroupId, name: $name, slug: $slug, description: $description) { id } }',
    { parentGroupId: group.id, name: 'Described space', slug: 'described', description: LEGACY })

  let card = await openAbout(page, `/groups/${group.slug}/spaces/described/about`)
  await expect(card.locator('p')).toHaveCount(2, uiTimeout)
  // The tab, not the settings buttons in the menus
  await page.locator('div.sticky').getByRole('button', { name: 'Settings', exact: true }).click()
  const editor = page.locator('.ProseMirror').first()
  await expect(editor.locator('p')).toHaveCount(2, uiTimeout)
  await typeFormatted(page, editor)
  await Promise.all([saved(page), page.getByRole('button', { name: 'Publish', exact: true }).click()])
  expect(await savedDescription(page, createSpace.id)).toBe(FORMATTED)

  card = await openAbout(page, `/groups/${group.slug}/spaces/described/about`)
  await expectFormatted(card)
})

test('scripts and event handlers in a description are stripped', async ({ page }) => {
  const group = await newGroup(page)
  await graphql(page, 'mutation ($id: ID, $changes: GroupInput) { updateGroupSettings(id: $id, changes: $changes) { id } }', {
    id: group.id,
    changes: { description: '<p>Safe text<script>window.pwned = 1</script></p><img src="x" onerror="window.pwned = 1"><p><a href="javascript:window.pwned=1">link</a></p>' }
  })
  expect(await savedDescription(page, group.id)).toBe('<p>Safe text</p><img src="x"/><p><a>link</a></p>')

  const card = await openAbout(page, `/groups/${group.slug}/about`)
  await expect(card).toContainText('Safe text', uiTimeout)
  await expect(card.locator('img')).toHaveCount(1)
  expect(await page.evaluate(() => window.pwned)).toBeUndefined()
})
