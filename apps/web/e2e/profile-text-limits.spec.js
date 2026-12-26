import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Issue #1842 — the profile tagline allows 120 characters and each skill / learning tag 60.
 * Long values must wrap or truncate cleanly on the profile header, the member card and the
 * profile hover card.
 *
 * The long values are saved on `e2e.track-viewer` (signed in through the API in its own
 * context), so the primary E2E user's profile, which other specs read, stays untouched.
 */

test.describe.configure({ timeout: 180000 })

const uiTimeout = { timeout: 60000 }
const PASSWORD = 'e2e-password-123'
const TRACK_VIEWER_EMAIL = 'e2e.track-viewer@hylo.test'
const PUBLIC_GROUP = 'e2e-public-group'
const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')

const TAGLINE = 'Regenerative farmer, community organizer and a facilitator of local food networks across the whole bioregion, since 2009'
const LONG_SKILL = 'Facilitating participatory decision-making for land trusts'
const LONG_LEARNING = 'Permaculture design for semi-arid climates and dry gardens'
const UNBROKEN_SKILL = 'Supercalifragilisticexpialidocious-agroforestry-guild-design'

function baseUrl () {
  return `http://localhost:${process.env.E2E_WEB_PORT || process.env.PORT || '3000'}`
}

async function graphql (request, query, variables = {}) {
  const res = await request.post('/noo/graphql', { data: { query, variables } })
  expect(res.ok()).toBeTruthy()
  return res.json()
}

async function saveScreenshot (page, name, options = {}) {
  fs.mkdirSync(screenshotDir, { recursive: true })
  await page.screenshot({ path: path.resolve(screenshotDir, name), ...options })
}

let trackViewer

test.beforeAll(async ({ browser }) => {
  expect(TAGLINE).toHaveLength(120)
  for (const skill of [LONG_SKILL, LONG_LEARNING, UNBROKEN_SKILL]) expect(skill.length).toBeLessThanOrEqual(60)

  const context = await browser.newContext({ baseURL: baseUrl(), storageState: { cookies: [], origins: [] } })
  try {
    const login = await graphql(context.request,
      'mutation ($email: String, $password: String) { login(email: $email, password: $password) { error me { id name } } }',
      { email: TRACK_VIEWER_EMAIL, password: PASSWORD })
    expect(login.data.login.error).toBeFalsy()
    trackViewer = login.data.login.me

    // The API rejects taglines over 120 characters...
    const tooLong = await graphql(context.request,
      'mutation ($changes: MeInput) { updateMe(changes: $changes) { id } }',
      { changes: { tagline: TAGLINE + 'x' } })
    expect(tooLong.errors?.[0]?.message).toBe('Tagline must be no more than 120 characters.')

    // ...and skills over 60
    const tooLongSkill = await graphql(context.request,
      'mutation ($name: String) { addSkill(name: $name) { id } }', { name: 'x'.repeat(61) })
    expect(tooLongSkill.errors?.[0]?.message).toBe('Skill must be 60 characters or fewer')

    const saved = await graphql(context.request,
      'mutation ($changes: MeInput) { updateMe(changes: $changes) { id } }',
      { changes: { tagline: TAGLINE, isProfilePublic: true } })
    expect(saved.errors).toBeUndefined()

    for (const name of [LONG_SKILL, UNBROKEN_SKILL, 'Composting']) {
      const res = await graphql(context.request, 'mutation ($name: String) { addSkill(name: $name) { id } }', { name })
      expect(res.errors, JSON.stringify(res.errors)).toBeUndefined()
    }
    const learning = await graphql(context.request, 'mutation ($name: String) { addSkillToLearn(name: $name) { id } }', { name: LONG_LEARNING })
    expect(learning.errors, JSON.stringify(learning.errors)).toBeUndefined()
  } finally {
    await context.close()
  }
})

test('edit profile inputs accept the doubled limits', async ({ page }, testInfo) => {
  await page.goto('/my/edit-profile')
  await waitPastRootSessionLoading(page)

  // Typed values are capped by maxLength; nothing is saved, so the E2E user's profile is unchanged
  const tagline = page.locator('#taglineField')
  await expect(tagline).toBeVisible(uiTimeout)
  await tagline.fill('')
  await tagline.pressSequentially(TAGLINE + ' and more')
  await expect(tagline).toHaveValue(TAGLINE)

  await page.getByRole('button', { name: 'Add a Skill or Interest' }).click()
  const skillInput = page.getByPlaceholder('What skills and interests do you have?')
  await skillInput.pressSequentially(LONG_SKILL + ' and more text')
  await expect(skillInput).toHaveValue((LONG_SKILL + ' and more text').slice(0, 60))

  await saveScreenshot(page, `issue-1842-edit-profile-${testInfo.project.name}.png`)
})

test('long tagline and skills display cleanly on the profile', async ({ page }, testInfo) => {
  await page.goto(`/groups/${PUBLIC_GROUP}/members/${trackViewer.id}`)
  await waitPastRootSessionLoading(page)
  await expect(page.getByText(TAGLINE)).toBeVisible(uiTimeout)
  await expect(page.getByText(LONG_SKILL)).toBeVisible(uiTimeout)
  await expect(page.getByText(UNBROKEN_SKILL)).toBeVisible(uiTimeout)

  // Nothing spills past the viewport
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)

  await saveScreenshot(page, `issue-1842-profile-${testInfo.project.name}.png`, { fullPage: true })
})

test('long tagline and skills display cleanly on the member card', async ({ page, isMobile }, testInfo) => {
  test.skip(isMobile, 'phones show the members list layout, which has no tagline or skills')
  await page.goto(`/groups/${PUBLIC_GROUP}/members`)
  await waitPastRootSessionLoading(page)
  const card = page.getByTestId('member-card').filter({ hasText: trackViewer.name })
  await expect(card).toBeVisible(uiTimeout)
  await card.scrollIntoViewIfNeeded()
  await expect(card.getByText(TAGLINE)).toBeVisible()

  // Every pill stays inside the card
  const cardBox = await card.boundingBox()
  for (const pill of await card.locator('span[title]').all()) {
    const box = await pill.boundingBox()
    if (!box) continue
    expect(box.x + box.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1)
  }

  await card.screenshot({ path: path.resolve(screenshotDir, `issue-1842-member-card-${testInfo.project.name}.png`) })
})

test('long tagline displays cleanly on the profile hover card', async ({ browser, page, isMobile }) => {
  test.skip(isMobile, 'hover is desktop-only')
  const context = await browser.newContext({ baseURL: baseUrl(), storageState: { cookies: [], origins: [] } })
  let postId
  try {
    await graphql(context.request,
      'mutation ($email: String, $password: String) { login(email: $email, password: $password) { error } }',
      { email: TRACK_VIEWER_EMAIL, password: PASSWORD })
    const { data } = await graphql(context.request, 'query ($slug: String) { group(slug: $slug) { id } }', { slug: PUBLIC_GROUP })
    const created = await graphql(context.request,
      'mutation ($data: PostInput) { createPost(data: $data) { id } }',
      { data: { type: 'discussion', title: 'E2E profile text limits post', details: '<p>Body</p>', groupIds: [data.group.id] } })
    expect(created.errors, JSON.stringify(created.errors)).toBeUndefined()
    postId = created.data.createPost.id
  } finally {
    await context.close()
  }

  await page.goto(`/post/${postId}`)
  await waitPastRootSessionLoading(page)
  const avatar = page.locator('#center-column [data-profile-hover-card-trigger]').first()
  await expect(avatar).toBeVisible(uiTimeout)
  await avatar.hover()
  const hoverCard = page.getByTestId('profile-hover-card')
  await expect(hoverCard).toBeVisible(uiTimeout)
  await expect(hoverCard.getByText(TAGLINE)).toBeVisible()
  await saveScreenshot(page, 'issue-1842-hover-card.png')
})
