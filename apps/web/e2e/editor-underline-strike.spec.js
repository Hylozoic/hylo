import { test, expect } from '@playwright/test'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Underline and strikethrough buttons in the editor formatting toolbar (issue #1800).
 * Formats text in a post with the toolbar, saves it, and checks the <u> and <s> survive the
 * backend sanitizer and render on the post. Uses its own post. Strikethrough is hidden on narrow
 * (phone) toolbars, so the phone project only checks underline.
 */

test.use({ storageState: 'e2e/.auth/session.json' })
test.describe.configure({ timeout: 240000 })

const uiTimeout = { timeout: 60000 }
const GROUP = 'e2e-public-group'
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR

const isPhoneProject = () => test.info().project.name.startsWith('mobile')

async function createPost (page, title) {
  return page.evaluate(async ({ slug, title }) => {
    const gql = async (query, variables) => {
      const res = await fetch('/noo/graphql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ query, variables })
      })
      const json = await res.json()
      if (json.errors) throw new Error(JSON.stringify(json.errors))
      return json.data
    }
    const { group } = await gql('query ($slug: String) { group(slug: $slug) { id } }', { slug })
    const { createPost } = await gql(
      'mutation ($data: PostInput) { createPost(data: $data) { id } }',
      { data: { type: 'discussion', title, details: '<p>Body</p>', groupIds: [group.id] } }
    )
    return createPost.id
  }, { slug: GROUP, title })
}

async function screenshot (name, locator) {
  if (!SCREENSHOT_DIR) return
  await locator.screenshot({ path: `${SCREENSHOT_DIR}/issue-1800-${name}-${test.info().project.name}.png` })
}

test('toolbar underline and strikethrough are saved and rendered on the post', async ({ page }) => {
  await page.goto('/')
  await waitPastRootSessionLoading(page)
  const postId = await createPost(page, `Underline and strike ${test.info().project.name}`)

  await page.goto(`/groups/${GROUP}/post/${postId}/edit`)
  await waitPastRootSessionLoading(page)
  const editorRoot = page.getByTestId('post-editor')
  const body = editorRoot.locator('.ProseMirror')
  await expect(body).toContainText('Body', uiTimeout)

  const underline = editorRoot.getByRole('button', { name: 'Underline', exact: true })
  const strike = editorRoot.getByRole('button', { name: 'Strikethrough', exact: true })
  await expect(underline).toBeVisible()
  if (isPhoneProject()) {
    await expect(strike).toBeHidden()
  } else {
    await expect(strike).toBeVisible()
  }

  await body.click()
  await body.press('End')
  await body.pressSequentially(' plain ')
  await underline.click()
  await body.pressSequentially('underlined')
  await expect(underline).toHaveClass(/bg-foreground\/10/)
  await underline.click()
  if (!isPhoneProject()) {
    await body.pressSequentially(' then ')
    await strike.click()
    await body.pressSequentially('struck')
    await expect(strike).toHaveClass(/bg-foreground\/10/)
    await strike.click()
  }
  await expect(body.locator('u')).toHaveText('underlined')
  if (!isPhoneProject()) await expect(body.locator('s')).toHaveText('struck')
  await screenshot('editor', editorRoot)

  await page.getByTestId('post-editor-submit').click()
  await expect(page.getByTestId('post-editor')).toBeHidden(uiTimeout)

  await page.goto(`/groups/${GROUP}/post/${postId}`)
  await waitPastRootSessionLoading(page)
  const rendered = page.locator('u', { hasText: 'underlined' }).first()
  await expect(rendered).toBeVisible(uiTimeout)
  await expect(rendered).toHaveCSS('text-decoration-line', 'underline')
  if (!isPhoneProject()) {
    const struck = page.locator('s', { hasText: 'struck' }).first()
    await expect(struck).toBeVisible()
    await expect(struck).toHaveCSS('text-decoration-line', 'line-through')
  }
  await screenshot('post', rendered.locator('xpath=../../..'))
})
