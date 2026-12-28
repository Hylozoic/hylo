/**
 * In an Open chat space, @mentions also suggest parent-group members who aren't in the space
 * (issue #1852). Mentioning one doesn't add them: they get a notification that opens the space's
 * join page, and joining opens the message. A Restricted space suggests only its members.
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

async function openMemberPage (browser) {
  // Empty storage state: without it the new context starts logged in as the main E2E user
  const context = await browser.newContext({
    ...test.info().project.use,
    storageState: { cookies: [], origins: [] }
  })
  await gql(context, 'mutation ($email: String, $password: String) { login(email: $email, password: $password) { error } }', MEMBER_LOGIN)
  const page = await context.newPage()
  page.setDefaultTimeout(uiTimeout.timeout)
  return page
}

async function openNotifications (page) {
  const bell = page.locator('[data-tour="activity"]')
  const menuToggle = page.getByTestId('view-header-nav-toggle').filter({ visible: true }).first()
  await expect(bell.or(menuToggle).filter({ visible: true }).first()).toBeVisible(uiTimeout)
  if (!await bell.isVisible() || test.info().project.name === 'mobile-chrome') await menuToggle.click()
  await bell.click()
  await expect(page.locator('#notifications-scroll-list')).toBeVisible(uiTimeout)
  return page.locator('#notifications-scroll-list li')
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

test('mentioning a parent-group member in an Open chat space notifies them without adding them', async ({ page, browser }) => {
  const project = test.info().project.name
  const suffix = `${project}-${Date.now()}`
  const { createGroup: group } = await gql(page, 'mutation ($data: GroupInput) { createGroup(data: $data) { id slug } }', {
    data: { name: `E2E Mentions ${project}`, slug: `e2e-mentions-${suffix}`, visibility: 1, accessibility: 2 }
  })

  const memberPage = await openMemberPage(browser)

  try {
    await gql(memberPage, 'mutation ($groupId: ID) { joinGroup(groupId: $groupId) { id } }', { groupId: group.id })
    const open = await createSpace(page, group.id, 'Ask for help', 'open', ACCESSIBILITY.open)
    await createSpace(page, group.id, 'Request only', 'restricted', ACCESSIBILITY.restricted)

    await typeMention(page, group.slug, 'restricted')
    await expect(page.locator('.suggestion-list-item').first()).toBeVisible(uiTimeout)
    await expect(page.locator('.suggestion-list')).not.toContainText('Loading', uiTimeout)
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
    await expect(page.locator('.mention').filter({ hasText: MEMBER, visible: true }).first()).toBeVisible(uiTimeout)
    await expect(editor.locator('.mention')).toHaveCount(0, uiTimeout)
    expect(await spaceMemberNames(page, open.id)).not.toContain(MEMBER)

    // Notifications for a new chat are made by a background worker, which isn't running here.
    // A mention added in an edit, or made in a comment, is notified within the request.
    const { me: { id: memberId } } = await gql(memberPage, '{ me { id } }')
    const mentionHtml = `<span class="mention" data-type="mention" data-id="${memberId}" data-label="${MEMBER}">${MEMBER}</span>`
    const message = `Can you help with the garden, ${mentionHtml}?`
    const data = details => ({ type: 'chat', details, groupIds: [open.id] })
    const { createPost: post } = await gql(page, 'mutation ($data: PostInput) { createPost(data: $data) { id } }', { data: data('<p>Can you help?</p>') })
    await gql(page, 'mutation ($id: ID, $data: PostInput) { updatePost(id: $id, data: $data) { id } }', { id: post.id, data: data(`<p>${message}</p>`) })
    await gql(page, 'mutation ($data: CommentInput) { createComment(data: $data) { id } }', { data: { postId: post.id, text: `<p>Bring a spade, ${mentionHtml}</p>` } })
    expect(await spaceMemberNames(page, open.id)).not.toContain(MEMBER)
    expect((await gql(memberPage, 'query ($id: ID) { post(id: $id) { id } }', { id: post.id })).post).toBeNull()

    const spacePath = `/groups/${group.slug}/spaces/open`
    const joinButton = memberPage.getByRole('button', { name: 'Join Space' })

    // A link through the map would open the post pane over the join page
    await memberPage.goto(`${spacePath}/map/post/${post.id}`)
    await expect(memberPage).toHaveURL(new RegExp(`${spacePath}/post/${post.id}$`), uiTimeout)
    await expect(joinButton).toBeVisible(uiTimeout)

    await memberPage.goto(`/groups/${group.slug}/about`)
    await waitPastRootSessionLoading(memberPage)
    // The parent group's welcome, shown to new members
    await memberPage.getByRole('button', { name: 'Jump in!' }).click()
    let notifications = await openNotifications(memberPage)
    await expect(notifications.nth(0)).toContainText('mentioned you in a comment', uiTimeout)
    await expect(notifications.nth(0)).toContainText('Bring a spade')
    await expect(notifications.nth(1)).toContainText('mentioned you')
    await expect(notifications.nth(1)).toContainText('Can you help with the garden')
    if (SCREENSHOT_DIR) await memberPage.screenshot({ animations: 'disabled', path: `${SCREENSHOT_DIR}/issue-1852-${project}-notification.png` })

    await notifications.nth(0).click()
    await expect(memberPage).toHaveURL(new RegExp(`${spacePath}/chat/post/${post.id}`), uiTimeout)
    await expect(joinButton).toBeVisible(uiTimeout)

    notifications = await openNotifications(memberPage)
    await notifications.nth(1).click()
    await expect(memberPage).toHaveURL(new RegExp(`${spacePath}/chat\\?postId=${post.id}`), uiTimeout)
    await expect(joinButton).toBeVisible(uiTimeout)
    await expect(memberPage.locator('#notifications-scroll-list')).toBeHidden(uiTimeout)
    if (SCREENSHOT_DIR) await memberPage.screenshot({ animations: 'disabled', path: `${SCREENSHOT_DIR}/issue-1852-${project}-join.png` })

    await joinButton.click()
    await expect(memberPage.locator('#center-column').getByText('Can you help with the garden')).toBeInViewport(uiTimeout)
    await expect(memberPage).toHaveURL(new RegExp(`${spacePath}/chat`))
    if (SCREENSHOT_DIR) await memberPage.screenshot({ animations: 'disabled', path: `${SCREENSHOT_DIR}/issue-1852-${project}-joined.png` })
    expect(await spaceMemberNames(page, open.id)).toContain(MEMBER)

    // Now a member, so no longer labelled
    await typeMention(page, group.slug, 'open')
    await expect(suggestion).toBeVisible(uiTimeout)
    await expect(suggestion).not.toContainText(LABEL)
  } finally {
    await memberPage.context().close()
    await gql(page, 'mutation ($id: ID) { deleteGroup(id: $id) { success } }', { id: group.id })
  }
})
