import { test, expect } from '@playwright/test'
import { execFileSync } from 'child_process'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'
import { canSeedHyloPro, grantHyloPro, revokeHyloPro } from './helpers/hyloProGrant.js'

/**
 * The live rooms screens that need no media provider: a steward's room
 * settings (saved for real), the group's usage page, and saved transcripts
 * (listed, searched, read and deleted). The room itself, which needs the real
 * provider, is covered by live-rooms-real.spec.js.
 * Requires the E2E seed's Administrator role for the login user on e2e-public-group.
 */

test.describe.configure({ timeout: 180000, mode: 'serial' })

const GROUP_SLUG = 'e2e-public-group'
const PRO_NOTE = 'e2e live rooms screens spec'
const uiTimeout = { timeout: 60000 }
const GROUP_ID = `(SELECT id FROM groups WHERE slug = '${GROUP_SLUG}')`

function sql (query) {
  return execFileSync('psql', [process.env.E2E_DATABASE_URL, '-v', 'ON_ERROR_STOP=1', '-tAc', query], { encoding: 'utf8' }).trim()
}

const reset = () => {
  sql(`DELETE FROM live_rooms WHERE group_id = ${GROUP_ID}`)
  sql(`DELETE FROM usage_totals WHERE group_id = ${GROUP_ID}`)
  sql(`UPDATE groups SET settings = COALESCE(settings, '{}'::jsonb) - 'liveRooms' WHERE slug = '${GROUP_SLUG}'`)
}

const lines = [
  { at: '2026-11-18T10:00:05.000Z', userId: null, name: 'Maria Alcantara', text: 'Welcome to the main studio.' },
  { at: '2026-11-18T10:00:20.000Z', userId: null, name: 'Glen Tanaka', text: 'This week we are looking at soil as a living system, and how water moves through the garden.' },
  { at: '2026-11-18T10:00:41.000Z', userId: null, name: 'Maria Alcantara', text: 'Bring your site maps on Thursday.' }
]

test.describe('live rooms screens', () => {
  test.skip(({ isMobile }) => isMobile, 'Checked on desktop for now')
  test.skip(!canSeedHyloPro, 'needs E2E_DATABASE_URL to give the group Hylo Pro')

  test.beforeAll(() => {
    reset()
    grantHyloPro(GROUP_SLUG, PRO_NOTE)
    // A room and a kept transcript, as a finished room with captions would have left them
    const roomId = sql(`INSERT INTO live_rooms (group_id, name, mode) VALUES (${GROUP_ID}, 'Main Studio', 'video') RETURNING id`).split('\n')[0]
    const text = lines.map(line => line.text).join('\n').toLowerCase().replace(/'/g, "''")
    sql(`INSERT INTO live_room_transcripts (room_id, group_id, provider_session_id, started_at, ended_at, lines, line_count, text)
         VALUES (${roomId}, ${GROUP_ID}, 'e2e-session-1', '2026-11-18T10:00:00Z', '2026-11-18T11:30:00Z', '${JSON.stringify(lines).replace(/'/g, "''")}'::jsonb, ${lines.length}, '${text}')`)
    sql(`INSERT INTO usage_totals (group_id, meter, period, quantity) VALUES
         (${GROUP_ID}, 'ai_tokens', date_trunc('month', now() at time zone 'utc')::date, 184000),
         (${GROUP_ID}, 'room_video_seconds', date_trunc('month', now() at time zone 'utc')::date, 27120),
         (${GROUP_ID}, 'storage_bytes', '1970-01-01', 1420000000)`)
  })
  test.afterAll(() => {
    reset()
    revokeHyloPro(PRO_NOTE)
  })

  test('a steward chooses how rooms work, and each choice is saved', async ({ page }) => {
    await page.goto(`/groups/${GROUP_SLUG}/settings/rooms`)
    await waitPastRootSessionLoading(page)
    const settings = page.getByTestId('live-rooms-settings')
    await expect(settings).toBeVisible(uiTimeout)
    await expect(settings).toContainText('Live rooms are on')
    await expect(settings.getByTestId('live-rooms-starters-stewards')).toHaveAttribute('aria-pressed', 'true')

    // Keeping transcripts is only offered once captions are on, which they are not to begin with
    await expect(settings.getByTestId('live-rooms-captions')).toHaveAttribute('aria-checked', 'false')
    await expect(settings.getByTestId('live-rooms-keep-transcripts')).toHaveCount(0)
    await settings.getByTestId('live-rooms-captions').click()
    await expect(settings.getByTestId('live-rooms-keep-transcripts')).toBeVisible(uiTimeout)
    await settings.getByTestId('live-rooms-keep-transcripts').click()
    await settings.getByTestId('live-rooms-starters-members').click()
    await expect(settings.getByTestId('live-rooms-starters-members')).toHaveAttribute('aria-pressed', 'true', uiTimeout)
    await settings.getByTestId('live-rooms-recording').click()
    await expect(settings.getByTestId('live-rooms-recording')).toHaveAttribute('aria-checked', 'true', uiTimeout)
    await page.screenshot({ path: 'e2e-screenshots/live-rooms-settings.png', fullPage: true })

    const saved = JSON.parse(sql(`SELECT settings->'liveRooms' FROM groups WHERE slug = '${GROUP_SLUG}'`))
    expect(saved).toMatchObject({ enabled: true, starters: 'members', captions: true, recording: true, keepTranscripts: true })
    expect(Date.parse(saved.keepTranscriptsSince)).toBeGreaterThan(Date.now() - 120000)

    // Turning captions off takes keeping transcripts with it
    await settings.getByTestId('live-rooms-captions').click()
    await expect(settings.getByTestId('live-rooms-keep-transcripts')).toHaveCount(0, uiTimeout)
    expect(JSON.parse(sql(`SELECT settings->'liveRooms' FROM groups WHERE slug = '${GROUP_SLUG}'`)).keepTranscripts).toBe(false)
  })

  test('the usage page shows what the group has used', async ({ page }) => {
    await page.goto(`/groups/${GROUP_SLUG}/settings/usage`)
    await waitPastRootSessionLoading(page)
    const usage = page.getByTestId('usage-settings')
    await expect(usage).toBeVisible(uiTimeout)
    await expect(usage.getByTestId('usage-meter-ai_tokens')).toContainText('184K')
    // 27,120 seconds is 452 minutes
    await expect(usage.getByTestId('usage-meter-room_video_seconds')).toContainText('452')
    await expect(usage.getByTestId('usage-meter-storage_bytes')).toContainText('1.4 GB')
    await expect(usage.getByTestId('usage-meter-caption_seconds')).toContainText('No limit set')
    await page.screenshot({ path: 'e2e-screenshots/usage-settings.png', fullPage: true })
  })

  test('members find, read and search a kept transcript, and a steward deletes it', async ({ page }) => {
    await page.goto(`/groups/${GROUP_SLUG}/rooms`)
    await waitPastRootSessionLoading(page)
    await expect(page.getByTestId('live-room-row').filter({ hasText: 'Main Studio' })).toBeVisible(uiTimeout)
    const transcripts = page.getByTestId('live-room-transcripts')
    await expect(transcripts.getByTestId('live-room-transcript')).toHaveCount(1, uiTimeout)

    await transcripts.getByTestId('live-room-transcripts-search').fill('compost')
    await transcripts.getByTestId('live-room-transcripts-search').press('Enter')
    await expect(transcripts).toContainText('Nothing found for “compost”.', uiTimeout)
    await transcripts.getByTestId('live-room-transcripts-search').fill('living system')
    await transcripts.getByTestId('live-room-transcripts-search').press('Enter')
    await expect(transcripts.getByTestId('live-room-transcript-snippet')).toContainText('Glen Tanaka', uiTimeout)
    await expect(transcripts.getByTestId('live-room-transcript-snippet')).toContainText('soil as a living system')
    await page.screenshot({ path: 'e2e-screenshots/live-rooms-transcripts.png', fullPage: true })

    await transcripts.getByTestId('live-room-transcript').click()
    const view = page.getByTestId('live-room-transcript-view')
    await expect(view.getByTestId('live-room-transcript-line')).toHaveCount(3, uiTimeout)
    await view.getByRole('textbox', { name: 'Find in this transcript' }).fill('thursday')
    await expect(view.getByTestId('live-room-transcript-line')).toHaveCount(1)
    await expect(view).toContainText('Bring your site maps on Thursday.')
    await view.getByRole('textbox', { name: 'Find in this transcript' }).fill('')
    await page.screenshot({ path: 'e2e-screenshots/live-rooms-transcript-view.png', fullPage: true })

    page.once('dialog', dialog => dialog.accept())
    await view.getByTestId('live-room-transcript-delete').click()
    await expect(page.getByTestId('live-rooms')).toBeVisible(uiTimeout)
    expect(sql(`SELECT count(*) FROM live_room_transcripts WHERE group_id = ${GROUP_ID}`)).toBe('0')
  })
})
