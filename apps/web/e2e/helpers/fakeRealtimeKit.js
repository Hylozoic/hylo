/**
 * A stand-in for the media provider's SDK (@cloudflare/realtimekit), for specs that run without the
 * provider's credentials: served in place of the SDK's module with page.route. It has the same shape
 * as far as RoomScreen uses it, with a few people in the room drawn on canvases.
 */
// window.__fakeRoom says who is sharing, whether this person may share, and who asks to.
export const FAKE_SDK = `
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
    // For a spec to act as the provider would, e.g. window.__fakeRoomMeeting.self.emit('roomLeft', { state: 'failed' })
    window.__fakeRoomMeeting = meeting
    return meeting
  }
}
`
