import { test, expect } from '@playwright/test'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'
import { ensureHyloCookieConsent } from './helpers/sessionAuth.js'

/**
 * A steward removes a member and blocks them from rejoining, then unblocks them (issue #1890).
 * Each project makes its own group, so the chromium and mobile-chrome runs don't share one.
 * The blocked person is `e2e.track-viewer`, logged in to a second browser context.
 */

test.describe.configure({ timeout: 480000 })

const uiTimeout = { timeout: 60000 }
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR
const MEMBER_EMAIL = 'e2e.track-viewer@hylo.test'
const MEMBER_NAME = 'E2E Track Viewer'
const PASSWORD = 'e2e-password-123'
const REFUSAL = "You can't join this group."

async function gql (page, query, variables) {
  const res = await page.request.post('/noo/graphql', { data: { query, variables } })
  const { data, errors } = await res.json()
  expect(errors).toBeUndefined()
  return data
}

async function open (page, path) {
  await page.goto(path)
  await waitPastRootSessionLoading(page)
}

test('a removed and blocked member cannot rejoin until a steward unblocks them', async ({ page, browser }) => {
  const project = test.info().project.name
  const shot = (target, name) => SCREENSHOT_DIR &&
    target.screenshot({ animations: 'disabled', path: `${SCREENSHOT_DIR}/issue-1890-${name}-${project}.png` })
  const name = `E2E Block ${project}`
  const slug = `e2e-block-${project}-${Date.now()}`

  const { createGroup: group } = await gql(page,
    'mutation ($data: GroupInput) { createGroup(data: $data) { id } }',
    { data: { name, slug, accessibility: 2, visibility: 2 } })

  const memberContext = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    viewport: page.viewportSize(),
    storageState: { cookies: [], origins: [] }
  })
  try {
    const member = await memberContext.newPage()
    await ensureHyloCookieConsent(member)
    const { login } = await gql(member,
      'mutation ($email: String, $password: String) { login(email: $email, password: $password) { error } }',
      { email: MEMBER_EMAIL, password: PASSWORD })
    expect(login.error).toBeNull()
    await gql(member, 'mutation ($id: ID) { joinGroup(groupId: $id) { id } }', { id: group.id })

    await test.step('remove and block', async () => {
      await open(page, `/groups/${slug}/members`)
      const card = page.getByTestId('member-card').filter({ hasText: MEMBER_NAME })
      await card.getByTestId('dropdown-toggle').click(uiTimeout)
      await card.getByText('Remove member from group').click()
      const dialog = page.getByRole('dialog')
      const box = dialog.getByRole('checkbox', { name: /Also block from rejoining/ })
      await expect(box).not.toBeChecked()
      await box.click()
      await shot(page, 'dialog')
      await dialog.getByRole('button', { name: 'Remove', exact: true }).click()

      const blocked = page.getByTestId('blocked-members')
      await blocked.getByText('Blocked (1)').click(uiTimeout)
      await expect(blocked.getByText(MEMBER_NAME)).toBeVisible()
      await expect(blocked.getByText(/Blocked by E2E User on/)).toBeVisible()
      await expect(card).toHaveCount(0)
      await shot(page, 'blocked-list')
    })

    const joinButton = member.getByRole('button', { name: `Join ${name}` })

    await test.step('an open join is refused', async () => {
      await open(member, `/groups/${slug}/about`)
      await joinButton.click(uiTimeout)
      await expect(member.getByText(REFUSAL)).toBeVisible(uiTimeout)
      await shot(member, 'open-join-refused')
    })

    await test.step('an invite link is refused', async () => {
      await gql(page, 'mutation ($id: ID, $changes: GroupInput) { updateGroupSettings(id: $id, changes: $changes) { id } }',
        { id: group.id, changes: { accessibility: 1 } })
      const accessCode = `b${Date.now()}`.slice(-10)
      await gql(page,
        'mutation ($id: ID!, $data: GroupInviteLinkInput!) { createGroupInviteLink(groupId: $id, data: $data) { id } }',
        { id: group.id, data: { accessCode, grantAccess: true } })
      await open(member, `/groups/${slug}/join/${accessCode}`)
      await joinButton.click(uiTimeout)
      await expect(member.getByText(REFUSAL)).toBeVisible(uiTimeout)
      await shot(member, 'invite-link-refused')
    })

    await test.step('unblocking lets them join again', async () => {
      const blocked = page.getByTestId('blocked-members')
      await blocked.getByRole('button', { name: `Unblock ${MEMBER_NAME}` }).click()
      await expect(blocked).toHaveCount(0)
      await shot(page, 'unblocked')
      await joinButton.click()
      await expect(member).toHaveURL(url => !url.pathname.includes('/about'), uiTimeout)
      const { group: joined } = await gql(page, 'query ($id: ID) { group(id: $id) { memberCount } }', { id: group.id })
      expect(joined.memberCount).toBe(2)
    })
    await gql(member, 'mutation ($id: ID) { leaveGroup(id: $id) }', { id: group.id })
  } finally {
    await memberContext.close()
  }
})
