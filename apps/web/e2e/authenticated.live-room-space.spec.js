import { test, expect } from '@playwright/test'
import { execFileSync } from 'child_process'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'
import { canSeedHyloPro, grantHyloPro, revokeHyloPro } from './helpers/hyloProGrant.js'
import { FAKE_SDK } from './helpers/fakeRealtimeKit.js'

/**
 * Live rooms in a space. A space has no Hylo Pro of its own: a room posted in one is its parent
 * group's (plan, minutes, settings, hosts), so the space offers live rooms when the parent's plan
 * has them. Covers the Create menu and the post editor in a space, the room's post in the space's
 * Live rooms view, and coming into it. Also how the room gets back in after a dropped connection,
 * given that its join token is good for minutes only.
 *
 * There are no media provider credentials in CI, so the provider's SDK is replaced in the browser
 * (helpers/fakeRealtimeKit.js) and joinLiveRoom is answered here. Everything else is real.
 * Requires the E2E seed's Administrator role for the login user on e2e-public-group, and its
 * membership of the seeded space e2e-test-space.
 */

test.describe.configure({ timeout: 180000, mode: 'serial' })

const PARENT_SLUG = 'e2e-public-group'
const SPACE_SLUG = 'e2e-test-space'
const SPACE_URL = `/groups/${PARENT_SLUG}/spaces/${SPACE_SLUG}`
const PRO_NOTE = 'e2e live room space spec'
const ROOM_NAME = 'E2E Garden Studio'
const uiTimeout = { timeout: 60000 }
const SHOTS = 'e2e-screenshots'
const PARENT_ID = `(SELECT id FROM groups WHERE slug = '${PARENT_SLUG}')`
const SPACE_ID = `(SELECT id FROM groups WHERE slug = '${SPACE_SLUG}')`
// The login user (auth.setup.js)
const ME = "email = 'e2e.user@hylo.test'"

function sql (query) {
  return execFileSync('psql', [process.env.E2E_DATABASE_URL, '-v', 'ON_ERROR_STOP=1', '-tAc', query], { encoding: 'utf8' }).trim()
}

const reset = () => {
  sql(`UPDATE posts SET active = false WHERE type = 'live_room' AND name = '${ROOM_NAME}'`)
  sql(`DELETE FROM live_rooms WHERE name = '${ROOM_NAME}'`)
  sql(`DELETE FROM group_views WHERE type = 'live-rooms' AND group_id = ${SPACE_ID}`)
}

const roomIdOf = () => sql(`SELECT id FROM live_rooms WHERE name = '${ROOM_NAME}' ORDER BY id DESC LIMIT 1`)

// What joinLiveRoom would answer for the room. The token is good for ten minutes unless said otherwise.
function joinAnswer (extra = {}) {
  return {
    room: { id: roomIdOf(), name: ROOM_NAME, mode: 'video', speakers: 'open' },
    authToken: 'e2e-fake-token',
    authTokenExpiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    role: 'host',
    captions: false,
    transcriptKept: false,
    canRecord: false,
    stillKept: false,
    takesStill: false,
    micOnJoin: 'muted',
    cameraPrompt: false,
    canShareScreen: true,
    screenShare: 'everyone',
    me: { id: '1', name: 'E2E Steward' },
    ...extra
  }
}

// The SDK is the stand-in, and joinLiveRoom is answered here: `join()` gives what to add to each answer
async function fakeTheRoom (page, join = () => ({})) {
  const counts = { joins: 0 }
  await page.route('**/@cloudflare_realtimekit.js*', route => route.fulfill({ contentType: 'application/javascript', body: FAKE_SDK }))
  await page.route('**/noo/graphql', async route => {
    const body = route.request().postData() || ''
    if (!body.includes('JoinLiveRoom')) return route.fallback()
    counts.joins++
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { joinLiveRoom: joinAnswer(join(counts.joins)) } }) })
  })
  return counts
}

// Opens the room's post from the space's Live rooms view and comes in
async function comeIn (page) {
  await page.goto(`${SPACE_URL}/live-rooms`)
  await waitPastRootSessionLoading(page)
  const card = page.getByTestId('post-card').filter({ hasText: ROOM_NAME }).first()
  await expect(card).toBeVisible(uiTimeout)
  await card.getByTestId('live-room-join').click()
  const media = page.locator('[data-testid=live-room-media][data-variant=detail]')
  await expect(media).toBeVisible(uiTimeout)
  await media.getByTestId('live-room-join').click()
  await expect(page.getByTestId('live-room')).toBeVisible(uiTimeout)
  return page.getByTestId('live-room')
}

const provider = (page, event, payload) => page.evaluate(([event, payload]) => window.__fakeRoomMeeting.self.emit(event, payload), [event, payload])

test.describe('live rooms in a space', () => {
  test.skip(({ isMobile }) => isMobile, 'Checked on desktop')
  test.skip(!canSeedHyloPro, 'needs E2E_DATABASE_URL to give the parent group Hylo Pro')

  test.beforeAll(() => {
    reset()
    grantHyloPro(PARENT_SLUG, PRO_NOTE)
  })
  test.afterAll(() => {
    reset()
    revokeHyloPro(PRO_NOTE)
  })

  test('the Create menu in a space offers a live room when the parent group has them', async ({ page }) => {
    // The Create menu listing each kind of post is the tab navigation's
    const before = sql(`SELECT settings->>'globalNavStyle' FROM users WHERE ${ME}`)
    sql(`UPDATE users SET settings = COALESCE(settings, '{}'::jsonb) || '{"globalNavStyle":"tabs"}'::jsonb WHERE ${ME}`)
    try {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto(`${SPACE_URL}/all`)
      await waitPastRootSessionLoading(page)
      await page.getByTestId('top-nav-create').click()
      const menu = page.getByRole('dialog').filter({ hasText: 'What would you like to create?' })
      await expect(menu.getByText('Live room')).toBeVisible(uiTimeout)
      await page.screenshot({ path: `${SHOTS}/pr-1835-r6-create-menu-space.png` })

      // Without the parent's plan, the space offers none
      revokeHyloPro(PRO_NOTE)
      try {
        await page.reload()
        await waitPastRootSessionLoading(page)
        await page.getByTestId('top-nav-create').click()
        await expect(page.getByText('What would you like to create?')).toBeVisible(uiTimeout)
        await expect(page.getByRole('dialog').getByText('Discussion')).toBeVisible()
        await expect(page.getByRole('dialog').getByText('Live room')).toHaveCount(0)
      } finally {
        grantHyloPro(PARENT_SLUG, PRO_NOTE)
      }
    } finally {
      sql(`UPDATE users SET settings = ${before ? `jsonb_set(settings, '{globalNavStyle}', to_jsonb('${before}'::text))` : "settings - 'globalNavStyle'"} WHERE ${ME}`)
    }
  })

  test('the post editor in a space makes a live room, which is the parent group\'s', async ({ page }) => {
    await page.goto(`${SPACE_URL}/all?create=post`)
    await waitPastRootSessionLoading(page)
    const modal = page.locator('#create-modal-content')
    await expect(modal.getByTestId('post-editor-title')).toBeVisible(uiTimeout)
    await modal.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Live room/ }).click()
    await expect(modal.getByTestId('live-room-options')).toBeVisible(uiTimeout)
    await modal.getByTestId('post-editor-title').fill(ROOM_NAME)
    const saved = page.waitForResponse(res => res.url().includes('/noo/graphql') && (res.request().postData() || '').includes('CreatePost'))
    await modal.getByTestId('post-editor-submit').click()
    expect((await (await saved).json()).errors).toBeUndefined()

    // Posted in the space, on the parent's plan
    expect(sql(`SELECT group_id = ${PARENT_ID} FROM live_rooms WHERE name = '${ROOM_NAME}'`)).toBe('t')
    expect(sql(`SELECT count(*) FROM groups_posts gp JOIN live_rooms lr ON lr.post_id = gp.post_id WHERE lr.name = '${ROOM_NAME}' AND gp.group_id = ${SPACE_ID}`)).toBe('1')
  })

  test('the room opens from the space\'s Live rooms view, and gets back in after a dropped connection', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 })
    // The second join's token has run out already, to show a dropped connection then needs a new join
    const counts = await fakeTheRoom(page, n => n === 2 ? { authTokenExpiresAt: new Date(Date.now() - 60 * 1000).toISOString() } : {})
    const room = await comeIn(page)
    await expect(room.getByTestId('room-count')).toContainText('here')
    await page.screenshot({ path: `${SHOTS}/pr-1835-r6-room-in-space.png` })
    expect(counts.joins).toBe(1)

    // A blip while the token is good: the SDK gets back in with it, and nobody asks the server again
    await provider(page, 'roomLeft', { state: 'disconnected' })
    await expect(room.getByTestId('room-reconnecting')).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/pr-1835-r6-reconnecting.png` })
    await provider(page, 'roomJoined', { reconnected: true })
    await expect(room.getByTestId('room-reconnecting')).toHaveCount(0)
    expect(counts.joins).toBe(1)

    // The SDK gave up: a new join, with a new token from the server
    await provider(page, 'roomLeft', { state: 'failed' })
    await expect.poll(() => counts.joins, uiTimeout).toBe(2)
    await expect(page.getByTestId('live-room')).toBeVisible(uiTimeout)

    // A blip once the token is too old to get back in with: a new join straight away
    await provider(page, 'roomLeft', { state: 'disconnected' })
    await expect.poll(() => counts.joins, uiTimeout).toBe(3)
    await expect(page.getByTestId('live-room')).toBeVisible(uiTimeout)
    await expect(page.getByTestId('room-reconnecting')).toHaveCount(0)
  })
})
