import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * A task with a location gets a marker on the map, the same orange marker as a project (#1770).
 * The markers are drawn by deck.gl on a canvas, so the test checks one the way a person finds it:
 * the map is centred on the task, and hovering the centre picks the marker and shows its title.
 * deck.gl only picks what it actually drew, so the tooltip appears only when the marker is drawn.
 * The markers sit on the Mapbox map, which draws nothing without a real token, so without one
 * (as in CI) the test stops after checking the task is loaded and listed in the map drawer.
 */

test.describe.configure({ timeout: 240000 })
// Headless Chromium only draws WebGL (Mapbox and deck.gl) with SwiftShader turned on
test.use({ launchOptions: { args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] } })

const uiTimeout = { timeout: 60000 }
const GROUP_SLUG = 'e2e-public-group'
const screenshotDir = path.resolve(import.meta.dirname, 'screenshots')
const isPhone = () => test.info().project.name === 'mobile-chrome'

// Vite takes the token from the environment first, then apps/web/.env; public Mapbox tokens start with pk.
function mapboxToken () {
  if (process.env.VITE_MAPBOX_TOKEN) return process.env.VITE_MAPBOX_TOKEN
  try {
    const env = fs.readFileSync(path.resolve(import.meta.dirname, '../.env'), 'utf8')
    return env.match(/^VITE_MAPBOX_TOKEN=(.*)$/m)?.[1].trim() || ''
  } catch {
    return ''
  }
}
const mapDraws = mapboxToken().startsWith('pk.')

async function graphql (page, query, variables) {
  const res = await page.request.post('/noo/graphql', { data: { query, variables } })
  const json = await res.json()
  if (json.errors) throw new Error(JSON.stringify(json.errors))
  return json.data
}

test('a task with a location has a project marker on the map', async ({ page }) => {
  const project = test.info().project.name
  const title = `Map task ${project} ${Date.now()}`
  // A spot in the open Pacific, different per project, so no other marker clusters with it
  const center = project === 'mobile-chrome' ? { lat: -12.5, lng: -141.5 } : { lat: -14.5, lng: -138.5 }

  const { group } = await graphql(page, 'query ($slug: String) { group(slug: $slug) { id } }', { slug: GROUP_SLUG })
  const { findOrCreateLocation: location } = await graphql(page,
    'mutation ($data: LocationInput) { findOrCreateLocation(data: $data) { id } }',
    { data: { center, fullText: `Pacific ${project}` } })
  await graphql(page, 'mutation ($data: PostInput) { createPost(data: $data) { id } }', {
    data: { type: 'task', title, groupIds: [group.id], locationId: location.id, location: `Pacific ${project}` }
  })

  // The pin query (500 at a time) must ask for tasks: without types the backend leaves them out.
  // Listen from before the page loads, but start the clock once it is up: loading alone can take
  // most of a minute late in a full run.
  const pinRequests = []
  page.on('request', req => {
    if (req.url().includes('/noo/graphql') && /"first":\s*500/.test(req.postData() || '')) pinRequests.push(req)
  })
  await page.goto(`/groups/${GROUP_SLUG}/map?center=${center.lat}%2C${center.lng}&zoom=11`)
  await waitPastRootSessionLoading(page)
  await expect.poll(() => pinRequests.length, uiTimeout).toBeGreaterThan(0)
  const variables = JSON.parse(pinRequests[0].postData()).variables
  expect(variables.types).toContain('task')

  // The drawer lists what the map loaded, so the task is there whether or not the map draws.
  // Phones start with the drawer closed.
  if (isPhone()) await page.getByTestId('drawer-toggle-button').click()
  await expect(page.getByRole('link').filter({ hasText: title })).toBeVisible(uiTimeout)
  if (!mapDraws) {
    test.info().annotations.push({ type: 'skipped', description: 'marker check needs a Mapbox token (VITE_MAPBOX_TOKEN)' })
    return
  }
  if (isPhone()) await page.getByRole('button', { name: 'Close Drawer' }).click()

  // The map canvas fills its container: hover its centre, where the task sits
  const canvas = page.locator('.mapboxgl-canvas')
  await expect(canvas).toBeVisible(uiTimeout)
  const tooltip = page.getByTestId('map-hover-tip').filter({ hasText: title })
  await expect.poll(async () => {
    const box = await canvas.boundingBox()
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    return tooltip.isVisible()
  }, uiTimeout).toBe(true)

  // The marker is the project's orange one: the pixel under it is orange
  const box = await canvas.boundingBox()
  const shot = await page.screenshot({ clip: { x: box.x + box.width / 2 - 2, y: box.y + box.height / 2 - 2, width: 4, height: 4 } })
  const [r, g, b] = await page.evaluate(async bytes => {
    const img = new window.Image()
    img.src = 'data:image/png;base64,' + bytes
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')
    ctx.drawImage(img, 0, 0)
    return Array.from(ctx.getImageData(2, 2, 1, 1).data)
  }, shot.toString('base64'))
  expect(r).toBeGreaterThan(200)
  expect(g).toBeGreaterThan(80)
  expect(g).toBeLessThan(180)
  expect(b).toBeLessThan(90)

  fs.mkdirSync(screenshotDir, { recursive: true })
  await page.screenshot({ path: path.resolve(screenshotDir, `issue-1770-r5-map-task-marker${isPhone() ? '-mobile' : ''}.png`) })
})
