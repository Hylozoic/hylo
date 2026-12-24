import { test, expect } from '@playwright/test'
import { execFileSync } from 'child_process'
import { waitPastRootSessionLoading } from './helpers/waitPastRootSessionLoading.js'
import { canSeedHyloPro, grantHyloPro, revokeHyloPro } from './helpers/hyloProGrant.js'

/**
 * The live room itself, laid out: full screen over the navigation, the side
 * panel opened and closed, each layout, a phone, what a host can do to others
 * (mute, stop a screen share, allow someone to share) and what someone coming
 * in is asked (their camera). Also the room post's header: its name first,
 * then who hosts it.
 *
 * There are no media provider credentials in CI, so the provider's SDK is
 * replaced in the browser by a small stand-in (FAKE_SDK) with a few people in
 * the room drawn on canvases, and joinLiveRoom is answered here. Everything
 * else (the post, the group, its settings) is real. live-rooms-real.spec.js
 * covers the real provider where credentials exist.
 * Requires the E2E seed's Administrator role for the login user on e2e-private-group.
 */

test.describe.configure({ timeout: 180000, mode: 'serial' })

const GROUP_SLUG = 'e2e-private-group'
const PRO_NOTE = 'e2e live room layout spec'
const ROOM_NAME = 'E2E Layout Studio'
const uiTimeout = { timeout: 60000 }
const GROUP_ID = `(SELECT id FROM groups WHERE slug = '${GROUP_SLUG}')`
const SHOTS = 'e2e-screenshots'

function sql (query) {
  return execFileSync('psql', [process.env.E2E_DATABASE_URL, '-v', 'ON_ERROR_STOP=1', '-tAc', query], { encoding: 'utf8' }).trim()
}

const reset = () => {
  sql(`UPDATE posts SET active = false WHERE type = 'live_room' AND name = '${ROOM_NAME}'`)
  sql(`DELETE FROM live_rooms WHERE group_id = ${GROUP_ID} AND name = '${ROOM_NAME}'`)
  sql(`UPDATE groups SET settings = COALESCE(settings, '{}'::jsonb) - 'liveRooms' WHERE slug = '${GROUP_SLUG}'`)
}

// A stand-in for @cloudflare/realtimekit: the same shape as far as RoomScreen uses it.
// window.__fakeRoom says who is sharing, whether this person may share, and who asks to.
const FAKE_SDK = `
const config = window.__fakeRoom || {}
const calls = window.__fakeRoomCalls = []
function emitter (target = {}) {
  const listeners = {}
  target.on = target.addListener = (event, fn) => { (listeners[event] = listeners[event] || []).push(fn) }
  target.removeListener = (event, fn) => { listeners[event] = (listeners[event] || []).filter(f => f !== fn) }
  target.emit = (event, payload) => { [...(listeners[event] || []), ...(listeners['*'] || [])].forEach(fn => fn(payload)) }
  return target
}
function canvasTrack (label, color, { width = 640, height = 360, slides = false } = {}) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  const draw = () => {
    context.fillStyle = color
    context.fillRect(0, 0, width, height)
    context.fillStyle = 'rgba(255,255,255,0.9)'
    if (slides) {
      context.font = 'bold 56px sans-serif'
      context.fillText('Soil as a living system', 60, 140)
      context.font = '32px sans-serif'
      ;['Water moves through the garden', 'Roots, fungi and microbes', 'Bring your site maps on Thursday'].forEach((line, i) => context.fillText('• ' + line, 80, 240 + i * 60))
    } else {
      context.beginPath()
      context.arc(width / 2, height / 2 - 20, 70, 0, Math.PI * 2)
      context.fill()
      context.font = 'bold 28px sans-serif'
      context.textAlign = 'center'
      context.fillText(label, width / 2, height - 40)
      context.textAlign = 'start'
    }
    requestAnimationFrame(draw)
  }
  draw()
  return canvas.captureStream(10).getVideoTracks()[0]
}
function person (id, name, color, extra = {}) {
  const track = canvasTrack(name, color)
  return emitter({
    id,
    userId: 'u-' + id,
    name,
    picture: null,
    videoEnabled: true,
    audioEnabled: false,
    screenShareEnabled: false,
    screenShareTracks: {},
    stageStatus: 'ON_STAGE',
    videoTrack: track,
    registerVideoElement (element) { element.srcObject = new MediaStream([track]); element.play().catch(() => {}) },
    deregisterVideoElement (element) { if (element) element.srcObject = null },
    async disableAudio () { calls.push('mute:' + id); this.audioEnabled = false; joined.emit('*') },
    ...extra
  })
}
const others = [
  person('p1', 'Maria Alcantara', '#2f6b4f', { audioEnabled: true }),
  person('p2', 'Glen Tanaka', '#3d4f8a', { audioEnabled: true }),
  person('p3', 'Ada Okafor', '#7a4a2f'),
  person('p4', 'Sam Rivera', '#5b3a6e'),
  person('p5', 'Lee Chen', '#2f5f6b')
]
if (config.sharer) {
  const sharer = others.find(p => p.id === config.sharer)
  sharer.screenShareEnabled = true
  sharer.screenShareTracks = { video: canvasTrack('', '#1d2733', { width: 1280, height: 720, slides: true }) }
}
const joined = emitter({ toArray: () => others.slice(0, config.people ?? others.length) })
const participants = emitter({
  joined,
  lastActiveSpeaker: 'p2',
  async broadcastMessage (type, payload) { calls.push('broadcast:' + type + ':' + JSON.stringify(payload)) },
  async updatePermissions (ids, patch) { calls.push('permissions:' + ids.join(',') + ':' + JSON.stringify(patch)) },
  async kickAll () {}
})
const permissions = emitter({ canProduceScreenshare: config.canShare === false ? 'NOT_ALLOWED' : 'ALLOWED', canProduceAudio: config.canSpeak === false ? 'NOT_ALLOWED' : 'ALLOWED', chatPublic: { canSend: true } })
export default class RealtimeKitClient {
  static async init ({ defaults }) {
    window.__fakeRoomInits = (window.__fakeRoomInits || 0) + 1
    const selfTrack = canvasTrack('You', '#444444')
    const self = emitter({
      id: 'self',
      userId: 'u-self',
      name: 'E2E Steward',
      picture: config.selfPicture || null,
      videoEnabled: !!config.selfVideo,
      audioEnabled: !!defaults.audio,
      screenShareEnabled: false,
      screenShareTracks: {},
      permissions,
      registerVideoElement (element) { element.srcObject = new MediaStream([selfTrack]); element.play().catch(() => {}) },
      deregisterVideoElement (element) { if (element) element.srcObject = null },
      async enableAudio () { this.audioEnabled = true; this.emit('*') },
      async disableAudio () { this.audioEnabled = false; this.emit('*') },
      async enableVideo () { this.videoEnabled = true; this.emit('*') },
      async disableVideo () { this.videoEnabled = false; this.emit('*') },
      async enableScreenShare () {},
      async disableScreenShare () {}
    })
    window.__fakeRoomJoinedWithAudio = !!defaults.audio
    const meeting = {
      self,
      participants,
      chat: emitter({ messages: [], async sendTextMessage () {} }),
      meta: emitter({}),
      recording: emitter({ recordingState: 'IDLE' }),
      async join () {
        setTimeout(() => {
          participants.emit('activeSpeaker', { peerId: 'p2' })
          for (const peerId of config.asksToShare || []) participants.emit('broadcastedMessage', { type: 'hylo:share', payload: { kind: 'ask', peerId, asked: true } })
          for (const peerId of config.handsUp || []) participants.emit('broadcastedMessage', { type: 'hylo:hand', payload: { peerId, raised: true } })
        }, 300)
      },
      async leave () {}
    }
    return meeting
  }
}
`

// What joinLiveRoom would answer, for this room and this person
function joinAnswer (roomId, extra = {}) {
  return {
    room: { id: String(roomId), name: ROOM_NAME, mode: 'video', speakers: 'open' },
    authToken: 'e2e-fake-token',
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

// joinError: a GraphQL error to answer joinLiveRoom with (or a list, answered in turn, then the room).
// guests: what checkLiveRoomGuests answers, one after another.
async function fakeTheRoom (page, { room = {}, join = {}, joinError, guests } = {}) {
  const counts = { joins: 0, knockAnswers: [] }
  const joinErrors = Array.isArray(joinError) ? [...joinError] : null
  await page.addInitScript(config => { window.__fakeRoom = config }, room)
  await page.route('**/@cloudflare_realtimekit.js*', route => route.fulfill({ contentType: 'application/javascript', body: FAKE_SDK }))
  const answers = [...(guests || [])]
  await page.route('**/noo/graphql', async route => {
    const body = route.request().postData() || ''
    if (body.includes('CheckLiveRoomGuests') && guests) {
      const answer = answers.length > 1 ? answers.shift() : answers[0]
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { checkLiveRoomGuests: answer } }) })
    }
    if (body.includes('AnswerLiveRoomKnock')) {
      counts.knockAnswers.push(JSON.parse(body).variables)
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { answerLiveRoomKnock: { success: true } } }) })
    }
    if (!body.includes('JoinLiveRoom')) return route.fallback()
    counts.joins++
    if (joinErrors) {
      const next = joinErrors.shift()
      if (next) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { joinLiveRoom: null }, errors: [next] }) })
    } else if (joinError) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { joinLiveRoom: null }, errors: [joinError] }) })
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { joinLiveRoom: joinAnswer(roomIdOf(), join) } }) })
  })
  return counts
}

// Full screen is on top of everything: it fills the viewport, and what is drawn at its centre and
// corners belongs to it (nothing of the post, its dialog, the navigation or the menu shows through)
async function expectFullScreenOnTop (page) {
  const modal = page.getByTestId('live-room-fullscreen')
  await expect(modal).toBeVisible(uiTimeout)
  await expect(modal).toHaveAttribute('role', 'dialog')
  await expect(modal).toHaveAttribute('aria-modal', 'true')
  await expect(modal).toHaveAttribute('aria-label', ROOM_NAME)
  const viewport = page.viewportSize()
  expect(await modal.boundingBox()).toMatchObject({ x: 0, y: 0, width: viewport.width, height: viewport.height })
  // Asked again for a moment, while the room settles into the modal after the click
  await expect(async () => {
    const onTop = await page.evaluate(({ width, height }) => {
      const modal = document.querySelector('[data-testid=live-room-fullscreen]')
      return [[width / 2, height / 2], [2, 2], [width - 3, 2], [2, height - 3], [width - 3, height - 3]]
        .map(([x, y]) => ({ x, y, inside: !!modal?.contains(document.elementFromPoint(x, y)), what: document.elementFromPoint(x, y)?.className?.toString().slice(0, 60) }))
    }, viewport)
    expect(onTop.filter(point => !point.inside)).toEqual([])
  }).toPass({ timeout: 3000 })
}

// Whether something opened from inside full screen is drawn above it, at its own centre
async function expectAbove (page, locator) {
  await expect(locator).toBeVisible(uiTimeout)
  const box = await locator.boundingBox()
  const handle = await locator.elementHandle()
  expect(await page.evaluate(({ el, x, y }) => el.contains(document.elementFromPoint(x, y)), { el: handle, x: box.x + box.width / 2, y: box.y + box.height / 2 })).toBe(true)
}

let postId
const roomIdOf = () => sql(`SELECT id FROM live_rooms WHERE post_id = ${postId}`)

// The room's post, made once through the API as the logged-in steward
async function ensurePost (page) {
  if (postId) return
  await page.goto(`/groups/${GROUP_SLUG}`)
  await waitPastRootSessionLoading(page)
  const groupId = sql(`SELECT id FROM groups WHERE slug = '${GROUP_SLUG}'`)
  postId = await page.evaluate(async ({ groupId, name }) => {
    const response = await fetch('/noo/graphql', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: `mutation { createPost(data: { type: "live_room", title: ${JSON.stringify(name)}, groupIds: ["${groupId}"], liveRoomMode: "video" }) { id } }` })
    })
    const json = await response.json()
    if (!json.data?.createPost?.id) throw new Error(JSON.stringify(json.errors || json))
    return json.data.createPost.id
  }, { groupId, name: ROOM_NAME })
}

async function openRoom (page) {
  await ensurePost(page)
  await page.goto(`/groups/${GROUP_SLUG}/post/${postId}`)
  await waitPastRootSessionLoading(page)
  const media = page.locator('[data-testid=live-room-media][data-variant=detail]')
  await expect(media).toBeVisible(uiTimeout)
  await media.getByTestId('live-room-join').click()
  await expect(page.getByTestId('live-room')).toBeVisible(uiTimeout)
  return page.getByTestId('live-room')
}

test.describe('a live room, laid out', () => {
  test.skip(({ isMobile }) => isMobile, 'Phone sizes are set inside the tests')
  test.skip(!canSeedHyloPro, 'needs E2E_DATABASE_URL to give the group Hylo Pro')

  test.beforeAll(() => {
    reset()
    grantHyloPro(GROUP_SLUG, PRO_NOTE)
  })
  test.afterAll(() => {
    reset()
    revokeHyloPro(PRO_NOTE)
  })

  test('the room post leads with its name, and says who hosts it', async ({ page }) => {
    await ensurePost(page)
    await page.goto(`/groups/${GROUP_SLUG}/post/${postId}`)
    await waitPastRootSessionLoading(page)
    const title = page.getByTestId('live-room-post-title').first()
    await expect(title).toHaveText(ROOM_NAME, uiTimeout)
    await expect(page.getByTestId('live-room-hosted-by').first()).toContainText('Hosted by')
    await page.screenshot({ path: `${SHOTS}/pr-1835-room-post-header.png` })
  })

  test('full screen covers the navigation; a host can stop a share, mute someone and allow a request to share', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await fakeTheRoom(page, { room: { sharer: 'p3', asksToShare: ['p4'] } })
    const room = await openRoom(page)
    // In its post, the post's header names the room and its host; the room's own header only counts who is here
    await expect(room.getByTestId('room-count')).toContainText('here')
    await expect(room.getByTestId('room-title')).toHaveCount(0)
    await expect(room.getByTestId('room-hosted-by')).toHaveCount(0)

    await room.getByTestId('room-expand').click()
    const expanded = page.getByTestId('live-room-expanded')
    await expect(expanded).toBeVisible()
    // Full screen has no post header, so the room's own says what it is and who hosts it
    await expect(room.getByTestId('room-title')).toHaveText(ROOM_NAME)
    await expect(room.getByTestId('room-hosted-by')).toContainText('Hosted by')
    // It fills the window: nothing of the navigation or group menu is left beside it
    const box = await expanded.boundingBox()
    expect(box).toMatchObject({ x: 0, y: 0, width: 1440, height: 900 })
    // A shared screen is the main view, everyone else in a strip
    await expect(room).toHaveAttribute('data-layout', 'spotlight')
    await expect(room.getByTestId('room-screen-share')).toContainText('Ada Okafor is sharing their screen')
    await expect(room.getByTestId('room-share-request')).toContainText('Sam Rivera asked to share their screen', uiTimeout)
    await page.screenshot({ path: `${SHOTS}/pr-1835-room-fullscreen-host.png` })

    await room.getByTestId('room-share-allow').click()
    await expect(room.getByTestId('room-share-request')).toHaveCount(0)
    await room.getByTestId('room-stop-share').click()
    await room.getByTestId('room-panel-people').click()
    await room.getByTestId('room-person').filter({ hasText: 'Maria Alcantara' }).getByTestId('room-mute-person').click()
    await expect(room.getByTestId('room-person').filter({ hasText: 'Maria Alcantara' }).getByTestId('room-mute-person')).toHaveCount(0)
    const calls = await page.evaluate(() => window.__fakeRoomCalls)
    expect(calls).toContain('permissions:p4:{"media":{"screenshare":{"canProduce":1}}}')
    expect(calls).toContain('permissions:p3:{"media":{"screenshare":{"canProduce":2}}}')
    expect(calls).toContain('mute:p1')
    await page.screenshot({ path: `${SHOTS}/pr-1835-room-host-people.png` })

    // Escape leaves full screen
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('live-room-expanded')).toHaveCount(0)
  })

  test('full screen from the post dialog in the Live rooms view is a modal over everything, and the call carries on', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const counts = await fakeTheRoom(page, { room: { sharer: 'p3', asksToShare: ['p4'] } })
    await ensurePost(page)
    await page.goto(`/groups/${GROUP_SLUG}/live-rooms`)
    await waitPastRootSessionLoading(page)
    await page.getByTestId('post-card').filter({ hasText: ROOM_NAME }).first().getByTestId('live-room-join').click()
    const dialog = page.locator('.PostDialog-Content')
    await expect(dialog).toBeVisible(uiTimeout)
    await dialog.locator('[data-testid=live-room-media][data-variant=detail]').getByTestId('live-room-join').click()
    const room = page.getByTestId('live-room')
    await expect(room).toBeVisible(uiTimeout)
    // The room's element and the shared screen's video, marked, to show they are the same ones after
    // going full screen and back: moved, never drawn again
    await room.evaluate(element => { element.dataset.e2eMark = 'kept' })
    await room.getByTestId('room-screen-share').locator('video').evaluate(video => { video.dataset.e2eMark = 'kept' })
    // The room's name and host are said once, by the post's header
    await expect(dialog.getByTestId('live-room-post-title')).toHaveText(ROOM_NAME)
    await expect(dialog.getByTestId('live-room-hosted-by')).toHaveCount(1)
    await expect(room.getByTestId('room-title')).toHaveCount(0)
    await expect(room.getByTestId('room-hosted-by')).toHaveCount(0)
    await page.screenshot({ path: `${SHOTS}/pr-1835-r3-dialog-before.png` })
    await dialog.screenshot({ path: `${SHOTS}/pr-1835-r5-dialog-room.png` })
    const bodyOverflow = await page.evaluate(() => document.body.style.overflow)

    await room.getByTestId('room-expand').click()
    await expectFullScreenOnTop(page)
    await expect(page.getByTestId('live-room-fullscreen').getByTestId('live-room')).toBeVisible()
    // Focus moved into it, and the page behind does not scroll
    expect(await page.evaluate(() => document.querySelector('[data-testid=live-room-fullscreen]').contains(document.activeElement))).toBe(true)
    expect(await page.evaluate(() => getComputedStyle(document.body).overflow)).toBe('hidden')
    await expect(room.getByTestId('room-share-request')).toBeVisible(uiTimeout)
    await expect(room.getByTestId('room-screen-share').locator('video[data-e2e-mark=kept]')).toHaveCount(1)
    await page.screenshot({ path: `${SHOTS}/pr-1835-r3-dialog-fullscreen.png` })

    // What opens from inside full screen is drawn above it
    await room.getByTestId('room-layout').click()
    await expectAbove(page, room.getByTestId('room-layout-menu'))
    await page.screenshot({ path: `${SHOTS}/pr-1835-r3-fullscreen-layout-menu.png` })
    await room.getByTestId('room-layout-grid').click()
    await room.getByTestId('room-panel-people').click()
    await expectAbove(page, room.getByTestId('room-person').filter({ hasText: 'Maria Alcantara' }).getByTestId('room-mute-person'))
    await room.getByTestId('room-panel-chat').click()
    await room.getByTestId('comment-toolbar-toggle').click()
    await room.getByTestId('editor-toolbar-emoji-button').click()
    await expectAbove(page, page.getByTestId('editor-toolbar-emoji-button-picker'))
    await page.screenshot({ path: `${SHOTS}/pr-1835-r3-fullscreen-emoji-picker.png` })
    await page.keyboard.press('Escape')

    // The exit button leaves full screen; the call was never joined again and its media were kept
    await page.getByTestId('live-room-fullscreen').getByTestId('room-expand').click()
    await expect(page.getByTestId('live-room-fullscreen')).toHaveCount(0)
    await expect(dialog).toBeVisible()
    // The page's own scrolling is as it was
    expect(await page.evaluate(() => document.body.style.overflow)).toBe(bodyOverflow)
    expect(counts.joins).toBe(1)
    expect(await page.evaluate(() => window.__fakeRoomInits)).toBe(1)
    await expect(page.locator('[data-testid=live-room][data-e2e-mark=kept]')).toHaveCount(1)
    await page.screenshot({ path: `${SHOTS}/pr-1835-r3-dialog-after.png` })

    // Escape leaves full screen without closing the post dialog (and the call in it)
    await room.getByTestId('room-expand').click()
    await expectFullScreenOnTop(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('live-room-fullscreen')).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await expect(room).toBeVisible()
    expect(counts.joins).toBe(1)
  })

  test('full screen from the room post\'s own page is a modal over everything, and Escape leaves it', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const counts = await fakeTheRoom(page, {})
    const room = await openRoom(page)
    await room.getByTestId('room-expand').click()
    await expectFullScreenOnTop(page)
    await page.screenshot({ path: `${SHOTS}/pr-1835-r3-post-page-fullscreen.png` })
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('live-room-fullscreen')).toHaveCount(0)
    await expect(room).toBeVisible()
    expect(counts.joins).toBe(1)
    expect(await page.evaluate(() => window.__fakeRoomInits)).toBe(1)
  })

  test('the post editor sets a room\'s own settings, starting from the group\'s', async ({ page }) => {
    sql(`UPDATE groups SET settings = COALESCE(settings, '{}'::jsonb) - 'liveRoomOverrides' WHERE slug = '${GROUP_SLUG}'`)
    await page.goto(`/groups/${GROUP_SLUG}/all?create=post&newPostType=live_room`)
    await waitPastRootSessionLoading(page)
    const modal = page.locator('#create-modal-content')
    await expect(modal.getByTestId('live-room-options')).toBeVisible(uiTimeout)
    await modal.getByTestId('post-editor-title').fill(`${ROOM_NAME} town hall`)
    await expect(modal.getByTestId('live-room-settings-toggle')).toContainText('Use the group’s settings')
    await modal.getByTestId('live-room-settings-toggle').click()
    await modal.getByTestId('live-room-setting-screenShare').selectOption('hosts')
    await modal.getByTestId('live-room-setting-micOnJoin').selectOption('muted')
    await modal.getByTestId('live-room-setting-chat').selectOption('hosts')
    await expect(modal.getByTestId('live-room-settings-toggle')).toContainText('Changed for this room: 3')
    await modal.getByTestId('live-room-options').screenshot({ path: `${SHOTS}/pr-1835-r4-editor-room-settings.png` })
    const saved = page.waitForResponse(res => res.url().includes('/noo/graphql') && (res.request().postData() || '').includes('CreatePost'))
    await modal.getByTestId('post-editor-submit').click()
    expect((await (await saved).json()).errors).toBeUndefined()
    const roomId = sql(`SELECT id FROM live_rooms WHERE name = '${ROOM_NAME} town hall'`)
    expect(JSON.parse(sql(`SELECT settings->'liveRoomOverrides'->'${roomId}' FROM groups WHERE slug = '${GROUP_SLUG}'`))).toEqual({ screenShare: 'hosts', micOnJoin: 'muted', chat: 'hosts' })
    sql(`UPDATE posts SET active = false WHERE name = '${ROOM_NAME} town hall'`)
    sql(`DELETE FROM live_rooms WHERE name = '${ROOM_NAME} town hall'`)
  })

  test('a guest knocks and waits, and is let in once a member admits them', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const knocking = { message: 'Waiting for someone to let you in', extensions: { code: 'LIVE_ROOM_KNOCKING' } }
    const counts = await fakeTheRoom(page, { join: { role: 'participant', guarded: true, member: false }, joinError: [knocking, knocking] })
    await ensurePost(page)
    await page.goto(`/groups/${GROUP_SLUG}/post/${postId}`)
    await waitPastRootSessionLoading(page)
    await page.locator('[data-testid=live-room-media][data-variant=detail]').getByTestId('live-room-join').click()
    await expect(page.getByTestId('live-room-knocking')).toContainText('Waiting for someone to let you in', uiTimeout)
    await page.screenshot({ path: `${SHOTS}/pr-1835-r4-knock-guest.png` })
    // Asked again every few seconds; let in on the third
    await expect(page.getByTestId('live-room')).toBeVisible({ timeout: 30000 })
    expect(counts.joins).toBe(3)
  })

  test('a guest who is turned away is told', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await fakeTheRoom(page, { joinError: { message: 'You were not let into this room this time', extensions: { code: 'LIVE_ROOM_KNOCK_DENIED' } } })
    await ensurePost(page)
    await page.goto(`/groups/${GROUP_SLUG}/post/${postId}`)
    await waitPastRootSessionLoading(page)
    await page.locator('[data-testid=live-room-media][data-variant=detail]').getByTestId('live-room-join').click()
    await expect(page.getByTestId('live-room-status')).toContainText('You were not let in this time.', uiTimeout)
  })

  test('members in the room see who is knocking, and admit or deny them', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const counts = await fakeTheRoom(page, {
      join: { guarded: true, member: true },
      guests: [{ guarded: true, memberPresent: true, guests: 0, closesAt: null, closed: false, knock: true, knocks: [{ userId: '901', name: 'Gus Guest' }, { userId: '902', name: 'Vera Visitor' }] }]
    })
    const room = await openRoom(page)
    await expect(room.getByTestId('room-knock')).toHaveCount(2, uiTimeout)
    await expect(room.getByTestId('room-knocks')).toContainText('Gus Guest wants to join')
    await page.screenshot({ path: `${SHOTS}/pr-1835-r4-knock-host.png` })
    await room.getByTestId('room-knock').filter({ hasText: 'Gus Guest' }).getByTestId('room-knock-admit').click()
    await room.getByTestId('room-knock').filter({ hasText: 'Vera Visitor' }).getByTestId('room-knock-deny').click()
    await expect(room.getByTestId('room-knock')).toHaveCount(0)
    expect(counts.knockAnswers).toEqual([{ roomId: roomIdOf(), guestId: '901', admit: true }, { roomId: roomIdOf(), guestId: '902', admit: false }])
  })

  test('where the room\'s chat is off, the chat says so instead of offering a box', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await ensurePost(page)
    sql(`UPDATE groups SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{liveRoomOverrides}', jsonb_build_object('${roomIdOf()}', '{"chat": "off"}'::jsonb)) WHERE slug = '${GROUP_SLUG}'`)
    try {
      await fakeTheRoom(page, { join: { chat: 'off', canChat: false } })
      const room = await openRoom(page)
      await room.getByTestId('room-expand').click()
      await expect(room.getByTestId('comments-room-chat-closed')).toContainText('Chat is off in this room', uiTimeout)
      await page.screenshot({ path: `${SHOTS}/pr-1835-r4-chat-off.png` })
    } finally {
      sql(`UPDATE groups SET settings = COALESCE(settings, '{}'::jsonb) - 'liveRoomOverrides' WHERE slug = '${GROUP_SLUG}'`)
    }
  })

  test('where people ask before speaking, someone raises a hand to ask and a host lets them speak', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await fakeTheRoom(page, { room: { canSpeak: false }, join: { role: 'participant', askToSpeak: true, canSpeak: false } })
    let room = await openRoom(page)
    await expect(room.getByTestId('room-mic')).toHaveCount(0)
    await expect(room.getByTestId('room-hand')).toContainText('Ask to speak')
    await room.getByTestId('room-hand').click()
    await expect(room.getByTestId('room-hand')).toContainText('Cancel request')
    await page.screenshot({ path: `${SHOTS}/pr-1835-r4-ask-to-speak-participant.png` })

    // A host sees the raised hand as a request
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await fakeTheRoom(page, { room: { handsUp: ['p3'] }, join: { askToSpeak: true, canSpeak: true } })
    room = await openRoom(page)
    await expect(room.getByTestId('room-speak-request')).toContainText('Ada Okafor asked to speak', uiTimeout)
    await page.screenshot({ path: `${SHOTS}/pr-1835-r4-ask-to-speak-host.png` })
    await room.getByTestId('room-speak-allow').click()
    const calls = await page.evaluate(() => window.__fakeRoomCalls)
    expect(calls).toContain('permissions:p3:{"media":{"audio":{"canProduce":1}}}')
    expect(calls).toContain('broadcast:hylo:speak:{"peerId":"p3","allowed":true}')
  })

  test('each person picks a layout, which is remembered, and can close the side panel', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await fakeTheRoom(page, { room: { selfVideo: true } })
    let room = await openRoom(page)
    await room.getByTestId('room-expand').click()
    await expect(room).toHaveAttribute('data-layout', 'grid')

    await room.getByTestId('room-layout').click()
    await expect(room.getByTestId('room-layout-menu')).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/pr-1835-room-layout-menu.png` })
    await room.getByTestId('room-layout-sidebar').click()
    await expect(room).toHaveAttribute('data-layout', 'sidebar')
    // The one speaking is the main view
    await expect(room.locator('[data-testid=room-tile][data-main=true]')).toContainText('Glen Tanaka')

    await room.getByTestId('room-panel-toggle').click()
    await expect(room.getByTestId('room-side-panel')).toBeHidden()
    await page.screenshot({ path: `${SHOTS}/pr-1835-room-sidebar-panel-closed.png` })

    await room.getByTestId('room-layout').click()
    await room.getByTestId('room-layout-spotlight').click()
    // Picking someone keeps them in the main view
    await room.getByTestId('room-strip').getByTestId('room-tile').filter({ hasText: 'Lee Chen' }).click()
    await expect(room.locator('[data-testid=room-tile][data-main=true]')).toContainText('Lee Chen')
    await page.screenshot({ path: `${SHOTS}/pr-1835-room-spotlight.png` })

    // Coming back, the layout is the one picked
    await page.reload()
    room = await openRoom(page)
    await expect(room).toHaveAttribute('data-layout', 'spotlight')
  })

  test('the chat and people toggle is a tab on the side panel\'s edge, which slides open and shut and leaves a strip', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await fakeTheRoom(page, { room: {} })
    const room = await openRoom(page)
    // Not in the room's post, where there is no side panel
    await expect(room.getByTestId('room-panel-toggle')).toHaveCount(0)
    await room.getByTestId('room-expand').click()
    await expect(page.getByTestId('live-room-expanded')).toBeVisible()

    const toggle = room.getByTestId('room-panel-toggle')
    const strip = room.getByTestId('room-panel-strip')
    const panel = room.getByTestId('room-side-panel')
    const expand = room.getByTestId('room-expand')
    // Apart from the header's buttons
    expect(await toggle.evaluate(el => el.parentElement.contains(document.querySelector('[data-testid=live-room-expanded] [data-testid=room-layout]')) && el.parentElement !== document.querySelector('[data-testid=live-room-expanded] [data-testid=room-expand]').parentElement)).toBe(true)
    // Level with them, and joined to the panel's edge
    const level = async () => {
      const [t, e, s] = await Promise.all([toggle.boundingBox(), expand.boundingBox(), strip.boundingBox()])
      expect(Math.abs((t.y + t.height / 2) - (e.y + e.height / 2))).toBeLessThanOrEqual(1)
      expect(Math.abs((t.x + t.width) - (s.x + 1))).toBeLessThanOrEqual(1)
      expect(t.x).toBeGreaterThan(e.x + e.width)
      return { t, s }
    }
    await expect(panel).toBeVisible()
    await expect.poll(async () => (await strip.boundingBox()).width).toBe(320)
    await level()
    // The tab is the strip's colour
    const colours = await Promise.all([toggle, strip].map(locator => locator.evaluate(el => getComputedStyle(el).backgroundColor)))
    expect(colours[0]).toBe(colours[1])
    const corner = async () => {
      const { t } = await level()
      return { x: Math.max(0, t.x - 260), y: 0, width: 1440 - Math.max(0, t.x - 260), height: 260 }
    }
    await page.screenshot({ path: `${SHOTS}/pr-1835-r5-panel-open.png` })
    await page.screenshot({ path: `${SHOTS}/pr-1835-r5-panel-open-tab.png`, clip: await corner() })

    // Part way through sliding shut, with the browser's animations slowed down to catch it
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Animation.enable')
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.05 })
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(async () => (await strip.boundingBox()).width).toBeLessThan(260)
    const midway = (await strip.boundingBox()).width
    expect(midway).toBeGreaterThan(12)
    await page.screenshot({ path: `${SHOTS}/pr-1835-r5-panel-sliding.png` })
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 })
    // Closed: a narrow strip stays along the edge, with the tab jutting from it
    await expect.poll(async () => (await strip.boundingBox()).width).toBe(12)
    await expect(panel).toBeHidden()
    await expect(strip).toBeVisible()
    await level()
    await page.screenshot({ path: `${SHOTS}/pr-1835-r5-panel-closed.png` })
    await page.screenshot({ path: `${SHOTS}/pr-1835-r5-panel-closed-tab.png`, clip: await corner() })

    await toggle.click()
    await expect.poll(async () => (await strip.boundingBox()).width).toBe(320)
    await expect(panel).toBeVisible()
    await level()
  })

  test('where motion is reduced, the side panel opens and shuts without sliding', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await fakeTheRoom(page, { room: {} })
    const room = await openRoom(page)
    await room.getByTestId('room-expand').click()
    await room.getByTestId('room-panel-toggle').click()
    expect((await room.getByTestId('room-panel-strip').boundingBox()).width).toBe(12)
    await expect(room.getByTestId('room-side-panel')).toBeHidden()
  })

  test('a camera-off tile crops its picture the way the post\'s own avatar does', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await ensurePost(page)
    // A tall picture, sky above and the face in the middle: cropped from the top, only sky would show
    const picture = 'https://e2e-avatar.test/tall-face.svg'
    await page.route(picture, route => route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="320"><rect width="200" height="320" fill="#8ec5ff"/><rect y="200" width="200" height="120" fill="#3f7d3a"/><circle cx="100" cy="160" r="60" fill="#e0a77a"/><circle cx="80" cy="150" r="7" fill="#222"/><circle cx="120" cy="150" r="7" fill="#222"/><path d="M75 185 Q100 205 125 185" stroke="#222" stroke-width="5" fill="none"/></svg>'
    }))
    const creatorId = sql(`SELECT user_id FROM posts WHERE id = ${postId}`)
    const before = sql(`SELECT COALESCE(avatar_url, '') FROM users WHERE id = ${creatorId}`)
    sql(`UPDATE users SET avatar_url = '${picture}' WHERE id = ${creatorId}`)
    try {
      await fakeTheRoom(page, { room: { people: 0, selfPicture: picture } })
      const room = await openRoom(page)
      const tilePicture = room.getByTestId('room-tile').filter({ hasText: 'You' }).locator('[role=img]')
      const headerPicture = page.getByTestId('live-room-hosted-by').first().locator('[role=img]')
      await expect(tilePicture).toBeVisible(uiTimeout)
      const crop = locator => locator.evaluate(el => {
        const style = getComputedStyle(el)
        return { image: style.backgroundImage, size: style.backgroundSize, position: style.backgroundPosition, round: style.borderRadius }
      })
      const [tile, header] = await Promise.all([crop(tilePicture), crop(headerPicture)])
      expect(tile.image).toContain('tall-face.svg')
      expect(tile).toEqual(header)
      expect(tile).toMatchObject({ size: 'cover', position: '50% 50%' })
      // Both "Hosted by" pictures, in the post header and full screen, sit in the middle of their line
      const centred = locator => locator.evaluate(el => {
        const line = el.closest('[data-testid$=hosted-by]').getBoundingClientRect()
        const box = el.getBoundingClientRect()
        return { size: Math.round(box.width), offset: Math.abs((box.top + box.height / 2) - (line.top + line.height / 2)) }
      })
      const postLine = await centred(headerPicture)
      expect(postLine.offset).toBeLessThanOrEqual(1)
      await page.screenshot({ path: `${SHOTS}/pr-1835-r5-avatar-tile.png` })
      await room.getByTestId('room-expand').click()
      const roomLine = await centred(room.getByTestId('room-hosted-by').locator('[role=img]'))
      expect(roomLine.offset).toBeLessThanOrEqual(1)
      expect(roomLine.size).toBe(postLine.size)
      await page.screenshot({ path: `${SHOTS}/pr-1835-r5-avatar-room-hosted-by.png`, clip: { x: 0, y: 0, width: 520, height: 80 } })
    } finally {
      sql(`UPDATE users SET avatar_url = ${before ? `'${before}'` : 'NULL'} WHERE id = ${creatorId}`)
    }
  })

  test('on a phone, the main view is the speaker or a shared screen, and chat and people open over it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await fakeTheRoom(page, { room: {} })
    const room = await openRoom(page)
    await room.getByTestId('room-expand').click()
    await expect(room).toHaveAttribute('data-layout', 'spotlight')
    await expect(room.getByTestId('room-side-panel')).toHaveCount(0)
    await expect(room.locator('[data-testid=room-tile][data-main=true]')).toContainText('Glen Tanaka')
    await page.screenshot({ path: `${SHOTS}/pr-1835-room-phone.png` })

    await room.getByTestId('room-panel-toggle').click()
    await expect(room.getByTestId('room-side-panel')).toBeVisible()
    await room.getByTestId('room-panel-people').click()
    await page.screenshot({ path: `${SHOTS}/pr-1835-room-phone-people.png` })
  })

  test('where only hosts share and cameras are asked for, someone else is asked for their camera and asks to share', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await fakeTheRoom(page, {
      room: { canShare: false },
      join: { role: 'participant', cameraPrompt: true, canShareScreen: false, screenShare: 'hosts', micOnJoin: 'unmuted' }
    })
    const room = await openRoom(page)
    // The group's microphone choice is how they came in
    expect(await page.evaluate(() => window.__fakeRoomJoinedWithAudio)).toBe(true)
    await expect(room.getByTestId('room-camera-prompt')).toBeVisible()
    await expect(room.getByTestId('room-screen')).toHaveCount(0)
    await expect(room.getByTestId('room-mute-person')).toHaveCount(0)
    await room.getByTestId('room-ask-to-share').click()
    await expect(room.getByTestId('room-ask-to-share')).toHaveAttribute('aria-pressed', 'true')
    const calls = await page.evaluate(() => window.__fakeRoomCalls)
    expect(calls).toContain('broadcast:hylo:share:{"kind":"ask","peerId":"self","asked":true}')
    await page.screenshot({ path: `${SHOTS}/pr-1835-room-participant.png` })
  })

  test('a steward sets how people come into rooms', async ({ page }) => {
    await page.goto(`/groups/${GROUP_SLUG}/settings/rooms`)
    await waitPastRootSessionLoading(page)
    const settings = page.getByTestId('live-rooms-settings')
    await expect(settings).toBeVisible(uiTimeout)
    await settings.getByTestId('live-rooms-mic-choice').click()
    await expect(settings.getByTestId('live-rooms-mic-choice')).toHaveAttribute('aria-pressed', 'true', uiTimeout)
    await settings.getByTestId('live-rooms-camera-prompt').click()
    await expect(settings.getByTestId('live-rooms-camera-prompt')).toHaveAttribute('aria-checked', 'true', uiTimeout)
    await settings.getByTestId('live-rooms-screen-share-hosts').click()
    await expect(settings.getByTestId('live-rooms-screen-share-hosts')).toHaveAttribute('aria-pressed', 'true', uiTimeout)
    expect(JSON.parse(sql(`SELECT settings->'liveRooms' FROM groups WHERE slug = '${GROUP_SLUG}'`))).toMatchObject({ micOnJoin: 'choice', cameraPrompt: true, screenShare: 'hosts' })
    await page.screenshot({ path: `${SHOTS}/pr-1835-settings-join-defaults.png`, fullPage: true })
  })

  test('the settings say rooms are posts in the Live rooms view, and a plan without rooms needs a higher one', async ({ page }) => {
    await page.goto(`/groups/${GROUP_SLUG}/settings/rooms`)
    await waitPastRootSessionLoading(page)
    const settings = page.getByTestId('live-rooms-settings')
    await expect(settings).toContainText('Each room is a post', uiTimeout)
    await expect(settings.getByTestId('live-rooms-settings-view-link')).toHaveAttribute('href', `/groups/${GROUP_SLUG}/live-rooms`)
    await page.screenshot({ path: `${SHOTS}/pr-1835-r2-settings-wording.png`, fullPage: true })

    // Pro, on a plan with live rooms taken out
    sql(`UPDATE hylo_pro_subscriptions SET features = '{"liveAudioVideo": false}'::jsonb WHERE note = '${PRO_NOTE}'`)
    try {
      await page.reload()
      await waitPastRootSessionLoading(page)
      const locked = page.getByTestId('live-rooms-settings-locked')
      await expect(locked).toContainText('Live rooms come with a higher Hylo Pro plan.', uiTimeout)
      await expect(locked.getByRole('link', { name: 'See Hylo Pro' })).toHaveAttribute('href', `/groups/${GROUP_SLUG}/settings/billing`)
      await page.screenshot({ path: `${SHOTS}/pr-1835-r2-settings-higher-plan.png` })
    } finally {
      sql(`UPDATE hylo_pro_subscriptions SET features = NULL WHERE note = '${PRO_NOTE}'`)
    }
  })

  test('in a public room with no member left, everyone sees the countdown, and guests are told when it closes to them', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const soon = seconds => new Date(Date.now() + seconds * 1000).toISOString()
    await fakeTheRoom(page, {
      room: { people: 2 },
      join: { role: 'participant', guarded: true, member: false },
      guests: [{ guarded: true, memberPresent: false, guests: 2, closesAt: soon(45), closed: false }]
    })
    const room = await openRoom(page)
    const warning = room.getByTestId('room-guest-warning')
    await expect(warning).toContainText('The room will close for guests in', uiTimeout)
    await page.screenshot({ path: `${SHOTS}/pr-1835-r2-guest-warning.png` })
  })

  test('a guest whose time is up is told why they left', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await fakeTheRoom(page, {
      join: { role: 'participant', guarded: true, member: false },
      guests: [{ guarded: true, memberPresent: false, guests: 0, closesAt: new Date().toISOString(), closed: true }]
    })
    await ensurePost(page)
    await page.goto(`/groups/${GROUP_SLUG}/post/${postId}`)
    await waitPastRootSessionLoading(page)
    await page.locator('[data-testid=live-room-media][data-variant=detail]').getByTestId('live-room-join').click()
    await expect(page.getByTestId('live-room-status')).toContainText('The room closed to guests because no member of its group was in it.', uiTimeout)
    await page.screenshot({ path: `${SHOTS}/pr-1835-r2-guest-closed.png` })
  })

  test('a guest turned away from a standing room is told when they can come in', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await fakeTheRoom(page, {
      joinError: { message: 'This room is open to guests only while a member of its group is in it.', extensions: { code: 'LIVE_ROOM_NEEDS_MEMBER', timed: false } }
    })
    await ensurePost(page)
    await page.goto(`/groups/${GROUP_SLUG}/post/${postId}`)
    await waitPastRootSessionLoading(page)
    await page.locator('[data-testid=live-room-media][data-variant=detail]').getByTestId('live-room-join').click()
    await expect(page.getByTestId('live-room-status')).toContainText('You can join this room while a member of its group is in it.', uiTimeout)
    await page.screenshot({ path: `${SHOTS}/pr-1835-r2-guest-turned-away.png` })
  })
})
