/**
 * #1880: "Report comment" on another person's comment, and the reported comment in the
 * group's moderation list. Each test makes its own group and post.
 */
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { test, expect } from '@playwright/test'
import { graphql, newGroup } from './helpers/newGroup.js'
import { holdToast } from './helpers/holdToast.js'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')
const uiTimeout = { timeout: 60000 }
const AGREEMENT = 'E2E: no threats or insults'
const THEIR_COMMENT = 'Only a fool would plant tomatoes there.'
const MY_COMMENT = 'I think the south bed works best.'

test.setTimeout(240000)

function sql (statement) {
  const dbUrl = process.env.E2E_DATABASE_URL
  if (!dbUrl || !/test/i.test(dbUrl)) throw new Error('E2E_DATABASE_URL must point at a test database')
  return execFileSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-At', '-c', statement], { encoding: 'utf8' }).trim()
}

async function screenshot (page, name) {
  fs.mkdirSync(screenshotDir, { recursive: true })
  await page.screenshot({ path: path.join(screenshotDir, `issue-1880-${name}-${test.info().project.name}.png`) })
}

async function setUpPost (page) {
  const group = await newGroup(page, 'report-comment')
  const { createPost } = await graphql(page, 'mutation ($data: PostInput) { createPost(data: $data) { id } }', {
    data: { type: 'discussion', title: 'Where do the tomatoes go?', details: '<p>We have two free beds.</p>', groupIds: [group.id] }
  })
  await graphql(page, 'mutation ($data: CommentInput) { createComment(data: $data) { id } }', {
    data: { postId: createPost.id, text: `<p>${MY_COMMENT}</p>` }
  })
  const commentId = sql(`
    INSERT INTO comments (post_id, user_id, text, active, created_at)
    SELECT ${createPost.id}, id, '<p>${THEIR_COMMENT}</p>', true, now() FROM users WHERE email = 'e2e.member-a@hylo.test'
    RETURNING id`)
  // The seed has no platform agreements, and a report needs one
  sql(`INSERT INTO platform_agreements (text, type) SELECT '${AGREEMENT}', 'anywhere'
    WHERE NOT EXISTS (SELECT 1 FROM platform_agreements WHERE text = '${AGREEMENT}')`)
  return { group, postId: createPost.id, commentId }
}

const commentRow = (page, text) => page.locator('.CommentContainer').filter({ hasText: text })

// By attribute: in Spanish the comment form's button has the same name
const submitButton = page => page.locator('[data-tooltip-id="flagging-submit-tt"]')

async function openPost (page, { group, postId }) {
  await page.goto(`/groups/${group.slug}/post/${postId}`)
  await waitPastRootSessionLoading(page)
  await expect(commentRow(page, THEIR_COMMENT)).toBeVisible(uiTimeout)
}

test('a comment can be reported to the group, and moderators see it above the post', async ({ page }) => {
  const seeded = await setUpPost(page)
  await openPost(page, seeded)

  const mine = commentRow(page, MY_COMMENT)
  await mine.hover()
  await expect(mine.getByRole('button', { name: 'Delete' })).toBeVisible(uiTimeout)
  await expect(mine.getByRole('button', { name: 'Report comment' })).toHaveCount(0)

  const theirs = commentRow(page, THEIR_COMMENT)
  await theirs.hover()
  const report = theirs.getByRole('button', { name: 'Report comment' })
  await expect(report).toBeVisible(uiTimeout)
  await screenshot(page, 'comment-menu')
  await report.click()

  await expect(page.getByRole('heading', { name: 'Report comment' })).toBeVisible(uiTimeout)
  const submit = submitButton(page)
  await page.getByText(AGREEMENT).click()
  await expect(submit).toBeDisabled()
  await page.getByPlaceholder('What was wrong?').fill('This is an insult.')
  await page.getByText("The report goes to the group's moderators.").scrollIntoViewIfNeeded()
  await screenshot(page, 'report-form')
  await holdToast(page.getByText(`Your report has been sent to moderators of the ${seeded.group.name}`), () => submit.click())
  await expect(page.getByRole('heading', { name: 'Report comment' })).toHaveCount(0)

  expect(sql(`SELECT group_id || ' ' || post_id || ' ' || queue FROM moderation_actions WHERE comment_id = ${seeded.commentId}`))
    .toBe(`${seeded.group.id} ${seeded.postId} group`)
  expect(sql(`SELECT coalesce(array_length(flagged_groups, 1), 0) FROM posts WHERE id = ${seeded.postId}`)).toBe('0')

  await page.goto(`/groups/${seeded.group.slug}/moderation`)
  await waitPastRootSessionLoading(page)
  const box = page.getByTestId('reported-comment')
  await expect(box).toContainText(THEIR_COMMENT, uiTimeout)
  await expect(box.getByRole('link', { name: 'E2E Member A' })).toHaveAttribute('href', new RegExp(`/groups/${seeded.group.slug}/members/\\d+$`))
  await box.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await screenshot(page, 'moderation-list')
})

test('the report form and moderation list are translated', async ({ page }) => {
  const seeded = await setUpPost(page)
  await page.addInitScript(() => { window.localStorage.setItem('hylo-i18n-lng', 'es') })
  await openPost(page, seeded)

  const theirs = commentRow(page, THEIR_COMMENT)
  await theirs.hover()
  await theirs.getByRole('button', { name: 'Denunciar comentario' }).click()
  await expect(page.getByRole('heading', { name: 'Denunciar comentario' })).toBeVisible(uiTimeout)
  await page.getByText(AGREEMENT).click()
  await page.getByPlaceholder('¿Que está mal?').fill('Es un insulto.')
  await page.getByText('La denuncia se envía a los moderadores del grupo.').scrollIntoViewIfNeeded()
  await screenshot(page, 'report-form-es')
  await submitButton(page).click()
  await expect(page.getByRole('heading', { name: 'Denunciar comentario' })).toHaveCount(0, uiTimeout)

  await page.goto(`/groups/${seeded.group.slug}/moderation`)
  await waitPastRootSessionLoading(page)
  const box = page.getByTestId('reported-comment')
  await expect(box).toContainText('Comentario denunciado', uiTimeout)
  await box.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await screenshot(page, 'moderation-list-es')
})
