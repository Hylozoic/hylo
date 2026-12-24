/* global MediaStream */
import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { ArrowDownToLine, Camera, Captions, Check, Circle, Columns2, GalleryHorizontal, Hand, LayoutGrid, Maximize2, Mic, MicOff, Minimize2, MonitorUp, MonitorX, PanelRightClose, PanelRightOpen, PhoneOff, Sparkles, Users, Video, VideoOff, Volume2, X } from 'lucide-react'
import Loading from 'components/Loading'
import RoundImage from 'components/RoundImage'
import { answerLiveRoomKnock, endLiveRoom, joinLiveRoom, startLiveRoomRecording, stopLiveRoomRecording } from 'store/actions/liveRooms'
import { cn } from 'util/index'
import useAloneTimeout from './useAloneTimeout'
import useGuestCheck from './useGuestCheck'
import useRoomStill from './useRoomStill'
import { micOnWhenJoining, pickMainPerson, resolveRoomLayout, saveMicOn, savedRoomLayout, saveRoomLayout } from './roomLayout'

/**
 * One live room: video (laid out as each person picks: see roomLayout.js) or an
 * audio stage, the controls, and a side panel with the room's chat and who is
 * here, which can be closed to give the room more space.
 *
 * A room belongs to a live room post, which is what shows this: small inside
 * the post (`compact`, no side panel), or filling the whole screen (`expanded`),
 * where the side panel's chat is the post's comments (`chat`). On a phone the
 * side panel opens over the room.
 *
 * Hosts (whoever made the post, and the group's stewards and moderators) can mute
 * anyone, who can unmute again, and stop anyone's screen share. Where the group
 * lets only hosts share their screens, anyone else asks a host first.
 *
 * The server decides who may come in (joinLiveRoom) and hands back a token for
 * this person alone. The media itself goes through the provider's SDK, which
 * is loaded only when a room is opened.
 */

const MAX_TILES = 11
// The same size as the avatar in a post's own "Hosted by" (Avatar tiny)
const HOSTED_BY_AVATAR_SIZE = 14
// The side panel's colour, opaque so the toggle's tab and the strip it juts from read as one piece
const PANEL_BG = 'bg-[color-mix(in_srgb,hsl(var(--card))_40%,hsl(var(--background)))]'
const KNOCK_RETRY_SECONDS = 5
// The token a room is joined with is good for a few minutes (the server's JOIN_TOKEN_MINUTES, sent
// as authTokenExpiresAt). After a dropped connection the SDK tries to get back in with the token it
// joined with, which only works while that is still good; after that, the way back in is a new join,
// through every check the server makes. The SDK has no way to hand it a new token mid-call.
const TOKEN_MINUTES = 10
const TOKEN_MARGIN_SECONDS = 30
// A new join after a dropped connection is tried by itself this many times, a few seconds apart,
// before the person is asked to rejoin
const AUTO_REJOIN_TRIES = 3
const AUTO_REJOIN_SECONDS = 3
// A join that has lasted this long counts as having got back in, and the tries start over
const REJOIN_SETTLED_SECONDS = 60

// Re-renders when anything about the meeting changes. The meeting object is
// the state: components read from it directly on each render.
function useMeetingUpdates (meeting) {
  const [, bump] = useReducer(count => count + 1, 0)
  useEffect(() => {
    if (!meeting) return
    // What this person may do can change in the room too (a host allows them to share their screen)
    const sources = [meeting.self, meeting.self?.permissions, meeting.participants, meeting.participants?.joined, meeting.chat, meeting.meta, meeting.recording, meeting.stage].filter(source => source?.addListener)
    sources.forEach(source => source.addListener('*', bump))
    return () => sources.forEach(source => source.removeListener('*', bump))
  }, [meeting])
}

// A picture is drawn the way Hylo's other avatars are (RoundImage): covering the circle from its
// centre, whatever its shape. Without one, the person's initials.
function Avatar ({ name, picture, size = 56, ring, onDark }) {
  const ringClasses = ring && 'ring-2 ring-selected ring-offset-2 ring-offset-background'
  if (picture) {
    return <RoundImage url={picture} size={size} className={cn('shrink-0 min-w-0 p-0', ringClasses)} />
  }
  const initials = (name || '?').split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()
  return (
    <span
      className={cn('inline-grid place-items-center rounded-full font-bold overflow-hidden shrink-0', onDark ? 'bg-neutral-700 text-white' : 'bg-foreground/15 text-foreground', ringClasses)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
    >
      {initials}
    </span>
  )
}

// A participant's camera. The SDK attaches and detaches the track itself.
function CameraVideo ({ person, mirrored }) {
  const ref = useRef(null)
  const on = !!person.videoEnabled
  useEffect(() => {
    const element = ref.current
    if (!element || !on) return
    person.registerVideoElement(element)
    return () => person.deregisterVideoElement(element)
  }, [person, on])
  if (!on) return null
  return <video ref={ref} autoPlay playsInline muted className={cn('absolute inset-0 w-full h-full object-cover', mirrored && '-scale-x-100')} />
}

// A raw track, for a shared screen
function TrackVideo ({ track, className }) {
  const ref = useRef(null)
  useEffect(() => {
    const element = ref.current
    if (!element || !track) return
    element.srcObject = new MediaStream([track])
    return () => { element.srcObject = null }
  }, [track])
  return <video ref={ref} autoPlay playsInline muted className={className} />
}

// What one other person is saying. Nothing is heard without one of these per person.
function RemoteAudio ({ track, onBlocked }) {
  const ref = useRef(null)
  useEffect(() => {
    const element = ref.current
    if (!element || !track) return
    element.srcObject = new MediaStream([track])
    // A browser may refuse to play sound until the person has clicked something
    element.play().catch(() => onBlocked())
    return () => { element.srcObject = null }
  }, [track, onBlocked])
  return <audio ref={ref} autoPlay />
}

// What a host can do to someone else in the room, on their tile and in the people list
function HostActions ({ person, onMute, onStopShare, onDark }) {
  const { t } = useTranslation()
  if (!person.audioEnabled && !person.screenShareEnabled) return null
  const button = cn('grid place-items-center w-7 h-7 rounded-full', onDark ? 'bg-neutral-900/70 text-white hover:bg-neutral-900/90' : 'bg-foreground/10 text-foreground hover:bg-foreground/20')
  return (
    <span className='inline-flex items-center gap-1'>
      {person.audioEnabled && (
        <button type='button' onClick={event => { event.stopPropagation(); onMute(person) }} className={button} title={t('Mute {{name}}', { name: person.name })} aria-label={t('Mute {{name}}', { name: person.name })} data-testid='room-mute-person'>
          <MicOff className='w-3.5 h-3.5' />
        </button>
      )}
      {person.screenShareEnabled && (
        <button type='button' onClick={event => { event.stopPropagation(); onStopShare(person) }} className={button} title={t('Stop {{name}}’s screen share', { name: person.name })} aria-label={t('Stop {{name}}’s screen share', { name: person.name })} data-testid='room-stop-share-person'>
          <MonitorX className='w-3.5 h-3.5' />
        </button>
      )}
    </span>
  )
}

// One person's camera, or their picture when it is off. `main` is the large one in the main view.
// Picking a tile shows that person in the main view (`onPick`), and picking it again lets the room choose.
function VideoTile ({ person, isSelf, speaking, label, hand, main, picked, onPick, hostActions, className }) {
  const { t } = useTranslation()
  return (
    <div
      className={cn('group relative rounded-xl overflow-hidden bg-neutral-900', !main && 'aspect-video', speaking ? 'ring-2 ring-selected' : 'ring-1 ring-foreground/10', onPick && 'cursor-pointer', className)}
      data-testid='room-tile'
      data-main={main ? 'true' : undefined}
      onClick={onPick ? () => onPick(person) : undefined}
      onKeyDown={onPick ? event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onPick(person) } } : undefined}
      role={onPick ? 'button' : undefined}
      tabIndex={onPick ? 0 : undefined}
      aria-pressed={onPick ? !!picked : undefined}
      aria-label={onPick ? (picked ? t('Stop showing {{name}} in the main view', { name: label }) : t('Show {{name}} in the main view', { name: label })) : undefined}
    >
      <CameraVideo person={person} mirrored={isSelf} />
      {!person.videoEnabled && (
        <div className='absolute inset-0 grid place-items-center'>
          <Avatar name={person.name} picture={person.picture} size={main ? 120 : 72} onDark />
        </div>
      )}
      {(hand || hostActions) && (
        <span className='absolute top-2 right-2 inline-flex items-center gap-1'>
          {hostActions}
          {hand && (
            <span className='grid place-items-center w-7 h-7 rounded-full bg-selected text-white shadow' data-testid='room-hand-up'>
              <Hand className='w-4 h-4' />
            </span>
          )}
        </span>
      )}
      <div className='absolute left-2 right-2 bottom-2 flex items-center gap-1.5 text-white text-xs font-semibold'>
        {!person.audioEnabled && <span className='grid place-items-center w-5 h-5 rounded-full bg-neutral-900/70'><MicOff className='w-3 h-3' /></span>}
        <span className='truncate drop-shadow'>{label}</span>
      </div>
    </div>
  )
}

function ControlButton ({ icon: Icon, label, onClick, active, danger, disabled, testId }) {
  return (
    <button
      type='button'
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active === undefined ? undefined : !!active}
      data-testid={testId}
      className='flex flex-col items-center gap-1 min-w-[58px] disabled:opacity-50'
    >
      <span
        className={cn(
          'grid place-items-center w-11 h-11 rounded-full shadow transition-colors',
          danger ? 'bg-accent text-white' : active ? 'bg-selected text-white' : 'bg-foreground/15 text-foreground'
        )}
      >
        <Icon className='w-5 h-5' />
      </span>
      <span className='text-[11px] font-semibold text-foreground/70 whitespace-nowrap'>{label}</span>
    </button>
  )
}

const HAND_MESSAGE = 'hylo:hand'

// Raised hands. Each person tells the room when theirs goes up or down, with a
// message the provider passes to everyone in it; nothing is kept on a server.
// Returns the ids of the other people whose hands are up, whether mine is, and a way to change mine.
function useRaisedHands (meeting, onRaised) {
  const [hands, setHands] = useState(() => new Set())
  const [mine, setMine] = useState(false)
  const selfId = meeting.self.id

  const tell = useCallback(raised => Promise.resolve(meeting.participants.broadcastMessage(HAND_MESSAGE, { peerId: selfId, raised })), [meeting, selfId])

  useEffect(() => {
    const onMessage = ({ type, payload }) => {
      if (type !== HAND_MESSAGE || !payload?.peerId || payload.peerId === selfId) return
      setHands(previous => {
        const next = new Set(previous)
        if (payload.raised) next.add(payload.peerId)
        else next.delete(payload.peerId)
        return next
      })
      if (payload.raised) onRaised(payload.peerId)
    }
    const onLeft = person => setHands(previous => {
      if (!previous.has(person.id)) return previous
      const next = new Set(previous)
      next.delete(person.id)
      return next
    })
    meeting.participants.on('broadcastedMessage', onMessage)
    meeting.participants.joined.on('participantLeft', onLeft)
    return () => {
      meeting.participants.removeListener('broadcastedMessage', onMessage)
      meeting.participants.joined.removeListener('participantLeft', onLeft)
    }
  }, [meeting, selfId, onRaised])

  // Someone who comes in later is told about a hand that is already up
  useEffect(() => {
    if (!mine) return
    const onJoined = () => { tell(true).catch(() => {}) }
    meeting.participants.joined.on('participantJoined', onJoined)
    return () => meeting.participants.joined.removeListener('participantJoined', onJoined)
  }, [meeting, mine, tell])

  const toggle = useCallback(async () => {
    const raised = !mine
    setMine(raised)
    try {
      await tell(raised)
    } catch (err) {
      setMine(!raised)
      throw err
    }
  }, [mine, tell])

  // Puts my hand down, as when a host has answered it
  const lower = useCallback(() => {
    setMine(false)
    tell(false).catch(() => {})
  }, [tell])

  return { hands, mine, toggle, lower }
}

const SPEAK_MESSAGE = 'hylo:speak'

// Where people ask before speaking (a video room's askToSpeak), a raised hand is the request: hosts
// allow it, which the provider then lets that person do (by changing what their role lets them do,
// in this room), or say not now. Everyone is told the answer by a message the provider passes on.
function useSpeakRequests (meeting, { enabled, onAnswer }) {
  const selfId = meeting.self.id
  const latest = useRef(onAnswer)
  latest.current = onAnswer
  useEffect(() => {
    if (!enabled) return
    const onMessage = ({ type, payload }) => {
      if (type === SPEAK_MESSAGE && payload?.peerId === selfId) latest.current?.(!!payload.allowed)
    }
    meeting.participants.on('broadcastedMessage', onMessage)
    return () => meeting.participants.removeListener('broadcastedMessage', onMessage)
  }, [meeting, enabled, selfId])
  const tell = (person, allowed) => Promise.resolve(meeting.participants.broadcastMessage(SPEAK_MESSAGE, { peerId: person.id, allowed }))
  return {
    allow: async person => {
      await meeting.participants.updatePermissions([person.id], { media: { audio: { canProduce: PERMISSION_ALLOWED } } })
      await tell(person, true)
    },
    decline: person => tell(person, false)
  }
}

const SHARE_MESSAGE = 'hylo:share'
// The provider's values for what someone's role lets them do with a stream
const PERMISSION_ALLOWED = 1
const PERMISSION_NOT_ALLOWED = 2

// Screen sharing, where hosts keep order. A host can stop anyone's share: the provider stops
// it by taking sharing away from that person's role in this room, and gives it back a moment
// later where everyone may share, so this is not a ban. Where only hosts may share, anyone
// else asks; the hosts see who has asked and can allow them, which the provider then lets
// them do. The asking and answering are messages the provider passes to everyone in the room.
function useScreenShareRequests (meeting, { isHost, everyoneShares, say, t }) {
  const [asked, setAsked] = useState(() => new Set())
  const [mine, setMine] = useState(false)
  const selfId = meeting.self.id

  const tell = useCallback(payload => Promise.resolve(meeting.participants.broadcastMessage(SHARE_MESSAGE, payload)), [meeting])
  const forget = useCallback(peerId => setAsked(previous => {
    if (!previous.has(peerId)) return previous
    const next = new Set(previous)
    next.delete(peerId)
    return next
  }), [])

  useEffect(() => {
    const onMessage = ({ type, payload }) => {
      if (type !== SHARE_MESSAGE || !payload?.peerId) return
      if (payload.kind === 'ask' && payload.peerId !== selfId) {
        if (payload.asked) setAsked(previous => new Set(previous).add(payload.peerId))
        else forget(payload.peerId)
        return
      }
      // Any host's answer settles a request for every host
      if (payload.kind === 'answer') forget(payload.peerId)
      if (payload.peerId !== selfId) return
      if (payload.kind === 'answer') {
        setMine(false)
        say(payload.allowed ? t('A host allowed you to share your screen') : t('A host did not allow screen sharing this time'))
      }
      if (payload.kind === 'stopped') say(t('A host stopped your screen share'))
    }
    const onLeft = person => forget(person.id)
    meeting.participants.on('broadcastedMessage', onMessage)
    meeting.participants.joined.on('participantLeft', onLeft)
    return () => {
      meeting.participants.removeListener('broadcastedMessage', onMessage)
      meeting.participants.joined.removeListener('participantLeft', onLeft)
    }
  }, [meeting, selfId, forget, say, t])

  // A host who comes in later is told about a request that is still waiting
  useEffect(() => {
    if (!mine) return
    const onJoined = () => { tell({ kind: 'ask', peerId: selfId, asked: true }).catch(() => {}) }
    meeting.participants.joined.on('participantJoined', onJoined)
    return () => meeting.participants.joined.removeListener('participantJoined', onJoined)
  }, [meeting, mine, selfId, tell])

  const setSharing = (person, allowed) =>
    meeting.participants.updatePermissions([person.id], { media: { screenshare: { canProduce: allowed ? PERMISSION_ALLOWED : PERMISSION_NOT_ALLOWED } } })

  const requests = isHost
    ? meeting.participants.joined.toArray().filter(person => asked.has(person.id))
    : []

  return {
    asked: mine,
    requests,
    ask: async () => { setMine(true); await tell({ kind: 'ask', peerId: selfId, asked: true }) },
    cancel: async () => { setMine(false); await tell({ kind: 'ask', peerId: selfId, asked: false }) },
    allow: async person => {
      await setSharing(person, true)
      forget(person.id)
      await tell({ kind: 'answer', peerId: person.id, allowed: true })
    },
    decline: async person => {
      forget(person.id)
      await tell({ kind: 'answer', peerId: person.id, allowed: false })
    },
    stop: async person => {
      await setSharing(person, false)
      await tell({ kind: 'stopped', peerId: person.id })
      // Where everyone may share, they can share again in a moment
      if (everyoneShares) setTimeout(() => { Promise.resolve(setSharing(person, true)).catch(() => {}) }, 3000)
    }
  }
}

// Whether the screen is phone-sized, where the room shows one main view and opens its side panel over it
const NARROW = '(max-width: 767px)'
function useNarrow () {
  const [narrow, setNarrow] = useState(() => !!window.matchMedia?.(NARROW)?.matches)
  useEffect(() => {
    const list = window.matchMedia?.(NARROW)
    if (!list?.addEventListener) return
    const onChange = event => setNarrow(event.matches)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [])
  return narrow
}

const ON_STAGE = 'ON_STAGE'
const ASKED = 'REQUESTED_TO_JOIN_STAGE'
const LET_UP = 'ACCEPTED_TO_JOIN_STAGE'

// An audio room with a stage: hosts speak, and everyone else listens until a
// host lets them up. The provider keeps who is on the stage and who has asked;
// this follows it. Returns where I am, the people who have asked (for a host),
// and what I can do about either.
function useStage (meeting, enabled, isHost, say, t) {
  const stage = meeting.stage
  const status = enabled ? stage?.status : ON_STAGE

  // A host goes straight onto the stage; someone let up goes on as soon as they are
  useEffect(() => {
    if (!enabled || !stage) return
    if ((isHost && status !== ON_STAGE) || status === LET_UP) {
      Promise.resolve(stage.join()).then(() => { if (!isHost) say(t('You can speak now')) }).catch(() => {})
    }
  }, [enabled, stage, isHost, status, say, t])

  useEffect(() => {
    if (!enabled || !stage) return
    const onRejected = () => say(t('A host did not let you up this time'))
    stage.on('stageRequestRejected', onRejected)
    return () => stage.removeListener('stageRequestRejected', onRejected)
  }, [enabled, stage, say, t])

  // Who has asked, for the hosts who can answer: read from each person's own place, on every
  // render. The stage's own events only say that something changed.
  const [, bump] = useReducer(count => count + 1, 0)
  useEffect(() => {
    if (!enabled || !stage || !isHost) return
    stage.on('stageAccessRequestUpdate', bump)
    stage.on('newStageRequest', bump)
    return () => {
      stage.removeListener('stageAccessRequestUpdate', bump)
      stage.removeListener('newStageRequest', bump)
    }
  }, [enabled, stage, isHost])
  const requests = enabled && isHost
    ? meeting.participants.joined.toArray()
      .filter(person => person.stageStatus === ASKED)
      .map(person => ({ peerId: person.id, userId: person.userId, displayName: person.name }))
    : []

  return {
    status,
    onStage: status === ON_STAGE,
    asked: status === ASKED,
    requests,
    ask: () => stage.requestAccess(),
    cancel: () => stage.cancelRequestAccess(),
    // Coming down turns the microphone off first
    stepDown: async () => { await meeting.self.disableAudio(); await stage.leave() },
    letUp: request => stage.grantAccess([request.userId]),
    decline: request => stage.denyAccess([request.userId]),
    moveDown: person => stage.kick([person.userId])
  }
}

const MAX_TRANSCRIPT_LINES = 200

// What is being said, as the provider turns it into text: the finished lines,
// and the line someone is in the middle of. Nothing here is saved.
function useLiveCaptions (meeting, enabled) {
  const [lines, setLines] = useState([])
  const [current, setCurrent] = useState(null)
  useEffect(() => {
    const ai = meeting.ai
    if (!enabled || !ai?.on) return
    const onTranscript = data => {
      const text = (data?.transcript || '').trim()
      if (!text) return
      const line = { id: data.id || `${data.peerId}-${Date.now()}`, name: data.name || '', userId: data.userId, text }
      if (data.isPartialTranscript) return setCurrent(line)
      setCurrent(null)
      setLines(previous => [...previous.filter(item => item.id !== line.id), line].slice(-MAX_TRANSCRIPT_LINES))
    }
    ai.on('transcript', onTranscript)
    return () => ai.removeListener('transcript', onTranscript)
  }, [meeting, enabled])
  return { lines, current }
}

function LayoutPicker ({ value, onChange }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  // Escape closes the menu (and only the menu: full screen stays)
  useEffect(() => {
    if (!open) return
    const onKey = event => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])
  const options = [
    ['auto', Sparkles, t('Automatic'), t('Large view while a screen is shared, otherwise a grid')],
    ['spotlight', GalleryHorizontal, t('Spotlight'), t('One large view, everyone else in a strip')],
    ['sidebar', Columns2, t('Side by side'), t('One large view beside everyone else')],
    ['grid', LayoutGrid, t('Grid'), t('Everyone the same size')]
  ]
  return (
    <span className='relative'>
      <button
        type='button'
        onClick={() => setOpen(now => !now)}
        aria-label={t('Layout')}
        title={t('Layout')}
        aria-expanded={open}
        aria-haspopup='menu'
        className='grid place-items-center w-7 h-7 rounded-md border border-foreground/20 bg-card text-foreground/75 hover:text-foreground'
        data-testid='room-layout'
      >
        <LayoutGrid className='w-3.5 h-3.5' />
      </button>
      {open && (
        <div role='menu' aria-label={t('Layout')} className='absolute right-0 top-9 z-40 w-64 rounded-lg border border-foreground/20 bg-card p-1 shadow-lg' data-testid='room-layout-menu'>
          {options.map(([id, Icon, label, help]) => (
            <button
              key={id}
              type='button'
              role='menuitemradio'
              aria-checked={value === id}
              onClick={() => { onChange(id); setOpen(false) }}
              className={cn('flex w-full items-start gap-2.5 rounded-md p-2 text-left hover:bg-foreground/10', value === id && 'bg-foreground/10')}
              data-testid={`room-layout-${id}`}
            >
              <Icon className='w-4 h-4 mt-0.5 shrink-0 text-foreground/70' />
              <span className='flex-1 min-w-0'>
                <span className='block text-sm font-semibold text-foreground'>{label}</span>
                <span className='block text-xs text-foreground/60'>{help}</span>
              </span>
              {value === id && <Check className='w-4 h-4 mt-0.5 shrink-0 text-selected' />}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}

function Room ({ meeting, room, role, host, captionsAvailable, transcriptKept, stillKept, takesStill, canRecord, cameraPrompt, canShareScreen, screenShare, askToSpeak, canSpeak, canChat: canChatHere = true, chatMode = 'on', guarded, member, onGuestWarning, onLeave, compact, expanded, onToggleExpand, chat, reconnecting }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  useMeetingUpdates(meeting)
  // Whether the room is being recorded comes from the provider, so everyone in it sees the same thing
  const recordingState = meeting.recording?.recordingState
  const isRecording = recordingState === 'RECORDING' || recordingState === 'STARTING'
  const [recordingBusy, setRecordingBusy] = useState(false)
  const [speakerId, setSpeakerId] = useState(null)
  const [panel, setPanel] = useState('chat')
  const narrow = useNarrow()
  // The side panel starts open where there is room for it beside the room, and closed on a phone
  const [panelOpen, setPanelOpen] = useState(() => !narrow)
  const [layoutChoice, setLayoutChoice] = useState(savedRoomLayout)
  // Someone this viewer picked to keep in the main view
  const [pinnedId, setPinnedId] = useState(null)
  const [showCaptions, setShowCaptions] = useState(captionsAvailable)
  const { lines: transcript, current: speaking } = useLiveCaptions(meeting, captionsAvailable)
  const caption = speaking || transcript[transcript.length - 1]
  const transcriptLines = speaking ? [...transcript, speaking] : transcript
  const [draft, setDraft] = useState('')
  // Someone coming into a room whose words are kept is told so first
  const [notice, setNotice] = useState(transcriptKept
    ? t('What is said here is kept as a transcript')
    : stillKept
      ? t('A picture of this room is kept for its post')
      : meeting.self.audioEnabled ? t('Your microphone is on') : t('You joined muted'))
  // Where the group asks for cameras, someone who comes in with theirs off is asked to turn it on
  const [askCamera, setAskCamera] = useState(() => !!cameraPrompt && !meeting.self.videoEnabled)
  useRoomStill(room.id, takesStill)
  const [soundBlocked, setSoundBlocked] = useState(false)
  const [busy, setBusy] = useState(false)
  const listRef = useRef(null)

  const self = meeting.self
  const others = meeting.participants.joined.toArray()
  const isAudioRoom = room.mode === 'audio'
  const messages = (meeting.chat?.messages || []).filter(message => message.type === 'text')
  const canChat = canChatHere && self.permissions?.chatPublic?.canSend !== false
  const total = others.length + 1
  const isHost = role === 'host'

  useEffect(() => {
    const onSpeaker = ({ peerId }) => setSpeakerId(peerId)
    meeting.participants.on('activeSpeaker', onSpeaker)
    return () => meeting.participants.removeListener('activeSpeaker', onSpeaker)
  }, [meeting])

  useEffect(() => {
    const onMediaError = ({ kind }) => setNotice(
      kind === 'video'
        ? t('Hylo could not use your camera. Check your browser’s permissions for this site.')
        : kind === 'screenshare'
          ? t('Your screen could not be shared.')
          : t('Hylo could not use your microphone. Check your browser’s permissions for this site.')
    )
    self.on('mediaPermissionError', onMediaError)
    return () => self.removeListener('mediaPermissionError', onMediaError)
  }, [self, t])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight
  }, [messages.length, transcript.length, panel, panelOpen])

  // A caption stays up for a few seconds after it was said, then clears
  const [captionShown, setCaptionShown] = useState(null)
  useEffect(() => {
    if (!caption) return
    setCaptionShown(caption)
    const timer = setTimeout(() => setCaptionShown(null), 6000)
    return () => clearTimeout(timer)
  }, [caption])

  const toggle = useCallback(async action => {
    if (busy) return
    setBusy(true)
    try {
      await action()
    } catch (err) {
      setNotice(err?.message || t('Something went wrong. Please try again.'))
    } finally {
      setBusy(false)
    }
  }, [busy, t])

  // The microphone, remembered for rooms that let each person choose how they come in
  const toggleMic = () => toggle(async () => {
    const on = !self.audioEnabled
    await (on ? self.enableAudio() : self.disableAudio())
    saveMicOn(on)
  })

  const send = async () => {
    const text = draft.trim()
    if (!text) return
    setDraft('')
    try {
      await meeting.chat.sendTextMessage(text)
    } catch (err) {
      setDraft(text)
      setNotice(err?.message || t('Something went wrong. Please try again.'))
    }
  }

  // A host ends the room for everyone: nobody can come in afterwards, and the people in it are sent out
  const endRoom = async () => {
    if (!window.confirm(t('End this room for everyone? Nobody will be able to come back in.'))) return
    const response = await dispatch(endLiveRoom(room.id))
    if (response?.error) return setNotice(response?.payload?.message || t('Something went wrong. Please try again.'))
    try { await meeting.participants.kickAll() } catch (err) {}
    onLeave('ended')
  }

  // Everyone is told when recording starts, and when they come into a room already being recorded
  useEffect(() => {
    if (isRecording) setNotice(t('This room is being recorded'))
  }, [isRecording, t])

  const toggleRecording = async () => {
    if (recordingBusy) return
    setRecordingBusy(true)
    const response = await dispatch(isRecording ? stopLiveRoomRecording(room.id) : startLiveRoomRecording(room.id))
    setRecordingBusy(false)
    if (response?.error) setNotice(response?.payload?.message || t('Something went wrong. Please try again.'))
  }

  // In a room on a public post, people from outside the group may stay only while a member is here
  const leaveAsGuest = useCallback(() => onLeave('guests'), [onLeave])
  const guestCheck = useGuestCheck(room.id, guarded, { isGuest: !member, onClosed: leaveAsGuest, onWarning: onGuestWarning })
  // Where guests knock, the members here see who is waiting, and let them in or not
  const [answered, setAnswered] = useState(() => new Set())
  const knocks = (guestCheck.knocks || []).filter(knocker => !answered.has(knocker.userId))
  const answerKnock = async (knocker, admit) => {
    setAnswered(previous => new Set(previous).add(knocker.userId))
    const response = await dispatch(answerLiveRoomKnock(room.id, knocker.userId, admit)).catch(err => ({ error: true, payload: err }))
    if (response?.error) {
      setAnswered(previous => { const next = new Set(previous); next.delete(knocker.userId); return next })
      setNotice(response?.payload?.message || t('Something went wrong. Please try again.'))
    }
  }

  // Someone left alone for a long time is asked if they are still there, then leaves
  const leaveAlone = useCallback(() => onLeave('alone'), [onLeave])
  const aloneCheck = useAloneTimeout(others.length === 0, leaveAlone)

  const onHandRaised = useCallback(peerId => {
    const person = meeting.participants.joined.toArray().find(other => other.id === peerId)
    if (person) setNotice(t('{{name}} raised their hand', { name: person.name }))
  }, [meeting, t])
  const { hands, mine: myHandUp, toggle: toggleHand, lower: lowerHand } = useRaisedHands(meeting, onHandRaised)
  const handUp = person => person === self ? myHandUp : hands.has(person.id)

  // Where people ask before speaking, whether I may: what the provider lets me do now, or until it says, the server's answer
  const providerSpeak = self.permissions?.canProduceAudio
  const speakAllowed = !askToSpeak || (providerSpeak ? providerSpeak === 'ALLOWED' : !!canSpeak)
  const onSpeakAnswer = useCallback(allowed => {
    lowerHand()
    setNotice(allowed ? t('A host let you speak. You can unmute now.') : t('A host did not let you speak this time'))
  }, [lowerHand, t])
  const speakAsks = useSpeakRequests(meeting, { enabled: !!askToSpeak, onAnswer: onSpeakAnswer })
  const speakRequests = askToSpeak && role === 'host' ? others.filter(person => hands.has(person.id)) : []

  const hasStage = isAudioRoom && room.speakers === 'stage'
  const stage = useStage(meeting, hasStage, isHost, setNotice, t)

  // What the provider lets this person do now decides whether they can share; until it says, the server's answer does
  const providerShare = self.permissions?.canProduceScreenshare
  const canShare = !isAudioRoom && (providerShare ? providerShare === 'ALLOWED' : !!canShareScreen)
  const sharing = useScreenShareRequests(meeting, { isHost, everyoneShares: screenShare !== 'hosts', say: setNotice, t })

  // A host mutes someone, who can unmute again, or stops their screen share
  const muteOther = person => toggle(async () => {
    await person.disableAudio()
    setNotice(t('You muted {{name}}', { name: person.name }))
  })
  const stopShare = person => toggle(() => sharing.stop(person))
  const hostActionsFor = (person, onDark) => isHost && person !== self
    ? <HostActions person={person} onMute={muteOther} onStopShare={stopShare} onDark={onDark} />
    : null

  const onBlocked = useCallback(() => setSoundBlocked(true), [])
  const unblockSound = () => {
    document.querySelectorAll('[data-room-audio] audio').forEach(element => element.play().catch(() => {}))
    setSoundBlocked(false)
  }

  const sharer = self.screenShareEnabled ? self : others.find(person => person.screenShareEnabled)
  const layout = resolveRoomLayout(layoutChoice, { sharing: !!sharer, narrow })
  const pickLayout = choice => {
    setLayoutChoice(choice)
    saveRoomLayout(choice)
  }
  const everyone = [self, ...others]
  // Without a shared screen, the main view is one person: whoever this viewer picked, else whoever is speaking
  const mainPerson = sharer ? null : pickMainPerson(everyone, { pinnedId, speakerId, lastSpeakerId: meeting.participants.lastActiveSpeaker })
  const pickPerson = person => setPinnedId(now => now === person.id ? null : person.id)
  const nameOf = person => person === self ? t('You') : person.name

  const tile = (person, extra = {}) => (
    <VideoTile
      key={person.id}
      person={person}
      isSelf={person === self}
      speaking={speakerId === person.id && person.audioEnabled}
      label={nameOf(person)}
      hand={handUp(person)}
      hostActions={hostActionsFor(person, true)}
      {...extra}
    />
  )

  const sharedScreen = sharer && (
    <div className='relative w-full h-full min-h-0 rounded-xl bg-neutral-900 overflow-hidden' data-testid='room-screen-share'>
      <TrackVideo track={sharer.screenShareTracks?.video} className='absolute inset-0 w-full h-full object-contain' />
      <div className='absolute left-2 top-2 right-2 flex items-center gap-2'>
        <span className='min-w-0 truncate rounded-md bg-neutral-900/70 px-2 py-1 text-xs font-semibold text-white'>
          {sharer === self ? t('You are sharing your screen') : t('{{name}} is sharing their screen', { name: sharer.name })}
        </span>
        {isHost && sharer !== self && (
          <button type='button' onClick={() => stopShare(sharer)} className='ml-auto shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-accent text-white text-xs font-bold' data-testid='room-stop-share'>
            <MonitorX className='w-3.5 h-3.5' />{t('Stop their share')}
          </button>
        )}
      </div>
    </div>
  )

  // Everyone who is not in the main view, with a tile saying how many more there are past the limit
  const rest = sharer ? everyone : everyone.filter(person => person !== mainPerson)
  const shownRest = rest.slice(0, MAX_TILES)
  const hiddenCount = rest.length - shownRest.length
  const moreTile = className => hiddenCount > 0 && (
    <div className={cn('rounded-xl bg-foreground/10 aspect-video grid place-items-center text-sm font-semibold text-foreground/70', className)}>
      {t('{{count}} more in the room', { count: hiddenCount })}
    </div>
  )
  const mainView = sharedScreen || (mainPerson && tile(mainPerson, { main: true, className: 'w-full h-full', picked: pinnedId === mainPerson.id, onPick: others.length > 0 ? pickPerson : undefined }))

  // Tiles are as large as the number of people allows
  const gridPeople = [...others.slice(0, MAX_TILES), self]
  const gridHidden = others.length - Math.min(others.length, MAX_TILES)
  const gridTiles = gridPeople.length + (gridHidden > 0 ? 1 : 0)
  const columns = gridTiles === 1 ? 'grid-cols-1 max-w-2xl mx-auto' : gridTiles <= 4 ? 'grid-cols-1 sm:grid-cols-2' : gridTiles <= 9 ? 'grid-cols-2 lg:grid-cols-3' : 'grid-cols-2 lg:grid-cols-4'

  // With a stage, the people on it are the speakers whether or not they are talking;
  // in an open room, whoever has their microphone on is
  const speaks = person => hasStage
    ? (person === self ? stage.onStage : person.stageStatus === ON_STAGE)
    : person.audioEnabled
  const speakers = everyone.filter(speaks)
  const listeners = everyone.filter(person => !speaks(person))
  const askedIds = new Set(stage.requests.map(request => request.peerId))
  const wantsToSpeak = person => hasStage ? (person === self ? stage.asked : askedIds.has(person.id)) : handUp(person)
  // On a phone the side panel is a sheet that opens over the room. Beside the room it is a column
  // that slides open and closed, leaving a narrow strip of its colour along the edge while closed.
  const sidePanel = !compact && (panelOpen || !narrow)
  const panelLabel = panelOpen ? t('Hide chat and people') : t('Show chat and people')
  const PanelIcon = panelOpen ? PanelRightClose : PanelRightOpen
  const panelToggle = (
    <button
      type='button'
      onClick={() => setPanelOpen(open => !open)}
      aria-label={panelLabel}
      title={panelLabel}
      aria-pressed={panelOpen}
      className={narrow
        ? 'grid place-items-center w-7 h-7 rounded-md border border-foreground/20 bg-card text-foreground/75 hover:text-foreground shrink-0'
        // Square, rounded on the left, reaching over the panel's border (1px past the header's padding) to join it
        : cn('relative z-10 grid place-items-center w-10 h-10 -mr-[17px] shrink-0 rounded-l-xl border-y border-l border-foreground/10 text-foreground/75 hover:text-foreground', PANEL_BG)}
      data-testid='room-panel-toggle'
    >
      <PanelIcon className={narrow ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
    </button>
  )

  return (
    <div className='relative flex flex-col md:flex-row h-full min-h-0 bg-background text-foreground' data-testid='live-room' data-layout={isAudioRoom ? 'audio' : layout}>
      {reconnecting && (
        <div className='absolute top-3 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-2 h-8 px-3 rounded-full bg-neutral-900/85 text-white text-xs font-semibold shadow-lg' role='status' data-testid='room-reconnecting'>
          <span className='w-2 h-2 rounded-full bg-amber-400 animate-pulse' />{t('Reconnecting…')}
        </div>
      )}
      <div className='flex-1 min-w-0 min-h-0 flex flex-col'>
        <div className='flex items-center gap-3 px-4 py-3 border-b border-foreground/10'>
          {/* In its post, the post's header above already names the room and its host */}
          {!compact && (
            <span className='hidden xs:grid place-items-center w-9 h-9 rounded-lg bg-selected/20 text-selected shrink-0'>
              {isAudioRoom ? <Volume2 className='w-5 h-5' /> : <Video className='w-5 h-5' />}
            </span>
          )}
          <div className='min-w-0'>
            {!compact && <h1 className='m-0 text-base font-bold truncate' data-testid='room-title'>{room.name}</h1>}
            <div className={cn('flex items-center gap-1 text-foreground/60 min-w-0', compact ? 'text-sm font-semibold' : 'text-xs')}>
              <span className='shrink-0' data-testid='room-count'>{t('{{count}} here', { count: total })}</span>
              {!compact && host?.name && (
                <span className='inline-flex items-center gap-1.5 min-w-0' data-testid='room-hosted-by'>
                  <span aria-hidden='true'>·</span>
                  <span className='shrink-0'>{t('Hosted by')}</span>
                  <Avatar name={host.name} picture={host.avatarUrl} size={HOSTED_BY_AVATAR_SIZE} />
                  <span className='truncate font-semibold text-foreground/75'>{host.name}</span>
                </span>
              )}
            </div>
          </div>
          <span className='flex-1' />
          {isRecording && (
            <span className='inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-accent text-white text-xs font-bold shrink-0' role='status' data-testid='room-recording-on'>
              <span className='w-2 h-2 rounded-full bg-white animate-pulse' />{t('Recording')}
            </span>
          )}
          {captionsAvailable && (
            <span className='hidden sm:inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-foreground/20 bg-card text-xs font-semibold text-foreground/75 shrink-0' data-testid='room-captions-on'>
              <Captions className='w-3.5 h-3.5' />{transcriptKept ? t('Captions on, transcript kept') : t('Captions on')}
            </span>
          )}
          {stillKept && (
            <span
              className='hidden lg:inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-foreground/20 bg-card text-xs font-semibold text-foreground/75 shrink-0'
              title={t('A picture of this room is kept for its post')}
              data-testid='room-picture-kept'
            >
              <Camera className='w-3.5 h-3.5' />{t('Picture kept')}
            </span>
          )}
          <span className='inline-flex items-center gap-1.5 shrink-0'>
            {isHost && (
              <button type='button' onClick={endRoom} className='h-7 px-2.5 rounded-md border border-accent/60 text-xs font-bold text-accent hover:bg-accent/10' data-testid='room-end'>
                {t('End room')}
              </button>
            )}
            {!isAudioRoom && <LayoutPicker value={layoutChoice} onChange={pickLayout} />}
            {!compact && narrow && panelToggle}
            {onToggleExpand && (
              <button
                type='button'
                onClick={onToggleExpand}
                aria-label={expanded ? t('Exit full screen') : t('Full screen')}
                title={expanded ? t('Exit full screen') : t('Full screen')}
                className='grid place-items-center w-7 h-7 rounded-md border border-foreground/20 bg-card text-foreground/75 hover:text-foreground'
                data-testid='room-expand'
              >
                {expanded ? <Minimize2 className='w-3.5 h-3.5' /> : <Maximize2 className='w-3.5 h-3.5' />}
              </button>
            )}
          </span>
          {/* Beside the room, the toggle is a tab jutting from the side panel's edge (or the strip left of it) */}
          {!compact && !narrow && panelToggle}
        </div>

        {guestCheck.secondsLeft !== null && (
          <div role='alert' className='mx-4 mt-3 flex items-start gap-2 rounded-lg border-2 border-accent/60 bg-card px-3 py-2' data-testid='room-guest-warning'>
            <Users className='w-4 h-4 mt-0.5 text-accent shrink-0' />
            <span className='flex-1 min-w-0 text-sm font-semibold'>
              {member
                ? t('Nobody else from this group is here. Guests from outside the group will have to leave in {{seconds}} seconds unless a member joins.', { seconds: guestCheck.secondsLeft })
                : t('No member of this group is here. The room will close for guests in {{seconds}} seconds unless a member joins.', { seconds: guestCheck.secondsLeft })}
            </span>
          </div>
        )}

        {askCamera && !self.videoEnabled && (
          <div className='mx-4 mt-3 flex flex-wrap items-center gap-2 rounded-lg border-2 border-selected/50 bg-card px-3 py-2' data-testid='room-camera-prompt'>
            <Video className='w-4 h-4 text-selected shrink-0' />
            <span className='flex-1 min-w-0 text-sm font-semibold'>{t('This group asks people to turn their camera on. Turn yours on?')}</span>
            <button type='button' onClick={() => { setAskCamera(false); toggle(() => self.enableVideo()) }} className='h-8 px-3 rounded-md bg-selected text-white text-xs font-bold' data-testid='room-camera-prompt-on'>{t('Turn on camera')}</button>
            <button type='button' onClick={() => setAskCamera(false)} className='h-8 px-3 rounded-md border-2 border-foreground/20 text-xs font-bold text-foreground'>{t('Not now')}</button>
          </div>
        )}

        <div className={cn('relative flex-1 min-h-0 p-2 sm:p-4', isAudioRoom || layout === 'grid' ? 'overflow-auto' : 'overflow-hidden')}>
          {isAudioRoom && (
            <div className='max-w-3xl mx-auto'>
              <p className='m-0 mb-3 text-xs font-bold text-foreground/60'>{t('Speaking')}</p>
              <div className='flex flex-wrap gap-6 mb-8 min-h-[96px]'>
                {speakers.map(person => (
                  <div key={person.id} className='flex flex-col items-center gap-2 w-24' data-testid='room-speaker'>
                    <Avatar name={person.name} picture={person.picture} size={76} ring={speakerId === person.id} />
                    <span className='text-xs font-semibold text-center leading-tight'>{nameOf(person)}</span>
                    {hasStage && isHost && person !== self && (
                      <button type='button' onClick={() => toggle(() => stage.moveDown(person))} className='text-[11px] font-semibold text-foreground/60 underline hover:text-foreground' data-testid='room-move-down'>
                        {t('Move to listeners')}
                      </button>
                    )}
                    {!hasStage && hostActionsFor(person)}
                  </div>
                ))}
              </div>
              <p className='m-0 mb-3 text-xs font-bold text-foreground/60'>{t('Listening')}</p>
              <div className='flex flex-wrap gap-4'>
                {listeners.map(person => (
                  <div key={person.id} className='flex flex-col items-center gap-1.5 w-16' data-testid='room-listener'>
                    <span className='relative'>
                      <Avatar name={person.name} picture={person.picture} size={48} ring={wantsToSpeak(person)} />
                      {wantsToSpeak(person) && (
                        <span className='absolute -top-1 -right-1 grid place-items-center w-5 h-5 rounded-full bg-selected text-white' data-testid='room-hand-up'>
                          <Hand className='w-3 h-3' />
                        </span>
                      )}
                    </span>
                    <span className='text-[11px] text-foreground/70 text-center truncate w-full'>{nameOf(person)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!isAudioRoom && layout === 'grid' && (
            <>
              {sharedScreen && <div className='mb-3 h-[60vh] max-h-[60vh]'>{sharedScreen}</div>}
              <div className={cn('grid gap-3 content-start', columns)}>
                {gridPeople.map(person => tile(person))}
                {gridHidden > 0 && (
                  <div className='rounded-xl bg-foreground/10 aspect-video grid place-items-center text-sm font-semibold text-foreground/70'>
                    {t('{{count}} more in the room', { count: gridHidden })}
                  </div>
                )}
              </div>
            </>
          )}

          {!isAudioRoom && layout === 'spotlight' && (
            <div className='flex flex-col h-full min-h-0 gap-2'>
              <div className='flex-1 min-h-0'>{mainView}</div>
              {shownRest.length > 0 && (
                <div className='flex gap-2 overflow-x-auto shrink-0 h-20 sm:h-28' data-testid='room-strip'>
                  {shownRest.map(person => tile(person, { className: 'h-full shrink-0', picked: pinnedId === person.id, onPick: pickPerson }))}
                  {moreTile('h-full shrink-0')}
                </div>
              )}
            </div>
          )}

          {!isAudioRoom && layout === 'sidebar' && (
            <div className='flex h-full min-h-0 gap-3'>
              <div className='flex-1 min-w-0'>{mainView}</div>
              {shownRest.length > 0 && (
                <div className='flex flex-col gap-2 overflow-y-auto shrink-0 w-44 lg:w-56' data-testid='room-column'>
                  {shownRest.map(person => tile(person, { className: 'w-full shrink-0', picked: pinnedId === person.id, onPick: pickPerson }))}
                  {moreTile('w-full shrink-0')}
                </div>
              )}
            </div>
          )}

          {others.length === 0 && (isAudioRoom || layout === 'grid') && (
            <div className='mt-8 text-center'>
              <p className='m-0 text-sm font-bold'>{t('Nobody else is here yet')}</p>
              <p className='m-0 mt-1 text-xs text-foreground/60'>{t('Share the room so people can drop in.')}</p>
            </div>
          )}

          {showCaptions && captionShown && (
            <div className={cn('bottom-2 flex justify-center pointer-events-none', isAudioRoom || layout === 'grid' ? 'sticky mt-4' : 'absolute inset-x-2')} aria-live='polite' data-testid='room-caption'>
              <p className='m-0 max-w-2xl rounded-lg bg-neutral-900/85 text-white text-sm leading-snug px-3.5 py-2'>
                <b>{captionShown.name.split(' ')[0]}:</b> {captionShown.text}
              </p>
            </div>
          )}

          {aloneCheck.asking && (
            <div className='absolute inset-0 grid place-items-center bg-background/80 p-4' role='alertdialog' aria-label={t('Are you still here?')} data-testid='room-alone-check'>
              <div className='max-w-sm rounded-xl border-2 border-foreground/20 bg-card p-4 text-center shadow-lg'>
                <p className='m-0 text-base font-bold text-foreground'>{t('Are you still here?')}</p>
                <p className='m-0 mt-1 text-sm text-foreground/70'>{t('You are the only one in this room. You will leave it in {{seconds}} seconds.', { seconds: aloneCheck.secondsLeft })}</p>
                <div className='mt-3 flex justify-center gap-2'>
                  <button type='button' onClick={() => aloneCheck.stay()} className='h-9 px-4 rounded-md bg-selected text-white text-sm font-bold'>{t('I’m still here')}</button>
                  <button type='button' onClick={onLeave} className='h-9 px-4 rounded-md border-2 border-foreground/20 text-sm font-bold text-foreground'>{t('Leave')}</button>
                </div>
              </div>
            </div>
          )}

          {notice && (
            <div role='status' className='absolute top-3 left-1/2 -translate-x-1/2 z-10 max-w-[90%] rounded-full bg-card border border-foreground/20 px-4 py-1.5 text-xs font-semibold shadow'>
              {notice}
            </div>
          )}
        </div>

        {soundBlocked && (
          <button type='button' onClick={unblockSound} className='mx-4 mb-2 rounded-lg bg-selected text-white text-sm font-bold py-2'>
            {t('Click to hear the room')}
          </button>
        )}

        {hasStage && isHost && stage.requests.length > 0 && (
          <div className='mx-4 mb-2 flex flex-col gap-1.5' data-testid='room-stage-requests'>
            {stage.requests.map(request => (
              <div key={request.peerId} className='flex items-center gap-2 rounded-lg border-2 border-selected/50 bg-card px-3 py-2' data-testid='room-stage-request'>
                <Hand className='w-4 h-4 text-selected shrink-0' />
                <span className='flex-1 min-w-0 truncate text-sm font-semibold'>{t('{{name}} asked to speak', { name: request.displayName })}</span>
                <button type='button' onClick={() => toggle(() => stage.letUp(request))} className='h-8 px-3 rounded-md bg-selected text-white text-xs font-bold' data-testid='room-let-up'>{t('Let them speak')}</button>
                <button type='button' onClick={() => toggle(() => stage.decline(request))} className='h-8 px-3 rounded-md border-2 border-foreground/20 text-xs font-bold text-foreground'>{t('Not now')}</button>
              </div>
            ))}
          </div>
        )}

        {isHost && sharing.requests.length > 0 && (
          <div className='mx-4 mb-2 flex flex-col gap-1.5' data-testid='room-share-requests'>
            {sharing.requests.map(person => (
              <div key={person.id} className='flex items-center gap-2 rounded-lg border-2 border-selected/50 bg-card px-3 py-2' data-testid='room-share-request'>
                <MonitorUp className='w-4 h-4 text-selected shrink-0' />
                <span className='flex-1 min-w-0 truncate text-sm font-semibold'>{t('{{name}} asked to share their screen', { name: person.name })}</span>
                <button type='button' onClick={() => toggle(() => sharing.allow(person))} className='h-8 px-3 rounded-md bg-selected text-white text-xs font-bold' data-testid='room-share-allow'>{t('Allow')}</button>
                <button type='button' onClick={() => toggle(() => sharing.decline(person))} className='h-8 px-3 rounded-md border-2 border-foreground/20 text-xs font-bold text-foreground' data-testid='room-share-decline'>{t('Not now')}</button>
              </div>
            ))}
          </div>
        )}

        {speakRequests.length > 0 && (
          <div className='mx-4 mb-2 flex flex-col gap-1.5' data-testid='room-speak-requests'>
            {speakRequests.map(person => (
              <div key={person.id} className='flex items-center gap-2 rounded-lg border-2 border-selected/50 bg-card px-3 py-2' data-testid='room-speak-request'>
                <Hand className='w-4 h-4 text-selected shrink-0' />
                <span className='flex-1 min-w-0 truncate text-sm font-semibold'>{t('{{name}} asked to speak', { name: person.name })}</span>
                <button type='button' onClick={() => toggle(() => speakAsks.allow(person))} className='h-8 px-3 rounded-md bg-selected text-white text-xs font-bold' data-testid='room-speak-allow'>{t('Let them speak')}</button>
                <button type='button' onClick={() => toggle(() => speakAsks.decline(person))} className='h-8 px-3 rounded-md border-2 border-foreground/20 text-xs font-bold text-foreground'>{t('Not now')}</button>
              </div>
            ))}
          </div>
        )}

        {knocks.length > 0 && (
          <div className='mx-4 mb-2 flex flex-col gap-1.5' data-testid='room-knocks'>
            {knocks.map(knocker => (
              <div key={knocker.userId} className='flex items-center gap-2 rounded-lg border-2 border-selected/50 bg-card px-3 py-2' data-testid='room-knock'>
                <Avatar name={knocker.name} picture={knocker.avatarUrl} size={24} />
                <span className='flex-1 min-w-0 truncate text-sm font-semibold'>{t('{{name}} wants to join', { name: knocker.name })}</span>
                <button type='button' onClick={() => answerKnock(knocker, true)} className='h-8 px-3 rounded-md bg-selected text-white text-xs font-bold' data-testid='room-knock-admit'>{t('Admit')}</button>
                <button type='button' onClick={() => answerKnock(knocker, false)} className='h-8 px-3 rounded-md border-2 border-foreground/20 text-xs font-bold text-foreground' data-testid='room-knock-deny'>{t('Deny')}</button>
              </div>
            ))}
          </div>
        )}

        <div className='flex flex-wrap justify-center gap-x-1.5 gap-y-2 px-2 sm:px-4 pt-3 pb-4 border-t border-foreground/10'>
          {stage.onStage && (speakAllowed || self.audioEnabled) && (
            <ControlButton
              icon={self.audioEnabled ? Mic : MicOff}
              label={self.audioEnabled ? t('Mute') : t('Unmute')}
              active={self.audioEnabled}
              disabled={busy}
              testId='room-mic'
              onClick={toggleMic}
            />
          )}
          {hasStage && !stage.onStage && (
            <ControlButton
              icon={Hand}
              label={stage.asked ? t('Cancel request') : t('Ask to speak')}
              active={stage.asked}
              disabled={busy}
              testId='room-ask-to-speak'
              onClick={() => toggle(() => stage.asked ? stage.cancel() : stage.ask())}
            />
          )}
          {hasStage && stage.onStage && !isHost && (
            <ControlButton
              icon={ArrowDownToLine}
              label={t('Leave the stage')}
              disabled={busy}
              testId='room-step-down'
              onClick={() => toggle(stage.stepDown)}
            />
          )}
          {!isAudioRoom && (
            <ControlButton
              icon={self.videoEnabled ? Video : VideoOff}
              label={self.videoEnabled ? t('Stop video') : t('Start video')}
              active={self.videoEnabled}
              disabled={busy}
              testId='room-camera'
              onClick={() => toggle(() => { setAskCamera(false); return self.videoEnabled ? self.disableVideo() : self.enableVideo() })}
            />
          )}
          {!isAudioRoom && (canShare || self.screenShareEnabled) && (
            <ControlButton
              icon={MonitorUp}
              label={self.screenShareEnabled ? t('Stop sharing') : t('Share screen')}
              active={self.screenShareEnabled}
              disabled={busy}
              testId='room-screen'
              onClick={() => toggle(() => self.screenShareEnabled ? self.disableScreenShare() : self.enableScreenShare())}
            />
          )}
          {!isAudioRoom && !canShare && !self.screenShareEnabled && (
            <ControlButton
              icon={MonitorUp}
              label={sharing.asked ? t('Cancel request') : t('Ask to share')}
              active={sharing.asked}
              disabled={busy}
              testId='room-ask-to-share'
              onClick={() => toggle(() => sharing.asked ? sharing.cancel() : sharing.ask())}
            />
          )}
          {!hasStage && (
            <ControlButton
              icon={Hand}
              label={askToSpeak && !speakAllowed ? (myHandUp ? t('Cancel request') : t('Ask to speak')) : (myHandUp ? t('Lower hand') : t('Raise hand'))}
              active={myHandUp}
              testId='room-hand'
              onClick={() => toggle(toggleHand)}
            />
          )}
          {captionsAvailable && (
            <ControlButton
              icon={Captions}
              label={t('Captions')}
              active={showCaptions}
              testId='room-captions'
              onClick={() => setShowCaptions(shown => !shown)}
            />
          )}
          {canRecord && (
            <ControlButton
              icon={Circle}
              label={isRecording ? t('Stop recording') : t('Record')}
              active={isRecording}
              disabled={recordingBusy}
              testId='room-record'
              onClick={toggleRecording}
            />
          )}
          <span className='hidden sm:block w-4' />
          <ControlButton icon={PhoneOff} label={t('Leave')} danger testId='room-leave' onClick={onLeave} />
        </div>
      </div>

      {sidePanel && (
        <div
          className={narrow
            ? 'absolute inset-x-0 bottom-0 z-30 h-[65%] overflow-hidden rounded-t-2xl border-t-2 border-foreground/20 bg-card shadow-2xl'
            : cn('relative shrink-0 overflow-hidden border-l border-foreground/10 transition-[width] duration-300 ease-out motion-reduce:transition-none', PANEL_BG, panelOpen ? 'w-80' : 'w-3')}
          data-testid='room-panel-strip'
          data-open={panelOpen}
        >
          {/* Its contents keep their width and move with the panel's edge, so they slide in and out.
              Closed, they are hidden once the panel has slid shut. */}
          <div
            className={cn(
              'flex flex-col h-full min-h-0',
              !narrow && 'absolute inset-y-0 left-0 w-80 transition-[visibility] duration-300 motion-reduce:transition-none',
              !narrow && !panelOpen && 'invisible'
            )}
            data-testid='room-side-panel'
          >
            <div className='flex gap-1 p-2 border-b border-foreground/10'>
              {[...(captionsAvailable ? [['transcript', t('Transcript')]] : []), ['chat', t('Chat')], ['people', t('People')]].map(([id, label]) => (
                <button
                  key={id}
                  type='button'
                  onClick={() => setPanel(id)}
                  aria-pressed={panel === id}
                  className={cn('flex-1 h-8 rounded-md text-xs font-bold', panel === id ? 'bg-foreground/15 text-foreground' : 'text-foreground/60')}
                  data-testid={`room-panel-${id}`}
                >
                  {label}
                  {id === 'people' && ` (${total})`}
                </button>
              ))}
              <button
                type='button'
                onClick={() => setPanelOpen(false)}
                aria-label={t('Hide chat and people')}
                className='md:hidden grid place-items-center w-8 h-8 rounded-md text-foreground/70'
              >
                <X className='w-4 h-4' />
              </button>
            </div>
            <div ref={listRef} className={cn('flex-1 min-h-0', panel === 'chat' && chat ? 'overflow-hidden' : 'overflow-y-auto p-3')}>
              {panel === 'transcript' && (transcriptLines.length > 0
                ? transcriptLines.map(line => (
                  <div key={line.id} className='mb-3' data-testid='room-transcript-line'>
                    <p className='m-0 text-xs font-bold text-foreground/85'>{line.userId === self.userId ? t('You') : line.name}</p>
                    <p className={cn('m-0 text-sm break-words', line === speaking ? 'text-foreground/55' : 'text-foreground/80')}>{line.text}</p>
                  </div>
                ))
                : <p className='m-0 text-sm text-foreground/55'>{transcriptKept ? t('The transcript starts when someone speaks. It is kept for members of this group to read afterwards.') : t('The transcript starts when someone speaks. It is shown while you are in the room and is not saved.')}</p>)}
              {panel === 'chat' && chat}
              {panel === 'chat' && !chat && (messages.length > 0
                ? messages.map(message => (
                  <div key={message.id} className='mb-3' data-testid='room-message'>
                    <p className='m-0 text-xs font-bold text-foreground/85'>{message.userId === self.userId ? t('You') : message.displayName}</p>
                    <p className='m-0 text-sm text-foreground/80 break-words whitespace-pre-wrap'>{message.message}</p>
                  </div>
                ))
                : <p className='m-0 text-sm text-foreground/55'>{t('No messages in this room yet.')}</p>)}
              {panel === 'people' && everyone.map(person => (
                <div key={person.id} className='flex items-center gap-2.5 py-1.5' data-testid='room-person'>
                  <Avatar name={person.name} picture={person.picture} size={30} />
                  <span className='flex-1 min-w-0 truncate text-sm font-semibold'>{nameOf(person)}</span>
                  {handUp(person) && <Hand className='w-3.5 h-3.5 text-selected' />}
                  {person.screenShareEnabled && <MonitorUp className='w-3.5 h-3.5 text-selected' />}
                  {hostActionsFor(person)}
                  {person.audioEnabled ? <Mic className='w-3.5 h-3.5 text-foreground/60' /> : <MicOff className='w-3.5 h-3.5 text-foreground/40' />}
                </div>
              ))}
            </div>
            {panel === 'chat' && !chat && !canChatHere && (
              <p className='m-0 p-2 border-t border-foreground/10 text-center text-xs font-semibold text-foreground/60' role='status'>
                {chatMode === 'off' ? t('Chat is off in this room') : t('Only hosts can post here')}
              </p>
            )}
            {panel === 'chat' && !chat && canChat && (
              <div className='p-2 border-t border-foreground/10 flex gap-2'>
                <input
                  value={draft}
                  onChange={event => setDraft(event.target.value)}
                  onKeyDown={event => { if (event.key === 'Enter') send() }}
                  placeholder={t('Message the room')}
                  aria-label={t('Message the room')}
                  maxLength={2000}
                  data-testid='room-chat-input'
                  className='flex-1 min-w-0 h-9 rounded-lg border-2 border-foreground/20 bg-card text-sm text-foreground px-3 outline-none focus:border-focus'
                />
                <button type='button' onClick={send} disabled={!draft.trim()} className='h-9 px-3 rounded-lg bg-selected text-white text-sm font-bold disabled:opacity-50'>
                  {t('Send')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div data-room-audio className='hidden'>
        {others.map(person => person.audioEnabled && person.audioTrack
          ? <RemoteAudio key={person.id} track={person.audioTrack} onBlocked={onBlocked} />
          : null)}
        {others.map(person => person.screenShareEnabled && person.screenShareTracks?.audio
          ? <RemoteAudio key={`${person.id}-screen`} track={person.screenShareTracks.audio} onBlocked={onBlocked} />
          : null)}
      </div>
    </div>
  )
}

export default function RoomScreen ({ roomId, host, onLeft, compact, expanded, onToggleExpand, chat }) {
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const [meeting, setMeeting] = useState(null)
  const [room, setRoom] = useState(null)
  const [captionsAvailable, setCaptionsAvailable] = useState(false)
  const [canRecord, setCanRecord] = useState(false)
  const [transcriptKept, setTranscriptKept] = useState(false)
  const [still, setStill] = useState({ kept: false, takes: false })
  const [role, setRole] = useState('participant')
  // How the group's stewards chose people come in: { cameraPrompt, canShareScreen, screenShare }
  const [joinedWith, setJoinedWith] = useState({})
  const [status, setStatus] = useState({ state: 'joining' })
  const [attempt, setAttempt] = useState(0)
  // Whether this person has been warned that guests are about to be put out, to explain being removed
  const guestWarned = useRef(false)
  // A guest knocking: asked again every few seconds, showing the waiting screen meanwhile
  const knocking = useRef(false)
  // Until when this join's token can still get back into the room after a dropped connection
  const tokenGoodUntil = useRef(0)
  // How many new joins have been tried in a row by themselves, after a dropped connection
  const rejoining = useRef(0)
  // The connection dropped and the SDK is getting back in with the token it has
  const [reconnecting, setReconnecting] = useState(false)

  useEffect(() => {
    let cancelled = false
    let retry = null
    let stale = null
    let settled = null
    let client = null
    const leaveQuietly = () => { if (client) client.leave().catch(() => {}) }
    // A new join, with a new token from the server: by itself a few times, then the person is asked
    const rejoin = () => {
      if (cancelled) return
      clearTimeout(stale)
      setReconnecting(false)
      if (rejoining.current >= AUTO_REJOIN_TRIES) {
        rejoining.current = 0
        leaveQuietly()
        setMeeting(null)
        setStatus({ state: 'left', reason: 'disconnected' })
        return
      }
      rejoining.current++
      // Leaving the old connection is left to this effect's cleanup
      setAttempt(count => count + 1)
    }
    const onRoomLeft = ({ state }) => {
      if (cancelled) return
      if (state === 'disconnected' && Date.now() < tokenGoodUntil.current) {
        // The SDK gets back in by itself while its token is good; once that runs out, a new join
        setReconnecting(true)
        clearTimeout(stale)
        stale = setTimeout(rejoin, tokenGoodUntil.current - Date.now())
        return
      }
      // A token too old to get back in with, or the SDK gave up: join again with a new one
      if (state === 'disconnected' || state === 'failed') return rejoin()
      setMeeting(null)
      setStatus({ state: 'left', reason: state === 'kicked' && guestWarned.current ? 'guests' : state })
    }
    const onReconnected = () => {
      if (cancelled) return
      clearTimeout(stale)
      setReconnecting(false)
    }
    const onRoomJoined = ({ reconnected } = {}) => { if (reconnected) onReconnected() }
    const onSocket = ({ state } = {}) => { if (state === 'connected') onReconnected() }
    if (!knocking.current) setStatus({ state: 'joining', again: rejoining.current > 0 })
    setMeeting(null)
    setReconnecting(false)

    ;(async () => {
      const response = await dispatch(joinLiveRoom(roomId))
      const joined = response?.payload?.data?.joinLiveRoom
      if (cancelled) return
      if (response?.error || !joined) throw Object.assign(new Error(response?.payload?.message || t('You could not join this room.')), { extensions: response?.payload?.extensions })
      tokenGoodUntil.current = (Date.parse(joined.authTokenExpiresAt) || Date.now() + TOKEN_MINUTES * 60 * 1000) - TOKEN_MARGIN_SECONDS * 1000

      // The SDK is large, so it is fetched only when someone opens a room
      const { default: RealtimeKitClient } = await import('@cloudflare/realtimekit')
      if (cancelled) return
      knocking.current = false
      // The microphone starts as the group chose (off for someone who has to ask first); the camera always starts off
      const audio = micOnWhenJoining(joined.micOnJoin, joined.role) && joined.canSpeak !== false
      client = await RealtimeKitClient.init({ authToken: joined.authToken, defaults: { audio, video: false } })
      if (cancelled) return leaveQuietly()
      await client.join()
      if (cancelled) return leaveQuietly()
      client.self.on('roomLeft', onRoomLeft)
      client.self.on('roomJoined', onRoomJoined)
      client.meta?.on?.('socketConnectionUpdate', onSocket)
      settled = setTimeout(() => { rejoining.current = 0 }, REJOIN_SETTLED_SECONDS * 1000)
      setRoom(joined.room)
      setCaptionsAvailable(!!joined.captions)
      setCanRecord(!!joined.canRecord)
      setTranscriptKept(!!joined.transcriptKept)
      setStill({ kept: !!joined.stillKept, takes: !!joined.takesStill })
      setRole(joined.role)
      setJoinedWith({ cameraPrompt: !!joined.cameraPrompt, canShareScreen: joined.canShareScreen !== false, screenShare: joined.screenShare === 'hosts' ? 'hosts' : 'everyone', guarded: !!joined.guarded, member: joined.member !== false, askToSpeak: !!joined.askToSpeak, canSpeak: joined.canSpeak !== false, canChat: joined.canChat !== false, chatMode: joined.chat || 'on' })
      guestWarned.current = false
      setMeeting(client)
      setStatus({ state: 'joined' })
    })().catch(err => {
      if (cancelled) return
      leaveQuietly()
      const code = err?.extensions?.code
      // Joining again after a dropped connection: the network may not be back yet, so it is tried again
      // in a few seconds, unless the server said why this person cannot come in
      if (rejoining.current > 0 && !code && rejoining.current < AUTO_REJOIN_TRIES) {
        rejoining.current++
        retry = setTimeout(() => setAttempt(count => count + 1), AUTO_REJOIN_SECONDS * 1000)
        return
      }
      rejoining.current = 0
      // A guest who knocks waits, and asks again in a few seconds, until a member lets them in
      if (code === 'LIVE_ROOM_KNOCKING') {
        knocking.current = true
        setStatus({ state: 'knocking' })
        retry = setTimeout(() => setAttempt(count => count + 1), KNOCK_RETRY_SECONDS * 1000)
        return
      }
      knocking.current = false
      if (code === 'LIVE_ROOM_KNOCK_DENIED') return setStatus({ state: 'error', message: t('You were not let in this time.') })
      // A guest turned away is told why in their own language
      const needsMember = code === 'LIVE_ROOM_NEEDS_MEMBER'
      setStatus({
        state: 'error',
        message: needsMember
          ? (err.extensions.timed
              ? t('You can join this room from 15 minutes before it starts until 15 minutes after it ends, or while a member of its group is in it.')
              : t('You can join this room while a member of its group is in it. Try again when one of them is here.'))
          : err?.message || String(err)
      })
    })

    return () => {
      cancelled = true
      clearTimeout(retry)
      clearTimeout(stale)
      clearTimeout(settled)
      if (client) {
        client.self.removeListener('roomLeft', onRoomLeft)
        client.self.removeListener('roomJoined', onRoomJoined)
        client.meta?.removeListener?.('socketConnectionUpdate', onSocket)
      }
      leaveQuietly()
    }
  }, [dispatch, roomId, attempt, t])

  const leave = useCallback(async reason => {
    if (meeting) await meeting.leave().catch(() => {})
    // Someone taken out for being alone, or as a guest with no member here, is told why
    if (reason === 'alone' || reason === 'guests') {
      setMeeting(null)
      setStatus({ state: 'left', reason })
      return
    }
    if (onLeft) onLeft(reason)
  }, [meeting, onLeft])

  if (status.state === 'joined' && meeting && room) return <Room meeting={meeting} room={room} role={role} host={host} {...joinedWith} onGuestWarning={warned => { guestWarned.current = warned }} captionsAvailable={captionsAvailable} transcriptKept={transcriptKept} stillKept={still.kept} takesStill={still.takes} canRecord={canRecord} onLeave={leave} compact={compact} expanded={expanded} onToggleExpand={onToggleExpand} chat={chat} reconnecting={reconnecting} />

  const leftMessage = {
    kicked: t('You were removed from the room.'),
    ended: t('This room was ended.'),
    disconnected: t('You were disconnected from the room.'),
    failed: t('You were disconnected from the room.'),
    alone: t('You left the room because nobody else was there.'),
    guests: t('The room closed to guests because no member of its group was in it.')
  }[status.reason] || t('You left the room.')

  if (status.state === 'knocking') {
    return (
      <div className='h-full grid place-items-center p-6 text-center' data-testid='live-room-knocking'>
        <div>
          <Loading />
          <p className='m-0 mt-3 text-sm font-bold text-foreground' role='status'>{t('Waiting for someone to let you in')}</p>
          <p className='m-0 mt-1 text-xs text-foreground/60'>{t('A member of this group in the room will let you in.')}</p>
          {onLeft && (
            <button type='button' onClick={() => { knocking.current = false; onLeft() }} className='mt-4 text-sm font-bold text-selected' data-testid='live-room-knock-cancel'>
              {t('Stop waiting')}
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className='h-full grid place-items-center p-6 text-center' data-testid='live-room-status'>
      {status.state === 'joining'
        ? <div><Loading /><p className='m-0 mt-3 text-sm text-foreground/70' data-testid='live-room-joining'>{status.again ? t('Reconnecting…') : t('Joining the room…')}</p></div>
        : (
          <div>
            <p className='m-0 text-sm font-bold text-foreground' role={status.state === 'error' ? 'alert' : undefined}>
              {status.state === 'error' ? status.message : leftMessage}
            </p>
            <div className='mt-4 flex items-center justify-center gap-4'>
              <button type='button' onClick={() => setAttempt(count => count + 1)} className='h-9 px-4 rounded-md bg-selected text-white text-sm font-bold'>
                {status.state === 'error' ? t('Try again') : t('Rejoin')}
              </button>
              {onLeft && <button type='button' onClick={() => onLeft()} className='text-sm font-bold text-selected'>{t('Close')}</button>}
            </div>
          </div>
          )}
    </div>
  )
}
