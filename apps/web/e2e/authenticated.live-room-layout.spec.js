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
const permissions = emitter({ canProduceScreenshare: config.canShare === false ? 'NOT_ALLOWED' : 'ALLOWED', chatPublic: { canSend: true } })
export default class RealtimeKitClient {
  static async init ({ defaults }) {
    const selfTrack = canvasTrack('You', '#444444')
    const self = emitter({
      id: 'self',
      userId: 'u-self',
      name: 'E2E Steward',
      picture: null,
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

// joinError: a GraphQL error to answer joinLiveRoom with. guests: what checkLiveRoomGuests answers, one after another.
async function fakeTheRoom (page, { room = {}, join = {}, joinError, guests } = {}) {
  await page.addInitScript(config => { window.__fakeRoom = config }, room)
  await page.route('**/@cloudflare_realtimekit.js*', route => route.fulfill({ contentType: 'application/javascript', body: FAKE_SDK }))
  const answers = [...(guests || [])]
  await page.route('**/noo/graphql', async route => {
    const body = route.request().postData() || ''
    if (body.includes('CheckLiveRoomGuests') && guests) {
      const answer = answers.length > 1 ? answers.shift() : answers[0]
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { checkLiveRoomGuests: answer } }) })
    }
    if (!body.includes('JoinLiveRoom')) return route.fallback()
    if (joinError) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { joinLiveRoom: null }, errors: [joinError] }) })
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { joinLiveRoom: joinAnswer(roomIdOf(), join) } }) })
  })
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
    await expect(room.getByTestId('room-hosted-by')).toContainText('Hosted by')

    await room.getByTestId('room-expand').click()
    const expanded = page.getByTestId('live-room-expanded')
    await expect(expanded).toBeVisible()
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
    await expect(room.getByTestId('room-side-panel')).toHaveCount(0)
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
