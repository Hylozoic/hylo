import { test, expect } from '@playwright/test'
import { execFileSync } from 'child_process'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'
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

test.use({
  ...media,
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }
})

function sql (query) {
  return execFileSync('psql', [process.env.E2E_DATABASE_URL, '-v', 'ON_ERROR_STOP=1', '-tAc', query], { encoding: 'utf8' }).trim()
}
const clearRooms = () => sql(`DELETE FROM live_rooms WHERE group_id = (SELECT id FROM groups WHERE slug = '${GROUP_SLUG}')`)

const openRoom = async (page, name, mode) => {
  await page.goto(`/groups/${GROUP_SLUG}/rooms`)
  await waitPastRootSessionLoading(page)
  await expect(page.getByTestId('live-rooms')).toBeVisible(uiTimeout)
  await page.getByTestId('open-room-name').fill(name)
  await page.getByTestId(`open-room-mode-${mode}`).click()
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

    await other.screenshot({ path: 'e2e-screenshots/live-room-video.png' })

    // Leaving takes you back to the list, and the other person sees you go
    await page.getByTestId('room-leave').click()
    await expect(page.getByTestId('live-rooms')).toBeVisible(uiTimeout)
    await expect(other.getByTestId('room-tile')).toHaveCount(1, uiTimeout)
    await second.close()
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
  })
})
