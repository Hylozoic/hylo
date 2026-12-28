import { test, expect } from '@playwright/test'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'

/**
 * Which page Hylo opens by number of groups, where /my goes, and the "New since your last visit"
 * divider in All My Groups (#1876). The seeded user is in many groups, so fewer groups are made by
 * trimming the memberships in the MeQuery response, which leaves the shared data alone.
 */

test.describe.configure({ timeout: 180000 })

const navTimeout = { timeout: 90000 }
const uiTimeout = { timeout: 60000 }

const isSpace = membership => membership.group?.type === 'space'

/** Changes the current user's response before the app sees it. */
async function patchMe (page, patch) {
  await page.route('**/noo/graphql', async route => {
    if (!/query MeQuery/.test(route.request().postData() || '')) return route.fallback()
    const response = await route.fetch()
    const json = await response.json()
    if (json?.data?.me) patch(json.data.me)
    await route.fulfill({ response, json })
  })
}

const keepGroups = count => me => {
  me.memberships = count === 0 ? [] : me.memberships.filter(m => !isSpace(m)).slice(0, count)
}

async function open (page, path) {
  await page.goto(path)
  await waitPastRootSessionLoading(page)
}

test.describe('landing page', () => {
  for (const [count, url] of [[0, /\/public\/groups$/], [1, /\/groups\/[^/]+/], [2, /\/groups\/[^/]+/], [3, /\/all\/all$/]]) {
    test(`in ${count} groups`, async ({ page }) => {
      let slugs = []
      await patchMe(page, me => {
        keepGroups(count)(me)
        slugs = me.memberships.map(m => m.group.slug)
      })
      await open(page, '/')
      await expect(page).toHaveURL(url, navTimeout)
      if (count === 1 || count === 2) {
        expect(slugs).toContain(new URL(page.url()).pathname.split('/')[2])
      }
    })
  }

  test('Back leaves the landing page, and a specific page is not redirected', async ({ page }) => {
    await open(page, '/my/saved-posts')
    await expect(page).toHaveURL(/\/my\/saved-posts$/, navTimeout)
    await open(page, '/')
    await expect(page).toHaveURL(/\/all\/all$/, navTimeout)
    await page.goBack()
    await expect(page).toHaveURL(/\/my\/saved-posts$/, navTimeout)
  })
})

test.describe('/my', () => {
  test('opens their own profile for someone in no groups, and Back works', async ({ page }) => {
    await patchMe(page, keepGroups(0))
    await open(page, '/my/saved-posts')
    await open(page, '/my')
    await expect(page).toHaveURL(/\/members\/\d+$/, navTimeout)
    await page.goBack()
    await expect(page).toHaveURL(/\/my\/saved-posts$/, navTimeout)
  })

  test('keeps the card grid for the card menu layout', async ({ page }) => {
    await patchMe(page, me => { me.settings = { ...me.settings, groupNavStyle: 'one-column' } })
    await open(page, '/my')
    await expect(page.locator('#center-column')).toBeVisible(uiTimeout)
    await expect(page).toHaveURL(/\/my$/, navTimeout)
  })
})

test.describe('New since your last visit', () => {
  const FEED = '/all/all?s=created&v=cards&t=all'

  /** Gives the feed three posts from two hours, two days and three days ago, by someone else. */
  async function mockFeed (page) {
    const hours = h => new Date(Date.now() - h * 3600000).toISOString()
    await page.route('**/noo/graphql', async route => {
      const body = route.request().postData() || ''
      if (!/PostsQuery/.test(body) || !/"context":"all"/.test(body)) return route.fallback()
      const response = await route.fetch()
      const json = await response.json()
      const template = json?.data?.posts?.items?.find(p => p.type !== 'chat_activity')
      if (template) {
        json.data.posts.hasMore = false
        json.data.posts.items = [2, 48, 72].map((h, i) => ({
          ...template,
          id: `${990001 + i}`,
          title: `Post from ${h} hours ago`,
          creator: { ...template.creator, id: '990009', name: 'Someone Else' },
          createdAt: hours(h),
          updatedAt: hours(h)
        }))
      }
      await route.fulfill({ response, json })
    })
  }

  /** A new tab that was last used `hoursAgo`. */
  async function openWithLastVisit (page, hoursAgo) {
    let personId
    await patchMe(page, me => { personId = me.id })
    await open(page, '/my/saved-posts')
    await expect.poll(() => personId, navTimeout).toBeTruthy()
    const time = Date.now() - hoursAgo * 3600000
    await page.addInitScript(([id, lastSeen]) => {
      if (window.sessionStorage.getItem('e2e-visit')) return
      window.sessionStorage.clear()
      window.sessionStorage.setItem('e2e-visit', '1')
      window.localStorage.setItem(`hylo-last-seen:${id}`, String(lastSeen))
    }, [personId, time])
    await mockFeed(page)
    await open(page, FEED)
    await expect(page.getByText('Post from 48 hours ago').first()).toBeVisible(uiTimeout)
  }

  test('sits between new and older posts and stays there after a reload', async ({ page }) => {
    await openWithLastVisit(page, 24)
    const divider = page.getByTestId('new-since-divider')

    const expectInPlace = async () => {
      await expect(divider).toBeVisible(uiTimeout)
      const top = async locator => (await locator.first().boundingBox()).y
      expect(await top(page.getByText('Post from 2 hours ago'))).toBeLessThan(await top(divider))
      expect(await top(divider)).toBeLessThan(await top(page.getByText('Post from 48 hours ago')))
    }
    await expectInPlace()

    await page.reload()
    await waitPastRootSessionLoading(page)
    await expectInPlace()
  })

  test('is not there when nothing is new', async ({ page }) => {
    await openWithLastVisit(page, 1)
    await expect(page.getByTestId('new-since-divider')).toHaveCount(0)
  })
})
