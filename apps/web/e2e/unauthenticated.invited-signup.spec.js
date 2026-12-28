/**
 * Invited people see the group first and sign up in fewer steps (#1891): invitation links open
 * the group's About page signed out, signing up from there skips the welcome photo and location
 * steps and comes back to join, and both are asked for once after the first post.
 *
 * Each test makes its own groups and inviter, so no other spec shares them.
 */
import { test, expect } from '@playwright/test'
import { spawnSync } from 'child_process'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'
import { ensureHyloCookieConsent } from './helpers/sessionAuth.js'

test.describe.configure({ timeout: 240000 })

const uiTimeout = { timeout: 60000 }
const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')
const HIDDEN = 0
const PUBLIC = 2
const CLOSED = 0
const INVITER_NAME = 'Maya Fields'
const INVITER_AVATAR = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path fill="#2a7f62" d="M0 0h9v9H0z"/><circle cx="4.5" cy="4.5" r="2" fill="#fff"/></svg>').toString('base64')}`

function sql (query) {
  const url = new URL(process.env.E2E_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5432/hylo_e2e_test')
  if (!/test/i.test(url.pathname)) throw new Error(`Refusing to use non-test database ${url.pathname}`)
  const result = spawnSync('psql', [url.toString(), '-v', 'ON_ERROR_STOP=1', '-qtAc', query], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr}`)
  return result.stdout.trim()
}

/** A group with a member who sent one email invitation, and an invite link. */
function createInvitedGroup ({ visibility = HIDDEN, name = 'Riverside Growers' } = {}) {
  const info = test.info()
  const id = `${info.project.name}-${info.workerIndex}-${Date.now()}`
  const slug = `e2e-invited-${id}`
  const code = `code-${id}`
  const token = `token-${id}`
  const email = `e2e-invited-${id}@hylo.test`
  const inviterId = sql(`insert into users (email, name, avatar_url, active, email_validated, created_at, updated_at, settings)
    values ('e2e-inviter-${id}@hylo.test', '${INVITER_NAME}', '${INVITER_AVATAR}', true, true, now(), now(), '{}') returning id`)
  const groupId = sql(`insert into groups (active, created_at, updated_at, name, slug, purpose, description, visibility, accessibility, created_by_id, settings, num_members, access_code, home_route)
    values (true, now(), now(), '${name}', '${slug}', 'We grow food together along the river.', 'A neighborhood garden with weekly work days, shared tools and a seed library.', ${visibility}, ${CLOSED}, ${inviterId}, '{}', 1, '${code}', '/all') returning id`)
  sql(`insert into group_views (group_id, type, "order", created_at, updated_at) values (${groupId}, 'all', 0, now(), now())`)
  sql(`insert into group_memberships (group_id, user_id, active, created_at, updated_at, settings) values (${groupId}, ${inviterId}, true, now(), now(), '{"sendPushNotifications": true}')`)
  sql(`insert into group_invites (created_at, invited_by_id, token, email, group_id) values (now(), ${inviterId}, '${token}', '${email}', ${groupId})`)
  return { groupId, inviterId, name, slug, code, token, email }
}

const shot = (page, name) => page.screenshot({
  path: path.join(screenshotDir, `issue-1891-${name}-${test.info().project.name.startsWith('mobile') ? 'phone' : 'desktop'}.png`)
})

const prompt = page => page.getByTestId('signed-out-join-prompt')

async function expectAboutPage (page, { slug, name }, search) {
  await expect(page).toHaveURL(url => url.pathname === `/groups/${slug}/about` && url.search === search, uiTimeout)
  await expect(page.getByRole('heading', { name: /Privacy settings/i })).toBeVisible(uiTimeout)
  await expect(prompt(page)).toContainText(`Sign up to join ${name}`, uiTimeout)
}

/** Signs up from the invitation. The form already has the invited address. */
async function signUp (page, { email }) {
  await prompt(page).getByRole('link', { name: /Sign up to join/ }).click()
  await expect(page).toHaveURL(/\/signup$/, uiTimeout)
  await expect(page.locator('#email')).toHaveValue(email, uiTimeout)
  await page.getByRole('button', { name: 'Create account' }).click()

  await expect(page).toHaveURL(/\/signup\/verify-email/, uiTimeout)
  let code = ''
  await expect.poll(() => {
    code = sql(`select code from user_verification_codes where email = '${email}' order by created_at desc limit 1`)
    return code
  }, uiTimeout).toMatch(/^\d{6}$/)
  await page.keyboard.type(code)

  await expect(page).toHaveURL(/\/signup\/agreements/, uiTimeout)
  await page.locator('#accept-agreements').click()
  await page.getByRole('button', { name: 'Continue' }).click()

  await expect(page).toHaveURL(/\/signup\/finish/, uiTimeout)
  await page.locator('#name').fill('Noor Newcomer')
  await page.locator('#password').fill('e2e-invited-pw')
  await page.locator('#passwordConfirmation').fill('e2e-invited-pw')
  await page.getByRole('button', { name: 'Jump in to Hylo!' }).click()
}

async function createDiscussion (page, slug, title) {
  await page.goto(`/groups/${slug}/all?create=post&newPostType=discussion`)
  await waitPastRootSessionLoading(page)
  const titleInput = page.getByTestId('post-editor-title')
  await expect(titleInput).toBeVisible(uiTimeout)
  await titleInput.fill(title)
  await page.getByTestId('post-editor-submit').click()
  await expect(page.getByTestId('post-editor')).toHaveCount(0, uiTimeout)
}

test.beforeEach(async ({ context, page }) => {
  await context.clearCookies()
  await page.goto('about:blank')
  await ensureHyloCookieConsent(page)
})

test('an email invitation: About page, short signup, join, then one question after the first post', async ({ page }) => {
  const group = createInvitedGroup()
  await page.goto(`/h/use-invitation?token=${group.token}&email=${encodeURIComponent(group.email)}`)
  await waitPastRootSessionLoading(page)
  await expectAboutPage(page, group, `?token=${group.token}`)
  await expect(page.getByTestId('invitation-notice')).toHaveText(`${INVITER_NAME} invited you`, uiTimeout)
  await shot(page, 'email-invitation')

  const welcomeSteps = []
  page.on('framenavigated', frame => { if (/\/welcome\/(upload-photo|add-location)/.test(frame.url())) welcomeSteps.push(frame.url()) })
  await signUp(page, group)

  // Back at the join screen, without the photo and location steps
  const joinButton = page.locator('.JoinSection-JoinButton')
  await expect(joinButton).toBeVisible(uiTimeout)
  await expect(page).toHaveURL(url => url.pathname === `/groups/${group.slug}/about` && url.search === `?token=${group.token}`)
  expect(welcomeSteps).toEqual([])
  await joinButton.click()
  await expect(page).not.toHaveURL(/\/about/, uiTimeout)

  const memberId = sql(`select id from users where email = '${group.email}'`)
  expect(sql(`select active from group_memberships where user_id = ${memberId} and group_id = ${group.groupId}`)).toBe('t')
  expect(sql(`select settings->>'signup_in_progress' || ' ' || (settings->>'profile_nudge') from users where id = ${memberId}`)).toBe('false pending')
  const notices = () => sql(`select count(*) from activities where reader_id = ${group.inviterId} and actor_id = ${memberId} and meta->'reasons' ? 'invitationAccepted'`)
  await expect.poll(notices, uiTimeout).toBe('1')

  // The group's own welcome covers the page until it is answered
  await page.getByTestId('group-welcome-modal').getByRole('button', { name: 'Jump in!' }).click()
  await expect(page.getByTestId('group-welcome-modal')).toHaveCount(0, uiTimeout)

  const nudge = page.getByTestId('profile-nudge')
  await expect(nudge).toHaveCount(0)
  await createDiscussion(page, group.slug, 'Hello from the new neighbor')
  await expect(nudge).toBeVisible(uiTimeout)
  await expect(nudge.getByPlaceholder('Where do you call home?')).toBeVisible()
  await expect.poll(() => nudge.evaluate(el => el.getAnimations().filter(a => a.playState === 'running').length)).toBe(0)
  await shot(page, 'photo-and-location')
  await nudge.getByTestId('profile-nudge-not-now').click()
  await expect(nudge).toHaveCount(0)
  await expect.poll(() => sql(`select settings->>'profile_nudge' from users where id = ${memberId}`), uiTimeout).toBe('dismissed')

  await createDiscussion(page, group.slug, 'Another post')
  await page.waitForTimeout(2500) // longer than the dialog waits before it opens
  await expect(nudge).toHaveCount(0)
})

test('an invite link to a hidden group opens its About page and names nobody', async ({ page }) => {
  const group = createInvitedGroup()
  await page.goto(`/groups/${group.slug}/join/${group.code}`)
  await waitPastRootSessionLoading(page)
  await expectAboutPage(page, group, `?accessCode=${group.code}`)
  await expect(page.getByTestId('invitation-notice')).toHaveText(`You're invited to join ${group.name}`, uiTimeout)
  await expect(prompt(page)).not.toContainText(INVITER_NAME)
  const logIn = prompt(page).getByRole('link', { name: 'Log in' })
  await expect(logIn).toHaveAttribute('href', `/login?returnToUrl=${encodeURIComponent(`/groups/${group.slug}/about?accessCode=${group.code}`)}`)
  await shot(page, 'invite-link-hidden-group')
})

test('a public group without an invitation offers Sign up and Log in', async ({ page }) => {
  const group = createInvitedGroup({ visibility: PUBLIC })
  await page.goto(`/groups/${group.slug}/about`)
  await waitPastRootSessionLoading(page)
  await expectAboutPage(page, group, '')
  await expect(page.getByTestId('invitation-notice')).toHaveCount(0)
  await shot(page, 'no-invitation')
})

test('a used, expired, made-up or other group\'s invitation does not open a hidden group', async ({ page }) => {
  const hidden = createInvitedGroup()
  const other = createInvitedGroup({ name: 'Other Growers' })
  sql(`update group_invites set used_by_id = ${hidden.inviterId}, used_at = now() where token = '${hidden.token}'`)
  sql(`insert into group_invites (created_at, invited_by_id, token, email, group_id, expired_by_id, expired_at) values (now(), ${hidden.inviterId}, '${hidden.token}-expired', '${hidden.email}', ${hidden.groupId}, ${hidden.inviterId}, now())`)
  for (const search of [`token=${hidden.token}`, `token=${hidden.token}-expired`, 'token=made-up', `token=${other.token}`, `accessCode=${other.code}`]) {
    await page.goto(`/groups/${hidden.slug}/about?${search}`)
    await waitPastRootSessionLoading(page)
    await expect(page, search).toHaveURL(/\/login/, uiTimeout)
    await expect(page.getByText(hidden.name)).toHaveCount(0)
  }
  await page.goto(`/h/use-invitation?token=${hidden.token}`)
  await expect(page).toHaveURL(/\/signup\?error=invite-expired/, uiTimeout)
})

test('the usual welcome steps show when finishing the invited signup fails', async ({ page }) => {
  const group = createInvitedGroup()
  await page.route('**/noo/graphql', route => (route.request().postData() || '').includes('"profileNudge":"pending"')
    ? route.fulfill({ status: 500, body: 'unavailable' })
    : route.fallback())
  await page.goto(`/h/use-invitation?token=${group.token}`)
  await waitPastRootSessionLoading(page)
  await expectAboutPage(page, group, `?token=${group.token}`)
  await signUp(page, group)
  await expect(page).toHaveURL(/\/welcome\/upload-photo/, uiTimeout)
})

test('the invitation in Spanish', async ({ page }) => {
  const group = createInvitedGroup({ name: 'Huerta del Río' })
  await page.addInitScript(() => {
    window.localStorage.setItem('hylo-i18n-lng', 'es')
    document.cookie = 'hylo-i18n-lng=es; path=/'
  })
  await page.goto(`/h/use-invitation?token=${group.token}`)
  await waitPastRootSessionLoading(page)
  await expect(prompt(page)).toContainText('Regístrate para unirte a Huerta del Río', uiTimeout)
  await expect(page.getByTestId('invitation-notice')).toHaveText(`${INVITER_NAME} te invitó`)
  await shot(page, 'spanish')
})
