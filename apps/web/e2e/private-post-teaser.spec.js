/**
 * #1881: a signed-out visitor who opens a post they can't see gets a page that explains it,
 * instead of the bare login form. The page names the group only when it is Public.
 *
 * The signed-in `request` creates the members-only posts (the seeded ones are public) and a
 * fresh signed-out browser context opens them.
 */
import { test, expect } from '@playwright/test'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'
import { ensureHyloCookieConsent } from './helpers/sessionAuth.js'
import { PUBLIC_GROUP_SLUG, PRIVATE_GROUP_SLUG } from './helpers/invitationLinksSeed.js'

const uiTimeout = { timeout: 60000 }
const returnTo = path => `?returnToUrl=${encodeURIComponent(path)}`

test.describe.configure({ timeout: 240000 })

let createdPostIds = []

async function graphql (request, query, variables) {
  const response = await request.post('/noo/graphql', { data: { query, variables } })
  const body = await response.json()
  expect(body.errors, JSON.stringify(body.errors)).toBeUndefined()
  return body.data
}

async function createMembersOnlyPost (request, groupSlug, title) {
  const { group } = await graphql(request, 'query ($slug: String) { group(slug: $slug) { id } }', { slug: groupSlug })
  const { createPost } = await graphql(request,
    'mutation ($data: PostInput) { createPost(data: $data) { id } }',
    { data: { type: 'discussion', title, details: '<p>Members only details</p>', groupIds: [group.id], isPublic: false } }
  )
  createdPostIds.push(createPost.id)
  return createPost.id
}

async function openSignedOut (browser, path) {
  // browser.newContext doesn't inherit the project's `use` options
  const context = await browser.newContext({ ...test.info().project.use, storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await ensureHyloCookieConsent(page)
  await page.goto(path)
  await waitPastRootSessionLoading(page)
  return { context, page }
}

/** The address sent with the verification email is where the new person ends up. */
async function expectSignupToReturnTo (page, path) {
  await expect(page).toHaveURL(/\/signup$/, uiTimeout)
  await page.locator('#email').fill(`e2e-teaser-${test.info().project.name}-${Date.now()}@hylo.test`)
  const sendRequest = page.waitForRequest(req => (req.postData() || '').includes('SendEmailVerification'))
  await page.getByRole('button', { name: 'Create account' }).click()
  expect((await sendRequest).postDataJSON().variables.returnToUrl).toBe(path)
}

test.afterEach(async ({ request }) => {
  for (const id of createdPostIds) await graphql(request, 'mutation ($id: ID) { deletePost(id: $id) { success } }', { id })
  createdPostIds = []
})

test('a post in a private group does not name the group, and logging in returns to the post', async ({ browser, request }) => {
  const title = `E2E teaser hidden ${Date.now()}`
  const postId = await createMembersOnlyPost(request, PRIVATE_GROUP_SLUG, title)
  const { context, page } = await openSignedOut(browser, `/post/${postId}`)

  await expect(page.getByRole('heading', { name: 'This post is in a private group' })).toBeVisible(uiTimeout)
  await expect(page).toHaveTitle('This post is in a private group | Hylo')
  const html = await page.content()
  for (const secret of [title, 'Members only details', 'E2E Private Group', PRIVATE_GROUP_SLUG]) expect(html).not.toContain(secret)

  const teaser = page.getByTestId('private-post-teaser')
  await expect(teaser.getByRole('link', { name: 'Sign up' })).toHaveAttribute('href', `/signup${returnTo(`/post/${postId}`)}`)
  await teaser.getByRole('link', { name: 'Log in' }).click()
  await expect(page).toHaveURL(/\/login$/, uiTimeout)
  await page.locator('#email').fill('e2e.user@hylo.test')
  await page.locator('#password').fill('e2e-password-123')
  await page.getByRole('button', { name: /sign\s*in/i }).click()
  await expect(page).toHaveURL(new RegExp(`/post/${postId}`), uiTimeout)
  await expect(page.getByText(title).first()).toBeVisible(uiTimeout)
  await context.close()
})

test('signing up from a post in a private group returns to the post', async ({ browser, request }) => {
  const postId = await createMembersOnlyPost(request, PRIVATE_GROUP_SLUG, `E2E teaser hidden signup ${Date.now()}`)
  const { context, page } = await openSignedOut(browser, `/post/${postId}`)

  await page.getByTestId('private-post-teaser').getByRole('link', { name: 'Sign up' }).click(uiTimeout)
  await expectSignupToReturnTo(page, `/post/${postId}`)
  await context.close()
})

test('a post in a public group names the group, and signing up leads to the group', async ({ browser, request }) => {
  const title = `E2E teaser public ${Date.now()}`
  const postId = await createMembersOnlyPost(request, PUBLIC_GROUP_SLUG, title)
  const { context, page } = await openSignedOut(browser, `/post/${postId}`)

  await expect(page.getByRole('heading', { name: 'This post is in E2E Public Group' })).toBeVisible(uiTimeout)
  expect(await page.content()).not.toContain(title)

  const teaser = page.getByTestId('private-post-teaser')
  await expect(teaser.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', `/login${returnTo(`/post/${postId}`)}`)
  await teaser.getByRole('link', { name: 'Sign up to request access' }).click()
  await expectSignupToReturnTo(page, `/groups/${PUBLIC_GROUP_SLUG}`)
  await context.close()
})

test('a post that does not exist still goes to the login page', async ({ browser }) => {
  const { context, page } = await openSignedOut(browser, '/post/999999999')
  await expect(page).toHaveURL(/\/login$/, uiTimeout)
  await expect(page.locator('#email')).toBeVisible(uiTimeout)
  await context.close()
})
