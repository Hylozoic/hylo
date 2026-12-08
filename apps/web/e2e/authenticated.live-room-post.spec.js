import { test, expect } from '@playwright/test'
import { execFileSync } from 'child_process'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'
import { canSeedHyloPro, grantHyloPro, revokeHyloPro } from './helpers/hyloProGrant.js'

/**
 * A live room is a post. This covers what needs no media provider: making one
 * in the post editor, its card in the group's Live rooms view, and what the
 * opened post shows in place of a picture. Coming into the room, which needs
 * the real provider, is covered by live-rooms-real.spec.js.
 * Requires the E2E seed's Administrator role for the login user on e2e-public-group.
 */

test.describe.configure({ timeout: 180000, mode: 'serial' })

const GROUP_SLUG = 'e2e-public-group'
const PRO_NOTE = 'e2e live room post spec'
const ROOM_NAME = 'E2E Evening Studio'
const uiTimeout = { timeout: 60000 }
const GROUP_ID = `(SELECT id FROM groups WHERE slug = '${GROUP_SLUG}')`

function sql (query) {
  return execFileSync('psql', [process.env.E2E_DATABASE_URL, '-v', 'ON_ERROR_STOP=1', '-tAc', query], { encoding: 'utf8' }).trim()
}

const reset = () => {
  sql(`UPDATE posts SET active = false WHERE type = 'live_room' AND id IN (SELECT post_id FROM groups_posts WHERE group_id = ${GROUP_ID})`)
  sql(`DELETE FROM live_rooms WHERE group_id = ${GROUP_ID}`)
  sql(`DELETE FROM group_views WHERE type = 'live-rooms' AND group_id = ${GROUP_ID}`)
  sql(`UPDATE groups SET settings = COALESCE(settings, '{}'::jsonb) - 'liveRooms' WHERE slug = '${GROUP_SLUG}'`)
}

test.describe('a live room is a post', () => {
  test.skip(({ isMobile }) => isMobile, 'Checked on desktop for now')
  test.skip(!canSeedHyloPro, 'needs E2E_DATABASE_URL to give the group Hylo Pro')

  test.beforeAll(() => {
    reset()
    grantHyloPro(GROUP_SLUG, PRO_NOTE)
  })
  test.afterAll(() => {
    reset()
    revokeHyloPro(PRO_NOTE)
  })

  test('a steward makes an audio room in the post editor', async ({ page }) => {
    await page.goto(`/groups/${GROUP_SLUG}/all?create=post&newPostType=live_room`)
    await waitPastRootSessionLoading(page)
    const modal = page.locator('#create-modal-content')
    await expect(modal.getByTestId('live-room-options')).toBeVisible(uiTimeout)
    await modal.getByTestId('post-editor-title').fill(ROOM_NAME)

    // A stage is only offered for an audio room
    await expect(modal.getByTestId('live-room-stage')).toHaveCount(0)
    await modal.getByTestId('live-room-mode-audio').click()
    await modal.getByTestId('live-room-stage').check()
    await expect(modal.getByTestId('live-room-mode-audio')).toHaveAttribute('aria-pressed', 'true')
    await expect(modal.getByTestId('live-room-mode-video')).toHaveAttribute('aria-pressed', 'false')
    await modal.getByTestId('live-room-options').screenshot({ path: 'e2e-screenshots/live-room-options.png' })
    await page.screenshot({ path: 'e2e-screenshots/live-room-post-editor.png' })

    const saved = page.waitForResponse(res => res.url().includes('/noo/graphql') && (res.request().postData() || '').includes('CreatePost'))
    await modal.getByTestId('post-editor-submit').click()
    expect((await (await saved).json()).errors).toBeUndefined()

    expect(sql(`SELECT mode || ':' || speakers FROM live_rooms WHERE name = '${ROOM_NAME}'`)).toBe('audio:stage')
    // The group's first room brings the Live rooms view into its menu
    expect(sql(`SELECT count(*) FROM group_views WHERE type = 'live-rooms' AND group_id = ${GROUP_ID}`)).toBe('1')
  })

  test('the room is a card in the Live rooms view, and the opened post is the way in', async ({ page }) => {
    await page.goto(`/groups/${GROUP_SLUG}/live-rooms`)
    await waitPastRootSessionLoading(page)
    const card = page.getByTestId('post-card').filter({ hasText: ROOM_NAME }).first()
    await expect(card).toBeVisible(uiTimeout)
    const media = card.getByTestId('live-room-media')
    await expect(media).toHaveAttribute('data-status', 'open')
    await expect(media).toContainText('Audio room')
    await expect(media).toContainText('Nobody is here yet')
    await page.screenshot({ path: 'e2e-screenshots/live-room-card.png' })

    await media.getByTestId('live-room-join').click()
    const opened = page.locator('[data-testid=live-room-media][data-variant=detail]')
    await expect(page).toHaveURL(/\/post\//, uiTimeout)
    await expect(opened).toBeVisible(uiTimeout)
    await page.screenshot({ path: 'e2e-screenshots/live-room-post.png' })
  })

  test('a room that a host ended shows as past and offers no way in', async ({ page }) => {
    sql(`UPDATE live_rooms SET ended_at = now() WHERE name = '${ROOM_NAME}'`)
    await page.goto(`/groups/${GROUP_SLUG}/live-rooms`)
    await waitPastRootSessionLoading(page)
    const media = page.getByTestId('post-card').filter({ hasText: ROOM_NAME }).first().getByTestId('live-room-media')
    await expect(media).toHaveAttribute('data-status', 'ended', uiTimeout)
    await expect(media).toContainText('This room has ended')
    await expect(media.getByTestId('live-room-join')).toHaveCount(0)
  })

  test('a group without Hylo Pro is not offered live rooms', async ({ page }) => {
    revokeHyloPro(PRO_NOTE)
    try {
      await page.goto(`/groups/${GROUP_SLUG}/all?create=post&newPostType=live_room`)
      await waitPastRootSessionLoading(page)
      const modal = page.locator('#create-modal-content')
      await expect(modal.getByTestId('post-editor-title')).toBeVisible(uiTimeout)
      await expect(modal.getByTestId('live-room-options')).toHaveCount(0)
    } finally {
      grantHyloPro(GROUP_SLUG, PRO_NOTE)
    }
  })
})
