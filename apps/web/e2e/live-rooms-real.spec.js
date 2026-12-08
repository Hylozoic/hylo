import { test, expect } from '@playwright/test'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'
import { gotoLoginAndWaitForEmail } from './helpers/waitForLoginEmailVisible.js'
import { ensureHyloCookieConsent } from './helpers/sessionAuth.js'
import { canSeedHyloPro, grantHyloPro, revokeHyloPro } from './helpers/hyloProGrant.js'

/**
 * Live rooms against the real media provider: a steward makes a live room
 * post, two browsers come into its room from the post, and one's camera,
 * microphone and comment reach the other. The browsers use Chromium's fake camera and microphone.
 *
 * This creates real meetings and uses real (if tiny) minutes on the provider's
 * account, so it only runs when asked for:
 *   E2E_LIVE_ROOMS_REAL=1 yarn test:e2e live-rooms-real --project=chromium
 * The API needs the provider's credentials in apps/backend/.env.
 */

test.describe.configure({ timeout: 240000, mode: 'serial' })

const GROUP_SLUG = 'e2e-public-group'
const PRO_NOTE = 'e2e live rooms spec'
const uiTimeout = { timeout: 60000 }
const media = { permissions: ['camera', 'microphone'] }

// Spoken words for the fake microphone, so the provider has something to caption.
// Made with the macOS `say` command; without it the caption check is skipped.
const SPEECH = path.join(os.tmpdir(), 'hylo-e2e-room-speech.wav')
let hasSpeech = false
if (process.env.E2E_LIVE_ROOMS_REAL === '1') {
  try {
    execFileSync('say', ['-o', SPEECH, '--data-format=LEI16@48000', 'Welcome to the main studio. This week we are looking at soil as a living system, and how water moves through the garden.'])
    hasSpeech = fs.existsSync(SPEECH)
  } catch (err) {}
}

test.use({
  ...media,
  launchOptions: {
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      ...(hasSpeech ? [`--use-file-for-fake-audio-capture=${SPEECH}`] : [])
    ]
  }
})

function sql (query) {
  return execFileSync('psql', [process.env.E2E_DATABASE_URL, '-v', 'ON_ERROR_STOP=1', '-tAc', query], { encoding: 'utf8' }).trim()
}
const GROUP_ID = `(SELECT id FROM groups WHERE slug = '${GROUP_SLUG}')`
const clearRooms = () => {
  sql(`UPDATE posts SET active = false WHERE type = 'live_room' AND id IN (SELECT post_id FROM groups_posts WHERE group_id = ${GROUP_ID})`)
  sql(`DELETE FROM live_rooms WHERE group_id = ${GROUP_ID}`)
  sql(`DELETE FROM group_views WHERE type = 'live-rooms' AND group_id = ${GROUP_ID}`)
}

// Comes into the room of the live room post that is open on the page
const inPost = page => page.locator('[data-testid=live-room-media][data-variant=detail]')
const comeIn = async page => {
  await inPost(page).getByTestId('live-room-join').click()
  await expect(page.getByTestId('live-room')).toBeVisible(uiTimeout)
}

// A live room is a post: makes one in the post editor, opens it from the Live rooms view, and comes in
const openRoom = async (page, name, mode, { stage = false } = {}) => {
  await page.goto(`/groups/${GROUP_SLUG}/live-rooms?create=post&newPostType=live_room`)
  await waitPastRootSessionLoading(page)
  const modal = page.locator('#create-modal-content')
  await expect(modal.getByTestId('live-room-options')).toBeVisible(uiTimeout)
  await modal.getByTestId('post-editor-title').fill(name)
  await modal.getByTestId(`live-room-mode-${mode}`).click()
  if (stage) await modal.getByTestId('live-room-stage').check()
  const saved = page.waitForResponse(res => (res.request().postData() || '').includes('CreatePost'))
  await modal.getByTestId('post-editor-submit').click()
  const postId = (await (await saved).json()).data.createPost.id
  await page.goto(`/groups/${GROUP_SLUG}/live-rooms/post/${postId}`)
  await waitPastRootSessionLoading(page)
  await expect(inPost(page)).toBeVisible(uiTimeout)
  await comeIn(page)
}

// Out of the room, the post shows its way in again
const expectBackAtPost = page => expect(inPost(page)).toBeVisible(uiTimeout)

test.describe('live rooms, real provider', () => {
  test.skip(({ isMobile }) => isMobile, 'The two-browser room test runs on desktop')
  test.skip(process.env.E2E_LIVE_ROOMS_REAL !== '1', 'set E2E_LIVE_ROOMS_REAL=1 to run against the real media provider')
  test.skip(!canSeedHyloPro, 'needs E2E_DATABASE_URL to give the group Hylo Pro')

  test.beforeAll(() => {
    clearRooms()
    // Pro Plus: these tests record a room, which is the recording feature
    grantHyloPro(GROUP_SLUG, PRO_NOTE, { tier: 'pro_plus' })
  })
  test.afterAll(() => {
    clearRooms()
    revokeHyloPro(PRO_NOTE)
  })

  test('two people in a video room see, hear and message each other', async ({ page, browser }) => {
    await openRoom(page, 'Main Studio', 'video')
    // Everyone coming into a video room is told its picture is kept, and it stays said
    await expect(page.getByTestId('live-room')).toContainText('A picture of this room is kept for its post')
    await expect(page.getByTestId('room-picture-kept')).toBeVisible()
    await expect(page.getByTestId('room-tile')).toHaveCount(1)
    await expect(page.getByTestId('live-room')).toContainText('Nobody else is here yet')
    const roomUrl = page.url()

    // Earlier comments on the post, enough to need scrolling
    const postId = roomUrl.split('/post/')[1].split(/[/?]/)[0]
    sql(`INSERT INTO comments (user_id, post_id, text, active, created_at)
         SELECT (SELECT user_id FROM posts WHERE id = ${postId}), ${postId}, '<p>Earlier comment ' || n || '</p>', true, now() - (40 - n) * interval '1 minute' FROM generate_series(1, 8) n`)

    const second = await browser.newContext({ storageState: './e2e/.auth/session.json', ...media })
    const other = await second.newPage()

    // Before coming in, the second browser sees the room on its card: live, muted, and with the
    // first person's camera really playing. The person in the room does not see them looking.
    await page.getByTestId('room-camera').click()
    await expect(page.getByTestId('room-camera')).toHaveAttribute('aria-pressed', 'true', uiTimeout)
    await expect.poll(async () => {
      await other.goto(`/groups/${GROUP_SLUG}/live-rooms`)
      await waitPastRootSessionLoading(other)
      return other.getByTestId('live-room-preview').count()
    }, { timeout: 90000, intervals: [3000] }).toBe(1)
    const preview = other.getByTestId('live-room-preview')
    await expect(preview).toHaveAttribute('data-state', 'playing', uiTimeout)
    await expect.poll(() => preview.locator('video').first().evaluate(video => video.videoWidth), uiTimeout).toBeGreaterThan(0)
    expect(await preview.locator('video').first().evaluate(video => video.muted)).toBe(true)
    await expect(other.locator('audio')).toHaveCount(0)
    await other.screenshot({ path: 'e2e-screenshots/live-room-card-preview.png' })
    await expect(page.getByTestId('room-tile')).toHaveCount(1)
    await expect(page.getByTestId('live-room')).toContainText('Nobody else is here yet')
    // The look is not counted as someone in the room
    await other.waitForTimeout(16000)
    const counted = await other.evaluate(async postPath => {
      const id = postPath.split('/post/')[1]
      const response = await fetch('/noo/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: `{ post(id: ${id}) { liveRoom } }` }) })
      return (await response.json()).data.post.liveRoom.liveCount
    }, new URL(roomUrl).pathname)
    expect(counted).toBe(1)
    await page.getByTestId('room-camera').click()
    await expect(page.getByTestId('room-camera')).toHaveAttribute('aria-pressed', 'false', uiTimeout)

    await other.goto(roomUrl)
    await waitPastRootSessionLoading(other)
    await comeIn(other)
    await expect(page.getByTestId('room-tile')).toHaveCount(2, uiTimeout)
    await expect(other.getByTestId('room-tile')).toHaveCount(2, uiTimeout)

    // Camera: the first person's picture arrives in the second browser
    const still = page.waitForResponse(res => (res.request().postData() || '').includes('SaveLiveRoomStill'), { timeout: 90000 })
    await page.getByTestId('room-camera').click()
    await expect(page.getByTestId('room-camera')).toHaveAttribute('aria-pressed', 'true', uiTimeout)
    await expect.poll(
      () => other.evaluate(() => [...document.querySelectorAll('[data-testid=room-tile] video')].some(video => video.videoWidth > 0)),
      uiTimeout
    ).toBe(true)

    // Microphone: the second browser gets something to play
    await page.getByTestId('room-mic').click()
    await expect(page.getByTestId('room-mic')).toHaveAttribute('aria-pressed', 'true', uiTimeout)
    await expect(other.locator('[data-room-audio] audio')).toHaveCount(1, uiTimeout)

    // A host's browser sends a picture of the room, which is kept as a private file
    // (Both browsers here are hosts, and the server keeps one picture every half minute, so either may be the one kept)
    expect((await (await still).json()).errors).toBeUndefined()
    expect(sql("SELECT still_key FROM live_rooms WHERE name = 'Main Studio'")).toMatch(/^live-room-stills\/\d+\.jpg$/)

    // Inside the post the room has no side panel. Its expand button makes it fill the view, header and all
    await expect(page.getByTestId('room-side-panel')).toHaveCount(0)
    await page.getByTestId('room-expand').click()
    await expect(page.getByTestId('live-room-expanded')).toBeVisible(uiTimeout)
    await expect(page.getByTestId('room-tile')).toHaveCount(2, uiTimeout)
    const box = await page.getByTestId('live-room-expanded').boundingBox()
    const column = await page.locator('#center-column-container').boundingBox()
    expect(Math.round(box.y)).toBe(Math.round(column.y))
    expect(Math.round(box.height)).toBe(Math.round(column.height))

    // Chat is the post's comments. The second person, who arrived after the earlier comments, opens it
    await other.getByTestId('room-expand').click()
    const chat = other.getByTestId('room-side-panel')
    // The chat opens at its newest comment, with the comment box at the bottom of the panel
    const list = chat.getByTestId('comments-chat-list')
    await expect(list).toContainText('Earlier comment 8', uiTimeout)
    const fromNewest = () => list.evaluate(element => element.scrollHeight - element.scrollTop - element.clientHeight)
    await expect.poll(fromNewest, uiTimeout).toBeLessThan(3)
    expect(await list.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
    const panelBox = await chat.boundingBox()
    const formBox = await chat.locator('.CommentFormWrapper').boundingBox()
    expect(Math.abs((formBox.y + formBox.height) - (panelBox.y + panelBox.height))).toBeLessThan(3)
    await chat.locator('[contenteditable=true]').first().click()
    await other.keyboard.type('Hello from the first browser')
    await other.keyboard.press('Alt+Enter')
    await expect(chat).toContainText('Hello from the first browser', uiTimeout)
    // The new comment is the lowest one, right above the box, and the chat is still at its newest
    await expect.poll(fromNewest, uiTimeout).toBeLessThan(3)
    const newest = await chat.getByText('Hello from the first browser').boundingBox()
    const earlier = await chat.getByText('Earlier comment 8').boundingBox()
    expect(newest.y).toBeGreaterThan(earlier.y)
    expect(newest.y + newest.height).toBeLessThanOrEqual((await chat.locator('.CommentFormWrapper').boundingBox()).y + 1)
    // It is saved as a comment on the post. (Hylo pushes new comments to others viewing a post over its
    // websocket, which this test setup does not sign in to, so another browser gets it on reload.)
    expect(sql("SELECT count(*) FROM comments WHERE text LIKE '%Hello from the first browser%'")).toBe('1')
    await other.screenshot({ path: 'e2e-screenshots/live-room-expanded.png' })
    await other.getByTestId('room-expand').click()
    await expect(other.getByTestId('live-room-expanded')).toHaveCount(0)
    // Back in the post, it is the same room: nothing in it started over
    await page.getByTestId('room-expand').click()
    await expect(page.getByTestId('live-room-expanded')).toHaveCount(0)
    await expect(page.getByTestId('live-room-in-post')).toBeVisible(uiTimeout)
    await expect(page.getByTestId('room-camera')).toHaveAttribute('aria-pressed', 'true')

    // Raise hand: the second person's hand shows in the first browser, and comes down again
    await other.getByTestId('room-hand').click()
    await expect(page.getByTestId('room-hand-up')).toHaveCount(1, uiTimeout)
    await expect(other.getByTestId('room-hand-up')).toHaveCount(1)
    await other.getByTestId('room-hand').click()
    await expect(page.getByTestId('room-hand-up')).toHaveCount(0, uiTimeout)

    await other.screenshot({ path: 'e2e-screenshots/live-room-video.png' })

    // Leaving takes you back to the post, and the other person sees you go
    await page.getByTestId('room-leave').click()
    await expectBackAtPost(page)
    await expect(other.getByTestId('room-tile')).toHaveCount(1, uiTimeout)
    // The room's card in the Live rooms view says it is live
    await page.goto(`/groups/${GROUP_SLUG}/live-rooms`)
    await waitPastRootSessionLoading(page)
    const card = page.getByTestId('post-card').filter({ hasText: 'Main Studio' }).first()
    await expect(card.getByTestId('live-room-live')).toBeVisible(uiTimeout)
    await page.screenshot({ path: 'e2e-screenshots/live-rooms-view-live.png' })

    // A host ends the room: the other person is sent out, and the post shows it as past
    await page.goto(roomUrl)
    await waitPastRootSessionLoading(page)
    await comeIn(page)
    page.once('dialog', dialog => dialog.accept())
    await page.getByTestId('room-end').click()
    await expectBackAtPost(page)
    await expect(inPost(page)).toHaveAttribute('data-status', 'ended', uiTimeout)
    // The past room shows the picture taken while it was live, through a link that really serves it
    const picture = inPost(page).getByTestId('live-room-still')
    await expect(picture).toBeVisible(uiTimeout)
    await expect.poll(() => picture.evaluate(image => image.naturalWidth), uiTimeout).toBeGreaterThan(0)
    const address = await picture.getAttribute('src')
    expect((await page.request.get(address.split('?')[0])).status()).toBe(403)
    await page.screenshot({ path: 'e2e-screenshots/live-room-ended-with-picture.png' })
    await expect(other.getByTestId('live-room')).toHaveCount(0, uiTimeout)
    await second.close()
  })

  test('a steward records a room, and members can watch the recording afterwards', async ({ page }) => {
    test.setTimeout(420000)
    sql(`UPDATE groups SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{liveRooms}', '{"recording": true}'::jsonb) WHERE slug = '${GROUP_SLUG}'`)

    await openRoom(page, 'Recorded session', 'video')
    const roomUrl = page.url()
    await page.getByTestId('room-camera').click()
    await page.getByTestId('room-mic').click()
    await expect(page.getByTestId('room-recording-on')).toHaveCount(0)

    // Everyone in the room is told, from the provider's own state
    await page.getByTestId('room-record').click()
    await expect(page.getByTestId('room-recording-on')).toBeVisible({ timeout: 90000 })
    await expect(page.getByTestId('live-room')).toContainText('This room is being recorded')
    await page.screenshot({ path: 'e2e-screenshots/live-room-recording.png' })
    await page.waitForTimeout(20000)
    await page.getByTestId('room-record').click()
    await expect(page.getByTestId('room-recording-on')).toHaveCount(0, { timeout: 90000 })
    await page.getByTestId('room-leave').click()
    await expectBackAtPost(page)

    // The file is made by the provider, then copied into Hylo's storage as a private file
    await page.goto(`/groups/${GROUP_SLUG}/rooms`)
    await waitPastRootSessionLoading(page)
    const recording = page.getByTestId('live-room-recording').filter({ hasText: 'Recorded session' })
    await expect(recording).toBeVisible(uiTimeout)
    await expect(recording.getByTestId('live-room-recording-open')).toBeVisible({ timeout: 300000 })
    await page.screenshot({ path: 'e2e-screenshots/live-room-recordings-list.png' })

    // The link the server gives a member really serves the video, and the file's own address does not
    const linkResponse = page.waitForResponse(response => (response.request().postData() || '').includes('LiveRoomRecordingUrl'))
    const popup = page.waitForEvent('popup')
    await recording.getByTestId('live-room-recording-open').click()
    const { url } = (await (await linkResponse).json()).data.liveRoomRecordingUrl
    await (await popup).close()
    const served = await page.request.get(url, { headers: { Range: 'bytes=0-1023' } })
    expect([200, 206]).toContain(served.status())
    expect(served.headers()['content-type']).toContain('video')
    const unsigned = await page.request.get(url.split('?')[0])
    expect(unsigned.status()).toBe(403)

    // The room's own post offers the recording: its play button plays it there
    await page.goto(roomUrl)
    await waitPastRootSessionLoading(page)
    await inPost(page).getByTestId('live-room-watch').click()
    const player = page.getByTestId('live-room-recording-player').locator('video')
    await expect.poll(() => player.evaluate(video => video.readyState), uiTimeout).toBeGreaterThan(0)
    await page.screenshot({ path: 'e2e-screenshots/live-room-post-recording.png' })
    await page.goto(`/groups/${GROUP_SLUG}/rooms`)
    await waitPastRootSessionLoading(page)

    // A steward deletes it: it leaves the list, and the link stops working
    page.once('dialog', dialog => dialog.accept())
    await recording.getByTestId('live-room-recording-delete').click()
    await expect(recording).toHaveCount(0, uiTimeout)
    const gone = await page.request.get(url, { headers: { Range: 'bytes=0-1023' } })
    expect(gone.status()).toBe(404)
  })

  test('an audio room shows who is speaking and who is listening', async ({ page }) => {
    await openRoom(page, 'Study hall', 'audio')
    await expect(page.getByTestId('room-camera')).toHaveCount(0)
    await expect(page.getByTestId('room-listener')).toHaveCount(1)
    await expect(page.getByTestId('room-speaker')).toHaveCount(0)
    await page.getByTestId('room-mic').click()
    await expect(page.getByTestId('room-speaker')).toHaveCount(1, uiTimeout)
    await expect(page.getByTestId('room-listener')).toHaveCount(0)
    await page.screenshot({ path: 'e2e-screenshots/live-room-audio.png' })
    // Leave properly, so the provider's session ends and stops counting time
    await page.getByTestId('room-leave').click()
    await expectBackAtPost(page)
  })

  test('an audio room with a stage: a listener asks to speak, a host lets them up and moves them back', async ({ page, browser }) => {
    await openRoom(page, 'Town hall', 'audio', { stage: true })
    // Whoever opened the room is on the stage from the start
    await expect(page.getByTestId('room-speaker')).toHaveCount(1, uiTimeout)
    await expect(page.getByTestId('room-mic')).toBeVisible()
    const roomUrl = page.url()

    // The second browser is a different person: a seeded member of the group who is not a
    // steward, so the server lets them in as a listener. (The provider keeps one place on the
    // stage for each person, so the same person in two browsers would not show this.)
    const second = await browser.newContext({ storageState: { cookies: [], origins: [] }, ...media })
    try {
      const other = await second.newPage()
      await ensureHyloCookieConsent(other)
      const email = await gotoLoginAndWaitForEmail(other)
      await email.fill('e2e.track-viewer@hylo.test')
      await other.getByLabel('password', { exact: true }).fill('e2e-password-123')
      await other.getByRole('button', { name: /sign\s*in/i }).click()
      await expect(other.locator('#center-column-container')).toBeVisible({ timeout: 120000 })
      await other.goto(roomUrl)
      await waitPastRootSessionLoading(other)
      await comeIn(other)
      await expect(other.getByTestId('room-ask-to-speak')).toBeVisible(uiTimeout)
      await expect(other.getByTestId('room-mic')).toHaveCount(0)
      await expect(page.getByTestId('room-listener')).toHaveCount(1, uiTimeout)

      await other.getByTestId('room-ask-to-speak').click()
      await expect(page.getByTestId('room-stage-request')).toHaveCount(1, uiTimeout)
      await page.screenshot({ path: 'e2e-screenshots/live-room-stage-request.png' })

      await page.getByTestId('room-let-up').click()
      await expect(other.getByTestId('room-mic')).toBeVisible(uiTimeout)
      await expect(page.getByTestId('room-speaker')).toHaveCount(2, uiTimeout)
      await expect(page.getByTestId('room-stage-request')).toHaveCount(0)
      // Now on the stage, they can be heard
      await other.getByTestId('room-mic').click()
      await expect(page.locator('[data-room-audio] audio')).toHaveCount(1, uiTimeout)
      await other.screenshot({ path: 'e2e-screenshots/live-room-stage-speaker.png' })

      await page.getByTestId('room-move-down').click()
      await expect(other.getByTestId('room-ask-to-speak')).toBeVisible(uiTimeout)
      await expect(page.getByTestId('room-speaker')).toHaveCount(1, uiTimeout)
      await expect(page.locator('[data-room-audio] audio')).toHaveCount(0, uiTimeout)

      await other.getByTestId('room-leave').click()
      await expectBackAtPost(other)
    } finally {
      await second.close()
    }
    await page.getByTestId('room-leave').click()
    await expectBackAtPost(page)
  })

  // Last, and on its own: captions depend on the provider's speech service, which has its own
  // daily allowance, so a failure here says nothing about the rest of the room.
  test('what someone says arrives as live captions', async ({ page }) => {
    test.skip(!hasSpeech, 'needs the macOS `say` command to give the fake microphone something to say')
    // Captions are off until a steward turns them on
    sql(`UPDATE groups SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{liveRooms}', '{"captions": true}'::jsonb) WHERE slug = '${GROUP_SLUG}'`)
    await openRoom(page, 'Captioned room', 'video')
    await expect(page.getByTestId('room-captions-on')).toBeVisible()
    await page.getByTestId('room-mic').click()
    await page.getByRole('button', { name: 'Transcript' }).click()
    await expect(page.getByTestId('room-transcript-line').first()).toBeVisible({ timeout: 90000 })
    await expect(page.getByTestId('room-caption')).toBeVisible({ timeout: 30000 })
    await page.screenshot({ path: 'e2e-screenshots/live-room-captions.png' })
    await page.getByTestId('room-leave').click()
    await expectBackAtPost(page)
  })
})
