import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { test, expect } from '@playwright/test'
import { ensureHyloCookieConsent } from './helpers/sessionAuth.js'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Issue #1897 — "Distance" in the Member Directory sorts by distance from the viewer, and is
 * only offered to a viewer with a location. Each project gets its own group and members.
 */

test.describe.configure({ mode: 'serial', timeout: 180000 })

// First render can be slow when several browsers hit a cold Vite dev server
const uiTimeout = { timeout: 60000 }
const PASSWORD = 'e2e-password-123'
const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')

const OAKLAND = ['Oakland, California', -122.27, 37.8]
// Name order and location text order both differ from the distance order
const MEMBERS = [
  ['Vera Viewer', ...OAKLAND],
  ['Alma Far', 'Auckland, New Zealand', 174.76, -36.85],
  ['Bruno Middle', 'Chicago, Illinois', -87.63, 41.88],
  ['Zoe Near', 'San Francisco, California', -122.42, 37.77],
  ['Carl Textonly', 'Oakland, California'],
  ['Nolan Nowhere']
]
const BY_DISTANCE = ['Vera Viewer', 'Zoe Near', 'Bruno Middle', 'Alma Far', 'Carl Textonly', 'Nolan Nowhere']
const BY_NAME = ['Alma Far', 'Bruno Middle', 'Carl Textonly', 'Nolan Nowhere', 'Vera Viewer', 'Zoe Near']

let slug
let emailFor

test.beforeAll(({ browserName }, testInfo) => {
  const dbUrl = process.env.E2E_DATABASE_URL
  if (!dbUrl || !/test/i.test(dbUrl)) throw new Error('E2E_DATABASE_URL must point at a test database')
  const key = `${testInfo.project.name}-${Date.now()}`
  slug = `distance-sort-${key}`
  emailFor = name => `${name.split(' ')[0].toLowerCase()}-${key}@hylo.test`

  const quote = value => value == null ? 'NULL' : `'${value}'`
  const memberSql = MEMBERS.map(([name, location, lng, lat]) => `
    WITH l AS (
      INSERT INTO locations (center, full_text, created_at, updated_at)
      SELECT ST_SetSRID(ST_MakePoint(${lng ?? 0}, ${lat ?? 0}), 4326), ${quote(location)}, now(), now()
      WHERE ${lng != null} RETURNING id
    ), u AS (
      INSERT INTO users (email, name, location, location_id, active, email_validated, created_at, updated_at, settings)
      SELECT '${emailFor(name)}', '${name}', ${quote(location)}, (SELECT id FROM l), true, true, now(), now(), settings
      FROM users WHERE email = 'e2e.user@hylo.test' RETURNING id
    ), a AS (
      INSERT INTO linked_account (user_id, provider_user_id, provider_key)
      SELECT u.id, la.provider_user_id, 'password' FROM u, linked_account la
      JOIN users seeded ON seeded.id = la.user_id
      WHERE seeded.email = 'e2e.user@hylo.test' AND la.provider_key = 'password'
    )
    INSERT INTO group_memberships (group_id, user_id, active, created_at, updated_at, settings)
    SELECT g.id, u.id, true, now(), now(), seeded.settings
    FROM u, groups g, group_memberships seeded
    JOIN users su ON su.id = seeded.user_id JOIN groups sg ON sg.id = seeded.group_id
    WHERE g.slug = '${slug}' AND su.email = 'e2e.user@hylo.test' AND sg.slug = 'e2e-public-group';`)

  const sql = `
    INSERT INTO groups (active, created_at, updated_at, name, slug, visibility, accessibility, settings, num_members, allow_in_public, home_route)
    VALUES (true, now(), now(), 'Distance Sort', '${slug}', 2, 1, '{}'::jsonb, ${MEMBERS.length}, false, '/members');
    INSERT INTO group_views (group_id, type, "order", created_at, updated_at)
    SELECT id, 'members', 0, now(), now() FROM groups WHERE slug = '${slug}';
    ${memberSql.join('\n')}`
  execFileSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-q', '-c', sql])
})

/** Signs in as one of the members and opens the directory in the list layout. */
async function openDirectoryAs (page, name, query = '') {
  await page.context().clearCookies()
  await ensureHyloCookieConsent(page)
  const res = await page.request.post('/noo/graphql', {
    data: {
      query: 'mutation ($email: String, $password: String) { login(email: $email, password: $password) { error me { id } } }',
      variables: { email: emailFor(name), password: PASSWORD }
    }
  })
  const { data } = await res.json()
  expect(data.login.error).toBeFalsy()

  await page.goto(`/groups/${slug}/members${query}`)
  await waitPastRootSessionLoading(page)
  await expect(page.getByTestId('member-card')).toHaveCount(MEMBERS.length, uiTimeout)
  await page.getByRole('button', { name: 'List', exact: true }).click()
}

async function expectOrder (page, names) {
  await expect(page.getByTestId('member-card')).toContainText(names, uiTimeout)
}

async function saveScreenshot (page, name) {
  fs.mkdirSync(screenshotDir, { recursive: true })
  await page.screenshot({ path: path.resolve(screenshotDir, `issue-1897-${name}-${test.info().project.name}.png`) })
}

const sortMenu = page => page.locator('#members-page').getByText(/^Sort by/)
const sortOption = (page, name) => page.locator('#members-page li').filter({ hasText: name })

test('Distance lists the nearest members first', async ({ page }) => {
  await openDirectoryAs(page, 'Vera Viewer')
  await expectOrder(page, BY_NAME)

  await sortMenu(page).click()
  await expect(sortOption(page, 'Distance')).toBeVisible()
  await saveScreenshot(page, 'menu-with-location')

  await sortOption(page, 'Distance').click()
  await expect(page).toHaveURL(/s=location/)
  await expect(sortMenu(page)).toHaveText('Sort by Distance')
  await expectOrder(page, BY_DISTANCE)
  await saveScreenshot(page, 'sorted-by-distance')
})

test('a viewer without a location gets the name order from a Distance link', async ({ page }) => {
  await openDirectoryAs(page, 'Carl Textonly', '?s=location')
  await expect(sortMenu(page)).toHaveText('Sort by Name')
  await expectOrder(page, BY_NAME)

  await sortMenu(page).click()
  await expect(sortOption(page, 'Join Date')).toBeVisible()
  await expect(sortOption(page, 'Distance')).toHaveCount(0)
  await saveScreenshot(page, 'menu-without-location')
})
