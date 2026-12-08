/* global MediaStream */
import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { ArrowDownToLine, Camera, Captions, Circle, Hand, Maximize2, Mic, MicOff, Minimize2, MonitorUp, PhoneOff, Video, VideoOff, Volume2 } from 'lucide-react'
import Loading from 'components/Loading'
import { endLiveRoom, joinLiveRoom, startLiveRoomRecording, stopLiveRoomRecording } from 'store/actions/liveRooms'
import { cn } from 'util/index'
import useAloneTimeout from './useAloneTimeout'
import useRoomStill from './useRoomStill'

/**
 * One live room: a video grid or an audio stage, the controls, and a side
 * panel with the room's chat and who is here.
 *
 * A room belongs to a live room post, which is what shows this: small inside
 * the post (`compact`, no side panel), or filling the view (`expanded`), where
 * the side panel's chat is the post's comments (`chat`).
 *
 * The server decides who may come in (joinLiveRoom) and hands back a token for
 * this person alone. The media itself goes through the provider's SDK, which
 * is loaded only when a room is opened.
 */

const MAX_TILES = 11

// Re-renders when anything about the meeting changes. The meeting object is
// the state: components read from it directly on each render.
function useMeetingUpdates (meeting) {
  const [, bump] = useReducer(count => count + 1, 0)
  useEffect(() => {
    if (!meeting) return
    const sources = [meeting.self, meeting.participants, meeting.participants?.joined, meeting.chat, meeting.meta, meeting.recording, meeting.stage].filter(Boolean)
    sources.forEach(source => source.addListener('*', bump))
    return () => sources.forEach(source => source.removeListener('*', bump))
  }, [meeting])
}

function Avatar ({ name, picture, size = 56, ring, onDark }) {
  const initials = (name || '?').split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()
  return (
    <span
      className={cn('inline-grid place-items-center rounded-full font-bold overflow-hidden shrink-0', onDark ? 'bg-neutral-700 text-white' : 'bg-foreground/15 text-foreground', ring && 'ring-2 ring-selected ring-offset-2 ring-offset-background')}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
    >
      {picture ? <img src={picture} alt='' className='w-full h-full object-cover' /> : initials}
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

function VideoTile ({ person, isSelf, speaking, label, hand }) {
  return (
    <div
      className={cn('relative rounded-xl overflow-hidden bg-neutral-900 aspect-video', speaking ? 'ring-2 ring-selected' : 'ring-1 ring-foreground/10')}
      data-testid='room-tile'
    >
      <CameraVideo person={person} mirrored={isSelf} />
      {!person.videoEnabled && (
        <div className='absolute inset-0 grid place-items-center'>
          <Avatar name={person.name} picture={person.picture} size={72} onDark />
        </div>
      )}
      {hand && (
        <span className='absolute top-2 right-2 grid place-items-center w-7 h-7 rounded-full bg-selected text-white shadow' data-testid='room-hand-up'>
          <Hand className='w-4 h-4' />
        </span>
      )}
      <div className='absolute left-2 right-2 bottom-2 flex items-center gap-1.5 text-white text-xs font-semibold'>
        {!person.audioEnabled && <span className='grid place-items-center w-5 h-5 rounded-full bg-black/60'><MicOff className='w-3 h-3' /></span>}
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

  return { hands, mine, toggle }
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

function Room ({ meeting, room, role, captionsAvailable, transcriptKept, stillKept, takesStill, canRecord, onLeave, compact, expanded, onToggleExpand, chat }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  useMeetingUpdates(meeting)
  // Whether the room is being recorded comes from the provider, so everyone in it sees the same thing
  const recordingState = meeting.recording?.recordingState
  const isRecording = recordingState === 'RECORDING' || recordingState === 'STARTING'
  const [recordingBusy, setRecordingBusy] = useState(false)
  const [speakerId, setSpeakerId] = useState(null)
  const [panel, setPanel] = useState('chat')
  const [showCaptions, setShowCaptions] = useState(captionsAvailable)
  const { lines: transcript, current: speaking } = useLiveCaptions(meeting, captionsAvailable)
  const caption = speaking || transcript[transcript.length - 1]
  const transcriptLines = speaking ? [...transcript, speaking] : transcript
  const [draft, setDraft] = useState('')
  // Someone coming into a room whose words are kept is told so first
  const [notice, setNotice] = useState(transcriptKept ? t('What is said here is kept as a transcript') : stillKept ? t('A picture of this room is kept for its post') : t('You joined muted'))
  useRoomStill(room.id, takesStill)
  const [soundBlocked, setSoundBlocked] = useState(false)
  const [busy, setBusy] = useState(false)
  const listRef = useRef(null)

  const self = meeting.self
  const others = meeting.participants.joined.toArray()
  const isAudioRoom = room.mode === 'audio'
  const messages = (meeting.chat?.messages || []).filter(message => message.type === 'text')
  const canChat = self.permissions?.chatPublic?.canSend !== false
  const total = others.length + 1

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
  }, [messages.length, transcript.length, panel])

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

  // Someone left alone for a long time is asked if they are still there, then leaves
  const leaveAlone = useCallback(() => onLeave('alone'), [onLeave])
  const aloneCheck = useAloneTimeout(others.length === 0, leaveAlone)

  const onHandRaised = useCallback(peerId => {
    const person = meeting.participants.joined.toArray().find(other => other.id === peerId)
    if (person) setNotice(t('{{name}} raised their hand', { name: person.name }))
  }, [meeting, t])
  const { hands, mine: myHandUp, toggle: toggleHand } = useRaisedHands(meeting, onHandRaised)
  const handUp = person => person === self ? myHandUp : hands.has(person.id)

  const hasStage = isAudioRoom && room.speakers === 'stage'
  const isHost = role === 'host'
  const stage = useStage(meeting, hasStage, isHost, setNotice, t)

  const onBlocked = useCallback(() => setSoundBlocked(true), [])
  const unblockSound = () => {
    document.querySelectorAll('[data-room-audio] audio').forEach(element => element.play().catch(() => {}))
    setSoundBlocked(false)
  }

  const sharer = self.screenShareEnabled ? self : others.find(person => person.screenShareEnabled)
  const shownOthers = others.slice(0, MAX_TILES)
  const hidden = others.length - shownOthers.length
  // Tiles are as large as the number of people allows
  const tiles = shownOthers.length + 1 + (hidden > 0 ? 1 : 0)
  const columns = tiles === 1 ? 'grid-cols-1 max-w-2xl mx-auto' : tiles <= 4 ? 'grid-cols-1 sm:grid-cols-2' : tiles <= 9 ? 'grid-cols-2 lg:grid-cols-3' : 'grid-cols-2 lg:grid-cols-4'
  // With a stage, the people on it are the speakers whether or not they are talking;
  // in an open room, whoever has their microphone on is
  const speaks = person => hasStage
    ? (person === self ? stage.onStage : person.stageStatus === ON_STAGE)
    : person.audioEnabled
  const speakers = [self, ...others].filter(speaks)
  const listeners = [self, ...others].filter(person => !speaks(person))
  const askedIds = new Set(stage.requests.map(request => request.peerId))
  const wantsToSpeak = person => hasStage ? (person === self ? stage.asked : askedIds.has(person.id)) : handUp(person)
  const nameOf = person => person === self ? t('You') : person.name

  return (
    <div className='flex flex-col md:flex-row h-full min-h-0 bg-background text-foreground' data-testid='live-room'>
      <div className='flex-1 min-w-0 min-h-0 flex flex-col'>
        <div className='flex items-center gap-3 px-4 py-3 border-b border-foreground/10'>
          <span className='grid place-items-center w-9 h-9 rounded-lg bg-selected/20 text-selected shrink-0'>
            {isAudioRoom ? <Volume2 className='w-5 h-5' /> : <Video className='w-5 h-5' />}
          </span>
          <div className='min-w-0'>
            <h1 className='m-0 text-base font-bold truncate'>{room.name}</h1>
            <p className='m-0 text-xs text-foreground/60 truncate'>
              {t('{{count}} here', { count: total })}
              {room.topic ? ` · ${room.topic}` : ''}
            </p>
          </div>
          {isRecording && (
            <span className='ml-auto inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-accent text-white text-xs font-bold shrink-0' role='status' data-testid='room-recording-on'>
              <span className='w-2 h-2 rounded-full bg-white animate-pulse' />{t('Recording')}
            </span>
          )}
          {captionsAvailable && (
            <span className={cn(!isRecording && 'ml-auto', 'inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-foreground/20 bg-card text-xs font-semibold text-foreground/75 shrink-0')} data-testid='room-captions-on'>
              <Captions className='w-3.5 h-3.5' />{transcriptKept ? t('Captions on, transcript kept') : t('Captions on')}
            </span>
          )}
          {stillKept && (
            <span
              className={cn(!isRecording && !captionsAvailable && 'ml-auto', 'hidden sm:inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-foreground/20 bg-card text-xs font-semibold text-foreground/75 shrink-0')}
              title={t('A picture of this room is kept for its post')}
              data-testid='room-picture-kept'
            >
              <Camera className='w-3.5 h-3.5' />{t('Picture kept')}
            </span>
          )}
          <span className={cn(!isRecording && !captionsAvailable && !stillKept && 'ml-auto', 'inline-flex items-center gap-1.5 shrink-0', !isRecording && !captionsAvailable && stillKept && 'max-sm:ml-auto')}>
            {isHost && (
              <button type='button' onClick={endRoom} className='h-7 px-2.5 rounded-md border border-accent/60 text-xs font-bold text-accent hover:bg-accent/10' data-testid='room-end'>
                {t('End room')}
              </button>
            )}
            {onToggleExpand && (
              <button
                type='button'
                onClick={onToggleExpand}
                aria-label={expanded ? t('Back to the post') : t('Fill the view')}
                title={expanded ? t('Back to the post') : t('Fill the view')}
                className='grid place-items-center w-7 h-7 rounded-md border border-foreground/20 bg-card text-foreground/75 hover:text-foreground'
                data-testid='room-expand'
              >
                {expanded ? <Minimize2 className='w-3.5 h-3.5' /> : <Maximize2 className='w-3.5 h-3.5' />}
              </button>
            )}
          </span>
        </div>

        <div className='relative flex-1 min-h-0 overflow-auto p-4'>
          {sharer && (
            <div className='mb-3'>
              <p className='m-0 mb-1 text-xs font-semibold text-foreground/60'>
                {sharer === self ? t('You are sharing your screen') : t('{{name}} is sharing their screen', { name: sharer.name })}
              </p>
              <TrackVideo track={sharer.screenShareTracks?.video} className='w-full max-h-[60vh] rounded-xl bg-black object-contain' />
            </div>
          )}

          {isAudioRoom
            ? (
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
              )
            : (
              <div className={cn('grid gap-3 content-start', columns)}>
                {shownOthers.map(person => (
                  <VideoTile key={person.id} person={person} speaking={speakerId === person.id} label={person.name} hand={handUp(person)} />
                ))}
                <VideoTile person={self} isSelf speaking={speakerId === self.id && self.audioEnabled} label={t('You')} hand={myHandUp} />
                {hidden > 0 && (
                  <div className='rounded-xl bg-foreground/10 aspect-video grid place-items-center text-sm font-semibold text-foreground/70'>
                    {t('{{count}} more in the room', { count: hidden })}
                  </div>
                )}
              </div>
              )}

          {others.length === 0 && (
            <div className='mt-8 text-center'>
              <p className='m-0 text-sm font-bold'>{t('Nobody else is here yet')}</p>
              <p className='m-0 mt-1 text-xs text-foreground/60'>{t('Share the room so people can drop in.')}</p>
            </div>
          )}

          {showCaptions && captionShown && (
            <div className='sticky bottom-0 mt-4 flex justify-center pointer-events-none' aria-live='polite' data-testid='room-caption'>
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
            <div role='status' className='absolute top-3 left-1/2 -translate-x-1/2 max-w-[90%] rounded-full bg-card border border-foreground/20 px-4 py-1.5 text-xs font-semibold shadow'>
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

        <div className='flex justify-center gap-1.5 px-4 pt-3 pb-4 border-t border-foreground/10'>
          {stage.onStage && (
            <ControlButton
              icon={self.audioEnabled ? Mic : MicOff}
              label={self.audioEnabled ? t('Mute') : t('Unmute')}
              active={self.audioEnabled}
              disabled={busy}
              testId='room-mic'
              onClick={() => toggle(() => self.audioEnabled ? self.disableAudio() : self.enableAudio())}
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
              onClick={() => toggle(() => self.videoEnabled ? self.disableVideo() : self.enableVideo())}
            />
          )}
          {!isAudioRoom && (
            <ControlButton
              icon={MonitorUp}
              label={self.screenShareEnabled ? t('Stop sharing') : t('Share screen')}
              active={self.screenShareEnabled}
              disabled={busy}
              testId='room-screen'
              onClick={() => toggle(() => self.screenShareEnabled ? self.disableScreenShare() : self.enableScreenShare())}
            />
          )}
          {!hasStage && (
            <ControlButton
              icon={Hand}
              label={myHandUp ? t('Lower hand') : t('Raise hand')}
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
          <span className='w-4' />
          <ControlButton icon={PhoneOff} label={t('Leave')} danger testId='room-leave' onClick={onLeave} />
        </div>
      </div>

      {!compact && (
        <div className='w-full md:w-80 shrink-0 md:border-l border-t md:border-t-0 border-foreground/10 flex flex-col min-h-0 max-h-[45vh] md:max-h-none bg-card/40' data-testid='room-side-panel'>
          <div className='flex gap-1 p-2 border-b border-foreground/10'>
            {[...(captionsAvailable ? [['transcript', t('Transcript')]] : []), ['chat', t('Chat')], ['people', t('People')]].map(([id, label]) => (
              <button
                key={id}
                type='button'
                onClick={() => setPanel(id)}
                aria-pressed={panel === id}
                className={cn('flex-1 h-8 rounded-md text-xs font-bold', panel === id ? 'bg-foreground/15 text-foreground' : 'text-foreground/60')}
              >
                {label}
              </button>
            ))}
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
            {panel === 'people' && [self, ...others].map(person => (
              <div key={person.id} className='flex items-center gap-2.5 py-1.5'>
                <Avatar name={person.name} picture={person.picture} size={30} />
                <span className='flex-1 min-w-0 truncate text-sm font-semibold'>{nameOf(person)}</span>
                {handUp(person) && <Hand className='w-3.5 h-3.5 text-selected' />}
                {person.audioEnabled ? <Mic className='w-3.5 h-3.5 text-foreground/60' /> : <MicOff className='w-3.5 h-3.5 text-foreground/40' />}
              </div>
            ))}
          </div>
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

export default function RoomScreen ({ roomId, onLeft, compact, expanded, onToggleExpand, chat }) {
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const [meeting, setMeeting] = useState(null)
  const [room, setRoom] = useState(null)
  const [captionsAvailable, setCaptionsAvailable] = useState(false)
  const [canRecord, setCanRecord] = useState(false)
  const [transcriptKept, setTranscriptKept] = useState(false)
  const [still, setStill] = useState({ kept: false, takes: false })
  const [role, setRole] = useState('participant')
  const [status, setStatus] = useState({ state: 'joining' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    let client = null
    const leaveQuietly = () => { if (client) client.leave().catch(() => {}) }
    const onRoomLeft = ({ state }) => {
      if (cancelled) return
      setMeeting(null)
      setStatus({ state: 'left', reason: state })
    }
    setStatus({ state: 'joining' })
    setMeeting(null)

    ;(async () => {
      const response = await dispatch(joinLiveRoom(roomId))
      const joined = response?.payload?.data?.joinLiveRoom
      if (cancelled) return
      if (response?.error || !joined) throw new Error(response?.payload?.message || t('You could not join this room.'))

      // The SDK is large, so it is fetched only when someone opens a room
      const { default: RealtimeKitClient } = await import('@cloudflare/realtimekit')
      if (cancelled) return
      client = await RealtimeKitClient.init({ authToken: joined.authToken, defaults: { audio: false, video: false } })
      if (cancelled) return leaveQuietly()
      await client.join()
      if (cancelled) return leaveQuietly()
      client.self.on('roomLeft', onRoomLeft)
      setRoom(joined.room)
      setCaptionsAvailable(!!joined.captions)
      setCanRecord(!!joined.canRecord)
      setTranscriptKept(!!joined.transcriptKept)
      setStill({ kept: !!joined.stillKept, takes: !!joined.takesStill })
      setRole(joined.role)
      setMeeting(client)
      setStatus({ state: 'joined' })
    })().catch(err => {
      if (cancelled) return
      leaveQuietly()
      setStatus({ state: 'error', message: err?.message || String(err) })
    })

    return () => {
      cancelled = true
      if (client) client.self.removeListener('roomLeft', onRoomLeft)
      leaveQuietly()
    }
  }, [dispatch, roomId, attempt, t])

  const leave = useCallback(async reason => {
    if (meeting) await meeting.leave().catch(() => {})
    // Someone taken out for being alone is told why, and can come straight back
    if (reason === 'alone') {
      setMeeting(null)
      setStatus({ state: 'left', reason: 'alone' })
      return
    }
    if (onLeft) onLeft(reason)
  }, [meeting, onLeft])

  if (status.state === 'joined' && meeting && room) return <Room meeting={meeting} room={room} role={role} captionsAvailable={captionsAvailable} transcriptKept={transcriptKept} stillKept={still.kept} takesStill={still.takes} canRecord={canRecord} onLeave={leave} compact={compact} expanded={expanded} onToggleExpand={onToggleExpand} chat={chat} />

  const leftMessage = {
    kicked: t('You were removed from the room.'),
    ended: t('This room was ended.'),
    disconnected: t('You were disconnected from the room.'),
    failed: t('You were disconnected from the room.'),
    alone: t('You left the room because nobody else was there.')
  }[status.reason] || t('You left the room.')

  return (
    <div className='h-full grid place-items-center p-6 text-center' data-testid='live-room-status'>
      {status.state === 'joining'
        ? <div><Loading /><p className='m-0 mt-3 text-sm text-foreground/70'>{t('Joining the room…')}</p></div>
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
