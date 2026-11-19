import React, { useCallback, useEffect, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Link, Route, Routes, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Lock, Trash2, Video, Volume2, X } from 'lucide-react'
import { groupUrl } from '@hylo/navigation'
import Loading from 'components/Loading'
import { LIVE_ROOMS } from 'config/featureFlags'
import { useViewHeader } from 'contexts/ViewHeaderContext'
import { closeLiveRoom, createLiveRoom, deleteLiveRoomRecording, fetchGroupLiveRoomRecordings, fetchGroupLiveRooms, fetchLiveRoomRecordingUrl } from 'store/actions/liveRooms'
import { hasFeature } from 'store/models/Me'
import getGroupForSlug from 'store/selectors/getGroupForSlug'
import getMe from 'store/selectors/getMe'
import { cn } from 'util/index'
import RoomScreen from './RoomScreen'
import TranscriptView, { TranscriptsList } from './Transcripts'

/**
 * Live rooms (Hylo Pro): the rooms of a group that its members can drop into,
 * and one room once someone has opened it.
 */

function OpenRoomForm ({ groupId, onOpened }) {
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [topic, setTopic] = useState('')
  const [mode, setMode] = useState('video')
  const [stage, setStage] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  const submit = async event => {
    event.preventDefault()
    if (!name.trim() || saving) return
    setSaving(true)
    setError(null)
    const response = await dispatch(createLiveRoom(groupId, { name, mode, topic, speakers: stage ? 'stage' : 'open' }))
    const room = response?.payload?.data?.createLiveRoom
    setSaving(false)
    if (response?.error || !room) return setError(response?.payload?.message || t('Something went wrong. Please try again.'))
    setName('')
    setTopic('')
    onOpened(room)
  }

  const field = 'block w-full h-10 rounded-lg border-2 border-foreground/20 bg-card text-sm text-foreground px-3 outline-none focus:border-focus'
  return (
    <form onSubmit={submit} className='rounded-lg border-2 border-foreground/15 bg-card p-3 flex flex-col gap-2' data-testid='open-room-form'>
      <h2 className='m-0 text-sm font-bold text-foreground'>{t('Open a room')}</h2>
      <input value={name} onChange={event => setName(event.target.value)} maxLength={80} placeholder={t('Room name')} aria-label={t('Room name')} className={field} data-testid='open-room-name' />
      <input value={topic} onChange={event => setTopic(event.target.value)} maxLength={200} placeholder={t('Topic (optional)')} aria-label={t('Topic (optional)')} className={field} />
      <div className='flex flex-wrap items-center gap-2'>
        {[['video', t('Video room'), Video], ['audio', t('Audio room'), Volume2]].map(([id, label, Icon]) => (
          <button
            key={id}
            type='button'
            onClick={() => setMode(id)}
            aria-pressed={mode === id}
            data-testid={`open-room-mode-${id}`}
            className={cn(
              'inline-flex items-center gap-1.5 h-9 px-3 rounded-full border-2 text-xs font-semibold',
              mode === id ? 'border-selected bg-selected/15 text-foreground' : 'border-foreground/20 bg-card text-foreground/70'
            )}
          >
            <Icon className='w-4 h-4' />{label}
          </button>
        ))}
        <button type='submit' disabled={saving || !name.trim()} className='ml-auto h-9 px-4 rounded-md bg-selected text-white text-sm font-bold disabled:opacity-50' data-testid='open-room-submit'>
          {saving ? t('Opening…') : t('Open room')}
        </button>
      </div>
      {mode === 'audio' && (
        <label className='flex items-start gap-2 text-xs text-foreground/80'>
          <input type='checkbox' checked={stage} onChange={event => setStage(event.target.checked)} className='mt-0.5' data-testid='open-room-stage' />
          <span>
            <b className='block text-foreground'>{t('Listeners ask to speak')}</b>
            {t('For larger rooms. You and the stewards speak; everyone else listens until one of you lets them up.')}
          </span>
        </label>
      )}
      {error && <p className='m-0 text-sm text-accent' role='alert'>{error}</p>}
    </form>
  )
}

const formatDuration = seconds => {
  const minutes = Math.floor((seconds || 0) / 60)
  return `${minutes}:${String((seconds || 0) % 60).padStart(2, '0')}`
}
const formatSize = bytes => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round((bytes || 0) / 1e6))} MB`

// The group's recordings. Each is a private file: opening one asks the server for a link that works for an hour.
function Recordings ({ group }) {
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const [recordings, setRecordings] = useState(null)
  const [canManage, setCanManage] = useState(false)
  const [error, setError] = useState(null)
  const groupId = group.id

  const load = useCallback(async () => {
    const response = await dispatch(fetchGroupLiveRoomRecordings(groupId))
    const result = response?.payload?.data?.groupLiveRoomRecordings
    if (!response?.error && result) {
      setRecordings(result.recordings)
      setCanManage(!!result.canManage)
    }
  }, [dispatch, groupId])

  const remove = async recording => {
    if (!window.confirm(t('Delete this recording? It cannot be brought back.'))) return
    setError(null)
    const response = await dispatch(deleteLiveRoomRecording(recording.id))
    if (response?.error) return setError(response?.payload?.message || t('Something went wrong. Please try again.'))
    load()
  }

  useEffect(() => { load() }, [load])

  // A recording that is still being made ready is checked again until it is
  const waiting = (recordings || []).some(recording => recording.status !== 'ready')
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(load, 15000)
    return () => clearInterval(timer)
  }, [waiting, load])

  const open = async recording => {
    setError(null)
    const response = await dispatch(fetchLiveRoomRecordingUrl(recording.id))
    const url = response?.payload?.data?.liveRoomRecordingUrl?.url
    if (response?.error || !url) return setError(response?.payload?.message || t('Something went wrong. Please try again.'))
    window.open(url, '_blank', 'noopener')
  }

  if (!recordings || recordings.length === 0) return null

  return (
    <div data-testid='live-room-recordings'>
      <h2 className='m-0 mb-2 text-sm font-bold text-foreground'>{t('Recordings')}</h2>
      <div className='flex flex-col gap-2'>
        {recordings.map(recording => (
          <div key={recording.id} className='flex items-center gap-3 rounded-lg border-2 border-foreground/15 bg-card p-3' data-testid='live-room-recording'>
            <span className='grid place-items-center w-9 h-9 rounded-lg bg-foreground/10 text-foreground/70 shrink-0'><Video className='w-4 h-4' /></span>
            <span className='min-w-0 flex-1'>
              <span className='block text-sm font-bold text-foreground truncate'>{recording.roomName}</span>
              <span className='block text-xs text-foreground/60 truncate'>
                {new Date(recording.startedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                {recording.status === 'ready' && recording.durationSeconds ? ` · ${formatDuration(recording.durationSeconds)}` : ''}
                {recording.status === 'ready' && recording.fileSize ? ` · ${formatSize(recording.fileSize)}` : ''}
              </span>
            </span>
            {recording.status === 'ready'
              ? <button type='button' onClick={() => open(recording)} className='h-9 px-4 rounded-md border-2 border-foreground/20 text-sm font-bold text-foreground hover:border-foreground/50' data-testid='live-room-recording-open'>{t('Watch')}</button>
              : <span className='text-xs font-semibold text-foreground/60' data-testid='live-room-recording-pending'>{recording.status === 'recording' ? t('Recording now') : t('Getting it ready…')}</span>}
            {canManage && recording.status === 'ready' && (
              <button type='button' onClick={() => remove(recording)} title={t('Delete recording')} aria-label={t('Delete recording')} className='grid place-items-center w-8 h-8 rounded-md text-foreground/50 hover:text-accent hover:bg-foreground/10' data-testid='live-room-recording-delete'>
                <Trash2 className='w-4 h-4' />
              </button>
            )}
          </div>
        ))}
      </div>
      {error && <p className='m-0 mt-2 text-sm text-accent' role='alert'>{error}</p>}
    </div>
  )
}

function RoomsList ({ group }) {
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const [state, setState] = useState(null)
  const [error, setError] = useState(null)
  const groupId = group.id
  const currentUserId = useSelector(state => getMe(state)?.id)

  const load = useCallback(async () => {
    const response = await dispatch(fetchGroupLiveRooms(groupId))
    const result = response?.payload?.data?.groupLiveRooms
    if (response?.error || !result) setError(response?.payload?.message || t('Something went wrong. Please try again.'))
    else setState(result)
  }, [dispatch, groupId, t])

  // Kept fresh while the list is open, so who is live now stays true
  useEffect(() => {
    load()
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') load() }, 20000)
    return () => clearInterval(timer)
  }, [load])

  const close = async room => {
    if (!window.confirm(t('Close this room? Nobody will be able to join it.'))) return
    const response = await dispatch(closeLiveRoom(room.id))
    if (response?.error) return setError(response?.payload?.message || t('Something went wrong. Please try again.'))
    load()
  }

  if (!state) return error ? <p className='p-4 text-accent' role='alert'>{error}</p> : <Loading />

  return (
    <div className='max-w-2xl mx-auto p-4 flex flex-col gap-4' data-testid='live-rooms'>
      <p className='m-0 text-sm text-foreground/70'>{t('Rooms your group’s members can drop into.')}</p>

      {!state.hasPro && (
        <div className='flex items-start gap-2 rounded-lg border-2 border-foreground/20 bg-card p-3 text-sm text-foreground/80' data-testid='live-rooms-locked'>
          <Lock className='w-4 h-4 mt-0.5 shrink-0' />
          <span>
            {t('Live rooms are part of Hylo Pro.')}{' '}
            {state.canManage && <Link to={groupUrl(group.slug, 'settings/billing')} className='font-bold text-accent underline'>{t('See Hylo Pro')}</Link>}
          </span>
        </div>
      )}
      {state.hasPro && !state.configured && (
        <p className='m-0 rounded-lg border-2 border-foreground/20 bg-card p-3 text-sm text-foreground/80' role='alert'>{t('Live rooms are not set up on this server.')}</p>
      )}

      {state.hasPro && !state.settings.enabled && (
        <p className='m-0 rounded-lg border-2 border-foreground/20 bg-card p-3 text-sm text-foreground/80' data-testid='live-rooms-off'>
          {t('Live rooms are turned off for this group.')}{' '}
          {state.canManage && <Link to={groupUrl(group.slug, 'settings/rooms')} className='font-bold text-accent underline'>{t('Room settings')}</Link>}
        </p>
      )}

      {state.hasPro && state.settings.enabled && state.rooms.length === 0 && (
        <p className='m-0 text-sm text-foreground/60'>{state.canOpen ? t('There are no rooms yet.') : t('There are no rooms yet. A steward can open one.')}</p>
      )}

      {state.rooms.map(room => (
        <div key={room.id} className='flex items-center gap-3 rounded-lg border-2 border-foreground/15 bg-card p-3' data-testid='live-room-row'>
          <span className='grid place-items-center w-10 h-10 rounded-lg bg-selected/20 text-selected shrink-0'>
            {room.mode === 'audio' ? <Volume2 className='w-5 h-5' /> : <Video className='w-5 h-5' />}
          </span>
          <span className='min-w-0 flex-1'>
            <span className='flex items-center gap-2 text-sm font-bold text-foreground'>
              <span className='truncate'>{room.name}</span>
              {room.liveCount > 0 && (
                <span className='inline-flex items-center gap-1.5 text-xs font-bold text-accent whitespace-nowrap' data-testid='live-room-live'>
                  <span className='w-2 h-2 rounded-full bg-accent animate-pulse' />
                  {t('Live · {{count}}', { count: room.liveCount })}
                </span>
              )}
            </span>
            <span className='block text-xs text-foreground/60 truncate'>{room.topic || (room.mode === 'audio' ? t('Audio room') : t('Video room'))}</span>
          </span>
          {state.configured && (
            <Link to={groupUrl(group.slug, `rooms/${room.id}`)} className='h-9 px-4 inline-flex items-center rounded-md bg-selected text-white text-sm font-bold hover:text-white' data-testid='live-room-join'>
              {t('Join')}
            </Link>
          )}
          {(state.canManage || room.createdById === currentUserId) && (
            <button type='button' onClick={() => close(room)} title={t('Close room')} aria-label={t('Close room')} className='grid place-items-center w-8 h-8 rounded-md text-foreground/50 hover:text-foreground hover:bg-foreground/10'>
              <X className='w-4 h-4' />
            </button>
          )}
        </div>
      ))}

      {state.configured && state.canOpen && <OpenRoomForm groupId={groupId} onOpened={load} />}
      {state.hasPro && <Recordings group={group} />}
      {state.hasPro && <TranscriptsList group={group} />}
      {error && <p className='m-0 text-sm text-accent' role='alert'>{error}</p>}
    </div>
  )
}

function OneRoom ({ group }) {
  const { roomId } = useParams()
  return <RoomScreen key={roomId} group={group} roomId={roomId} />
}

export default function LiveRooms () {
  const { t } = useTranslation()
  const { groupSlug } = useParams()
  const group = useSelector(state => getGroupForSlug(state, groupSlug))
  const { setHeaderDetails } = useViewHeader()

  useEffect(() => {
    setHeaderDetails({ title: t('Live rooms'), icon: 'Video', search: false })
  }, [setHeaderDetails, t])

  if (!hasFeature(LIVE_ROOMS)) return null
  if (!group?.id) return <Loading />

  return (
    <Routes>
      <Route path='transcripts/:transcriptId' element={<TranscriptView group={group} />} />
      <Route path=':roomId' element={<OneRoom group={group} />} />
      <Route path='*' element={<RoomsList group={group} />} />
    </Routes>
  )
}
