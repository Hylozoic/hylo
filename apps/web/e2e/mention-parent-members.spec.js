/**
 * In an Open chat space, @mentions also suggest parent-group members who aren't in the space, and
 * sending the message adds them to it (issue #1852). A Restricted space suggests only its members.
 * Each run makes its own group, which the seeded `e2e.session-mutate` user joins from a session of
 * its own, so no seeded group or space changes.
 */
import { test, expect } from '@playwright/test'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

test.use({ storageState: 'e2e/.auth/session.json' })
test.describe.configure({ timeout: 240000 })

const uiTimeout = { timeout: 60000 }
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR
const MEMBER = 'E2E Session Mutate'
const MEMBER_LOGIN = { email: 'e2e.session-mutate@hylo.test', password: 'e2e-password-123' }
const LABEL = 'Not in this space'
const ACCESSIBILITY = { restricted: 1, open: 2 }

async function gql ({ request }, query, variables) {
  const res = await (await request.post('/noo/graphql', { data: { query, variables } })).json()
  expect(res.errors).toBeUndefined()
  return res.data
}

async function createSpace (page, parentGroupId, name, slug, accessibility) {
  const { createSpace: space } = await gql(page, `
    mutation ($parentGroupId: ID!, $name: String!, $slug: String, $accessibility: Int) {
      createSpace(parentGroupId: $parentGroupId, name: $name, slug: $slug, acceptedPostTypes: ["chat"], viewTypes: ["chat"], visibility: 2, accessibility: $accessibility) { id }
    }`, { parentGroupId, name, slug, accessibility })
  return space
}

async function spaceMemberNames (page, id) {
  const { group } = await gql(page, 'query ($id: ID) { group(id: $id) { members(first: 20) { items { name } } } }', { id })
  return group.members.items.map(person => person.name)
}

async function joinAsMember (browser, groupId) {
  // Empty storage state: without it the new context starts logged in as the main E2E user
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    storageState: { cookies: [], origins: [] }
  })
  await gql(context, 'mutation ($email: String, $password: String) { login(email: $email, password: $password) { error } }', MEMBER_LOGIN)
  await gql(context, 'mutation ($groupId: ID) { joinGroup(groupId: $groupId) { id } }', { groupId })
  await context.close()
}

async function typeMention (page, groupSlug, spaceSlug) {
  await page.goto(`/groups/${groupSlug}/spaces/${spaceSlug}/chat`)
  await waitPastRootSessionLoading(page)
  await expect(page.getByTestId('chat-send-button')).toBeVisible(uiTimeout)
  const editor = page.locator('.ProseMirror').last()
  await editor.click()
  await page.keyboard.type('Can you help, @E2E')
  return editor
}

test('mentioning a parent-group member in an Open chat space adds them to it', async ({ page, browser }) => {
  const project = test.info().project.name
  const suffix = `${project}-${Date.now()}`
  const { createGroup: group } = await gql(page, 'mutation ($data: GroupInput) { createGroup(data: $data) { id slug } }', {
    data: { name: `E2E Mentions ${project}`, slug: `e2e-mentions-${suffix}`, visibility: 1, accessibility: 2 }
  })

  try {
    await joinAsMember(browser, group.id)
    const open = await createSpace(page, group.id, 'Ask for help', 'open', ACCESSIBILITY.open)
    await createSpace(page, group.id, 'Request only', 'restricted', ACCESSIBILITY.restricted)

    await typeMention(page, group.slug, 'restricted')
    await expect(page.locator('.suggestion-list-item').first()).toBeVisible(uiTimeout)
    await expect(page.locator('.suggestion-list')).not.toContainText('Loading')
    await expect(page.locator('.suggestion-list')).not.toContainText(MEMBER)
    if (SCREENSHOT_DIR) await page.screenshot({ path: `${SCREENSHOT_DIR}/issue-1852-${project}-restricted.png` })

    const editor = await typeMention(page, group.slug, 'open')
    const suggestion = page.locator('.suggestion-list-item').filter({ hasText: MEMBER })
    await expect(suggestion).toContainText(LABEL, uiTimeout)
    await expect(page.locator('.suggestion-list-item').first()).not.toContainText(LABEL)
    // The list opens before results arrive, then moves so that all of it fits on screen
    await expect(suggestion).toBeInViewport({ ratio: 1, ...uiTimeout })
    if (SCREENSHOT_DIR) await page.screenshot({ path: `${SCREENSHOT_DIR}/issue-1852-${project}-open.png` })

    expect(await spaceMemberNames(page, open.id)).not.toContain(MEMBER)
    await suggestion.click()
    await expect(editor.locator('.mention')).toHaveText(MEMBER)
    await page.getByTestId('chat-send-button').click()
    await expect.poll(() => spaceMemberNames(page, open.id), uiTimeout).toContain(MEMBER)

    // Now a member, so no longer labelled
    await typeMention(page, group.slug, 'open')
    await expect(suggestion).toBeVisible(uiTimeout)
    await expect(suggestion).not.toContainText(LABEL)
    if (SCREENSHOT_DIR) await page.screenshot({ path: `${SCREENSHOT_DIR}/issue-1852-${project}-after.png` })
  } finally {
    await gql(page, 'mutation ($id: ID) { deleteGroup(id: $id) { success } }', { id: group.id })
  }
})
