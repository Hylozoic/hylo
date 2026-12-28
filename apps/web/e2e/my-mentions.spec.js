/**
 * My Home > Mentions lists every place someone is mentioned: chat messages, comments and tasks as
 * well as posts (#1851). A chat message opens in its chat room.
 */
import { test, expect } from '@playwright/test'
import { spawnSync } from 'child_process'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

test.describe.configure({ timeout: 240000 })
test.use({ storageState: 'e2e/.auth/session.json' })

const uiTimeout = { timeout: 60000 }

function psql (query) {
  const dbUrl = process.env.E2E_DATABASE_URL
  if (!dbUrl || !/test/i.test(dbUrl)) throw new Error('E2E_DATABASE_URL must point at a test database')
  const result = spawnSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-qtAc', query], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr}`)
  return result.stdout.trim()
}

const READER = "(SELECT id FROM users WHERE email = 'e2e.user@hylo.test')"
const AUTHOR = "(SELECT id FROM users WHERE email = 'e2e.member-a@hylo.test')"
const PARENT = "(SELECT id FROM groups WHERE slug = 'e2e-private-group')"

/** A space of its own with a chat room, so other specs' groups keep their seeded posts. */
function seedSpace (slug) {
  const spaceId = psql(`
    INSERT INTO groups (name, slug, type, parent_id, visibility, accessibility, created_at, updated_at, settings, active, home_route, num_members)
    VALUES ('E2E Mentions Space', '${slug}', 'space', ${PARENT}, 1, 1, now(), now(), '{}', true, '/all', 1) RETURNING id`)
  psql(`
    INSERT INTO group_views (group_id, type, "order", created_at, updated_at)
    VALUES (${spaceId}, 'all', 0, now(), now()), (${spaceId}, 'chat', 1, now(), now())`)
  psql(`
    INSERT INTO group_memberships (group_id, user_id, active, created_at, updated_at, settings)
    SELECT ${spaceId}, user_id, true, now(), now(), settings FROM group_memberships
    WHERE group_id = ${PARENT} AND user_id = ${READER}`)
  return spaceId
}

/** A post by Member A in the space, with the activity a mention of the E2E user creates. */
function seedMention (spaceId, { type, name = '', description = '', comment }) {
  const postId = psql(`
    INSERT INTO posts (type, name, description, user_id, active, created_at, updated_at)
    VALUES ('${type}', '${name}', '${description}', ${AUTHOR}, true, now(), now()) RETURNING id`)
  psql(`INSERT INTO groups_posts (group_id, post_id) VALUES (${spaceId}, ${postId})`)
  const commentId = comment
    ? psql(`INSERT INTO comments (post_id, user_id, text, active, created_at) VALUES (${postId}, ${AUTHOR}, '${comment}', true, now()) RETURNING id`)
    : 'NULL'
  psql(`
    INSERT INTO activities (actor_id, reader_id, post_id, comment_id, group_id, meta, created_at)
    VALUES (${AUTHOR}, ${READER}, ${postId}, ${commentId}, ${spaceId}, '{"reasons": ["${comment ? 'commentMention' : 'mention'}"]}', now())`)
}

test('My Mentions lists chat, comment and task mentions, and opens a chat in its room (#1851)', async ({ page }) => {
  const label = `${test.info().project.name} ${Date.now()}`
  const slug = `e2e-mentions-${test.info().project.name}-${Date.now()}`
  const spaceId = seedSpace(slug)
  const chatText = `Chat mentioning you ${label}`
  seedMention(spaceId, { type: 'discussion', name: `Discussion ${label}`, description: '<p>Mentions you here</p>' })
  seedMention(spaceId, { type: 'discussion', name: `Commented ${label}`, comment: '<p>Mentions you</p>' })
  seedMention(spaceId, { type: 'task', name: `Task ${label}` })
  seedMention(spaceId, { type: 'chat', description: `<p>${chatText}</p>` })

  await page.goto('/my/mentions')
  await waitPastRootSessionLoading(page)
  const chat = page.getByText(chatText).first()
  await expect(chat).toBeVisible(uiTimeout)
  for (const title of [`Discussion ${label}`, `Commented ${label}`, `Task ${label}`]) {
    await expect(page.getByText(title, { exact: true }).first()).toBeAttached()
  }
  if (process.env.E2E_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.E2E_SCREENSHOT_DIR, `issue-1851-mentions-${test.info().project.name}.png`) })
  }

  await chat.click()
  await expect(page).toHaveURL(new RegExp(`/groups/e2e-private-group/spaces/${slug}/chat`), uiTimeout)
  await expect(page.getByText(chatText).first()).toBeVisible(uiTimeout)
  if (process.env.E2E_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.E2E_SCREENSHOT_DIR, `issue-1851-chat-room-${test.info().project.name}.png`) })
  }
})
