/**
 * The founder of a new group gets a setup checklist in the group menu (#1878), in the side menu
 * and in the card menu. Each test makes its own group, whose founder is the page's user.
 */
import { test, expect } from '@playwright/test'
import path from 'path'
import { graphql, newGroup } from './helpers/newGroup.js'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

test.describe.configure({ timeout: 240000 })
test.use({ storageState: 'e2e/.auth/session.json' })

const screenshotDir = process.env.E2E_SCREENSHOT_DIR || path.resolve(import.meta.dirname, 'screenshots')
const uiTimeout = { timeout: 60000 }
const isPhone = () => test.info().project.name === 'mobile-chrome'

const shot = (page, name) => page.screenshot({
  path: path.resolve(screenshotDir, `issue-1878-${name}-${isPhone() ? 'phone' : 'desktop'}.png`)
})

async function foundGroup (page, name, layout = 'two-column') {
  const group = await newGroup(page, `setup-${name}`)
  await graphql(page, 'mutation ($id: ID, $changes: GroupInput) { updateGroupSettings(id: $id, changes: $changes) { id } }', {
    id: group.id, changes: { name: 'Riverside Garden', settings: { layout } }
  })
  return group
}

/** Waits until the element has stopped moving and growing, and returns its box. */
async function settledBox (locator) {
  let last
  await expect.poll(async () => {
    const previous = last
    last = JSON.stringify(await locator.boundingBox())
    return last === previous
  }, { ...uiTimeout, intervals: [300] }).toBe(true)
  return JSON.parse(last)
}

/** The card, with the side menu opened first where it is a drawer. */
async function showCard (page) {
  const card = page.getByTestId('setup-checklist')
  await expect(card).toBeAttached(uiTimeout)
  if (!await card.evaluate(el => el.getBoundingClientRect().x >= 0)) {
    await page.getByTestId('view-header-nav-toggle').click()
  }
  await expect.poll(async () => (await card.boundingBox()).x, uiTimeout).toBeGreaterThanOrEqual(0)
  // Off the global navigation, whose labels come out over the menu while the mouse is on it
  await page.mouse.move(page.viewportSize().width - 1, 150)
  await settledBox(card)
  return card
}

/** Labels of the page's controls that are under the card, though not in it. */
function controlsUnderCard (page) {
  return page.getByTestId('setup-checklist').evaluate(card => {
    const box = card.getBoundingClientRect()
    const menu = card.closest('.ContextMenu, .ContextMenuGrid')
    return [...menu.querySelectorAll('a, button')].filter(control => {
      if (card.contains(control)) return false
      const { left, right, top, bottom, width } = control.getBoundingClientRect()
      return width > 0 && left < box.right && right > box.left && top < box.bottom && bottom > box.top
    }).map(control => control.ariaLabel || control.textContent)
  })
}

/** Whether a click in the middle of each of the card's buttons would land on it. */
async function expectCardClear (page) {
  expect(await controlsUnderCard(page)).toEqual([])
  await expect.poll(() => page.getByTestId('setup-checklist').evaluate(card => [...card.querySelectorAll('button')].filter(button => {
    const { x, y, width, height } = button.getBoundingClientRect()
    return !button.contains(document.elementFromPoint(x + width / 2, y + height / 2))
  }).map(button => button.ariaLabel || button.textContent))).toEqual([])
}

async function post (page, title) {
  const titleInput = page.getByTestId('post-editor-title')
  await expect(titleInput).toBeVisible(uiTimeout)
  await titleInput.fill(title)
  await page.getByTestId('post-editor-submit').click()
  await expect(page.getByTestId('post-editor')).toHaveCount(0, uiTimeout)
}

for (const [menu, layout] of [['side-menu', 'two-column'], ['card-menu', 'one-column']]) {
  test(`the ${menu} card ticks each item and stays away once dismissed`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const group = await foundGroup(page, menu, layout)
    await page.goto(`/groups/${group.slug}`)
    await waitPastRootSessionLoading(page)

    let card = await showCard(page)
    await expect(card).toContainText('0 of 3 done')
    await expectCardClear(page)
    await shot(page, `${menu}-0-of-3`)

    // Copying the link that every group starts with
    await page.getByTestId('setup-checklist-invite').click()
    const dialog = page.getByRole('dialog', { name: 'Invite People' })
    await dialog.getByText('Copy', { exact: true }).first().click()
    await expect(dialog.getByText('Copied!')).toBeVisible(uiTimeout)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    card = await showCard(page)
    await expect(card).toContainText('1 of 3 done')

    // The welcome post ticks when the composer closes, without a reload
    await page.getByTestId('setup-checklist-welcome-post').click()
    await expect(page).toHaveURL(/newPostType=discussion/)
    await post(page, 'Welcome to the garden')
    card = await showCard(page)
    await expect(card).toContainText('2 of 3 done', uiTimeout)

    await page.getByTestId('setup-checklist-first-event').click()
    await expect(page).toHaveURL(/newPostType=event/)
    await expect(page.getByTestId('post-editor-title')).toBeVisible(uiTimeout)
    await graphql(page, 'mutation ($data: PostInput) { createPost(data: $data) { id } }', {
      data: {
        type: 'event',
        title: 'First work day',
        details: '',
        groupIds: [group.id],
        startTime: new Date(Date.now() + 86400000).toISOString(),
        endTime: new Date(Date.now() + 90000000).toISOString()
      }
    })
    await page.goto(`/groups/${group.slug}`)
    await waitPastRootSessionLoading(page)
    card = await showCard(page)
    await expect(card).toContainText('3 of 3 done', uiTimeout)
    await expectCardClear(page)
    await shot(page, `${menu}-all-done`)

    const saved = page.waitForResponse(res => (res.request().postData() || '').includes('setupChecklistDismissedAt') &&
      (res.request().postData() || '').includes('UpdateMembershipSettings'))
    await card.getByRole('button', { name: 'Dismiss setup checklist' }).click()
    await expect(card).toHaveCount(0)
    await saved

    const requests = []
    page.on('request', req => { if ((req.postData() || '').includes('FetchGroupSetupChecklist')) requests.push(req.url()) })
    await page.goto(`/groups/${group.slug}`)
    await waitPastRootSessionLoading(page)
    await expect(page.getByText('Edit Menu').first()).toBeAttached(uiTimeout)
    await expect(card).toHaveCount(0)
    expect(requests).toEqual([])
  })
}

test('the card fits in German', async ({ page }) => {
  await page.addInitScript(() => { window.localStorage.setItem('hylo-i18n-lng', 'de') })
  for (const [menu, layout] of [['side-menu', 'two-column'], ['card-menu', 'one-column']]) {
    const group = await foundGroup(page, `de-${menu}`, layout)
    await page.goto(`/groups/${group.slug}`)
    await waitPastRootSessionLoading(page)
    const card = await showCard(page)
    await expect(card).toContainText('Bring deine Gruppe in Schwung')
    await expect(card).toContainText('0 von 3 erledigt')
    await expectCardClear(page)
    await shot(page, `${menu}-de`)
  }
})

test('the founder tour invitation and the card do not overlap', async ({ page }) => {
  // Tours don't offer themselves to automated browsers
  await page.addInitScript(() => {
    Object.defineProperty(window.Navigator.prototype, 'webdriver', { get: () => false, configurable: true })
  })
  const group = await foundGroup(page, 'tour')
  await page.goto(`/groups/${group.slug}?tourTest=true`)
  await waitPastRootSessionLoading(page)
  const card = await showCard(page)
  const invitation = page.getByRole('dialog', { name: 'Your group is ready — want a quick tour?' })
  await expect(invitation).toBeVisible(uiTimeout)
  // It grows into place, and takes itself away again after 15 seconds
  await expect.poll(async () => (await invitation.boundingBox()).width).toBeGreaterThan(200)
  const b = await settledBox(invitation)
  const a = await card.boundingBox()
  await shot(page, 'side-menu-with-tour')
  expect(a.y + a.height).toBeLessThanOrEqual(b.y)
})
