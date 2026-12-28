/**
 * #1840: a group's Description (and Purpose) keep the paragraphs and line
 * breaks the admin typed on the group About page and a space's About.
 *
 * The text is injected into the GraphQL responses for seeded groups, so no
 * seeded data changes and both projects can run in parallel.
 */
import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

test.use({ storageState: 'e2e/.auth/session.json' })
test.describe.configure({ timeout: 180000 })

const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')

const DESCRIPTION = 'First paragraph about who we are.\n\nSecond paragraph about how to get involved.\nA line kept on its own.'
const PURPOSE = 'Grow the coalition.\nWelcome new members.'

function injectText (node, slug) {
  if (Array.isArray(node)) {
    node.forEach(item => injectText(item, slug))
  } else if (node && typeof node === 'object') {
    if (node.slug === slug && 'description' in node) {
      node.description = DESCRIPTION
      if ('purpose' in node) node.purpose = PURPOSE
    }
    Object.values(node).forEach(value => injectText(value, slug))
  }
}

async function injectDescription (page, slug) {
  await page.route('**/noo/graphql', async route => {
    if (!(route.request().postData() || '').includes(slug)) return route.fallback()
    const response = await route.fetch()
    let json
    try {
      json = await response.json()
    } catch {
      return route.fulfill({ response })
    }
    injectText(json, slug)
    return route.fulfill({ response, json })
  })
}

async function expectParagraphs (page, name, testInfo) {
  const card = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Description', exact: true }) })
  await expect(card).toContainText('Second paragraph', { timeout: 90000 })
  fs.mkdirSync(screenshotDir, { recursive: true })
  await card.scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.resolve(screenshotDir, `issue-1840-${testInfo.project.name}-${name}.png`) })

  const paragraphs = card.locator('.global-postContent p')
  await expect(paragraphs).toHaveCount(2)
  await expect(paragraphs.nth(0)).toHaveText('First paragraph about who we are.')
  await expect(paragraphs.nth(1).locator('br')).toHaveCount(1)

  const purpose = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Purpose', exact: true }) })
  await expect(purpose.locator('br')).toHaveCount(1)
}

test('group About keeps description paragraphs and line breaks', async ({ page }, testInfo) => {
  await injectDescription(page, 'e2e-public-group')
  await page.goto('/groups/e2e-public-group/about')
  await waitPastRootSessionLoading(page)
  await expectParagraphs(page, 'group-about', testInfo)
})

test('space About keeps description paragraphs and line breaks', async ({ page }, testInfo) => {
  await injectDescription(page, 'e2e-test-space')
  await page.goto('/groups/e2e-public-group/spaces/e2e-test-space/about')
  await waitPastRootSessionLoading(page)
  await expectParagraphs(page, 'space-about', testInfo)
})
