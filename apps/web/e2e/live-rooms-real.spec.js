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
 * Live rooms against the real media provider: a steward opens a room, two
 * browsers join it, and one's camera, microphone and chat message reach the
 * other. The browsers use Chromium's fake camera and microphone.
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
const clearRooms = () => sql(`DELETE FROM live_rooms WHERE group_id = (SELECT id FROM groups WHERE slug = '${GROUP_SLUG}')`)

const openRoom = async (page, name, mode, { stage = false } = {}) => {
  await page.goto(`/groups/${GROUP_SLUG}/rooms`)
  await waitPastRootSessionLoading(page)
  await expect(page.getByTestId('live-rooms')).toBeVisible(uiTimeout)
  await page.getByTestId('open-room-name').fill(name)
  await page.getByTestId(`open-room-mode-${mode}`).click()
  if (stage) await page.getByTestId('open-room-stage').check()
  await page.getByTestId('open-room-submit').click()
  const row = page.getByTestId('live-room-row').filter({ hasText: name })
  await expect(row).toBeVisible(uiTimeout)
  await row.getByTestId('live-room-join').click()
  await expect(page.getByTestId('live-room')).toBeVisible(uiTimeout)
}

test.describe('live rooms, real provider', () => {
  test.skip(({ isMobile }) => isMobile, 'The two-browser room test runs on desktop')
  test.skip(process.env.E2E_LIVE_ROOMS_REAL !== '1', 'set E2E_LIVE_ROOMS_REAL=1 to run against the real media provider')
  test.skip(!canSeedHyloPro, 'needs E2E_DATABASE_URL to give the group Hylo Pro')

  test.beforeAll(() => {
    clearRooms()
    grantHyloPro(GROUP_SLUG, PRO_NOTE)
  })
  test.afterAll(() => {
    clearRooms()
    revokeHyloPro(PRO_NOTE)
  })

  test('two people in a video room see, hear and message each other', async ({ page, browser }) => {
    await openRoom(page, 'Main Studio', 'video')
    await expect(page.getByTestId('live-room')).toContainText('You joined muted')
    await expect(page.getByTestId('room-tile')).toHaveCount(1)
    await expect(page.getByTestId('live-room')).toContainText('Nobody else is here yet')
    const roomUrl = page.url()

    const second = await browser.newContext({ storageState: './e2e/.auth/session.json', ...media })
    const other = await second.newPage()
    await other.goto(roomUrl)
    await waitPastRootSessionLoading(other)
    await expect(other.getByTestId('live-room')).toBeVisible(uiTimeout)
    await expect(page.getByTestId('room-tile')).toHaveCount(2, uiTimeout)
    await expect(other.getByTestId('room-tile')).toHaveCount(2, uiTimeout)

    // Camera: the first person's picture arrives in the second browser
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

    // Chat
    await page.getByTestId('room-chat-input').fill('Hello from the first browser')
    await page.getByTestId('room-chat-input').press('Enter')
    await expect(other.getByTestId('room-message').filter({ hasText: 'Hello from the first browser' })).toBeVisible(uiTimeout)

    // Raise hand: the second person's hand shows in the first browser, and comes down again
    await other.getByTestId('room-hand').click()
    await expect(page.getByTestId('room-hand-up')).toHaveCount(1, uiTimeout)
    await expect(other.getByTestId('room-hand-up')).toHaveCount(1)
    await other.getByTestId('room-hand').click()
    await expect(page.getByTestId('room-hand-up')).toHaveCount(0, uiTimeout)

    await other.screenshot({ path: 'e2e-screenshots/live-room-video.png' })

    // Leaving takes you back to the list, and the other person sees you go
    await page.getByTestId('room-leave').click()
    await expect(page.getByTestId('live-rooms')).toBeVisible(uiTimeout)
    await expect(other.getByTestId('room-tile')).toHaveCount(1, uiTimeout)
    // The list and the group menu say someone is still in the room
    await expect(page.getByTestId('live-room-row').filter({ hasText: 'Main Studio' }).getByTestId('live-room-live')).toBeVisible(uiTimeout)
    await expect(page.getByTestId('menu-live-rooms-count')).toBeVisible(uiTimeout)
    await page.screenshot({ path: 'e2e-screenshots/live-rooms-list-live.png' })
    await other.getByTestId('room-leave').click()
    await expect(other.getByTestId('live-rooms')).toBeVisible(uiTimeout)
    await second.close()
  })

  test('a steward records a room, and members can watch the recording afterwards', async ({ page }) => {
    test.setTimeout(420000)
    sql(`UPDATE groups SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{liveRooms}', '{"recording": true}'::jsonb) WHERE slug = '${GROUP_SLUG}'`)

    await openRoom(page, 'Recorded session', 'video')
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

    // The file is made by the provider, then copied into Hylo's storage as a private file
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
    await expect(page.getByTestId('live-rooms')).toBeVisible(uiTimeout)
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
      await expect(other.getByTestId('live-room')).toBeVisible(uiTimeout)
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
      await expect(other.getByTestId('live-rooms')).toBeVisible(uiTimeout)
    } finally {
      await second.close()
    }
    await page.getByTestId('room-leave').click()
    await expect(page.getByTestId('live-rooms')).toBeVisible(uiTimeout)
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
    await expect(page.getByTestId('live-rooms')).toBeVisible(uiTimeout)
  })
})
