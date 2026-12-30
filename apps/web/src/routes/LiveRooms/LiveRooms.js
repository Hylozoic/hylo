import React, { useCallback, useEffect, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Link, Route, Routes, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Lock, Trash2, Video } from 'lucide-react'
import { groupUrl } from '@hylo/navigation'
import Loading from 'components/Loading'
import { useViewHeader } from 'contexts/ViewHeaderContext'
import useProFeature from 'hooks/useProFeature'
import { deleteLiveRoomRecording, fetchGroupLiveRoomRecordings, fetchGroupLiveRooms, fetchLiveRoomRecordingUrl } from 'store/actions/liveRooms'
import getGroupForSlug from 'store/selectors/getGroupForSlug'
import { groupHasPro } from 'util/liveRooms'
import TranscriptView, { TranscriptsList } from './Transcripts'

/**
 * Live rooms (Hylo Pro): a group's recordings and saved transcripts. The rooms
 * themselves are posts, listed in the group's Live rooms view. Recordings are
 * shown with the recording Pro feature, transcripts with transcriptions.
 */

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

function RoomRecords ({ group }) {
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const [state, setState] = useState(null)
  const [error, setError] = useState(null)
  const groupId = group.id
  const groupHasRooms = useProFeature(group, 'liveAudioVideo')
  const groupHasRecording = useProFeature(group, 'recording')
  const groupHasTranscripts = useProFeature(group, 'transcriptions')

  useEffect(() => {
    let cancelled = false
    dispatch(fetchGroupLiveRooms(groupId)).then(response => {
      if (cancelled) return
      const result = response?.payload?.data?.groupLiveRooms
      if (response?.error || !result) setError(response?.payload?.message || t('Something went wrong. Please try again.'))
      else setState(result)
    })
    return () => { cancelled = true }
  }, [dispatch, groupId, t])

  if (!state) return error ? <p className='p-4 text-accent' role='alert'>{error}</p> : <Loading />
  const features = state.features || {}
  const hasRooms = groupHasRooms || !!features.liveAudioVideo

  return (
    <div className='max-w-2xl mx-auto p-4 flex flex-col gap-4' data-testid='live-rooms'>
      <p className='m-0 text-sm text-foreground/70'>
        {t('Recordings and transcripts of this group’s live rooms.')}{' '}
        <Link to={groupUrl(group.slug, 'live-rooms')} className='font-bold text-accent underline'>{t('See the rooms')}</Link>
      </p>

      {!hasRooms && (
        <div className='flex items-start gap-2 rounded-lg border-2 border-foreground/20 bg-card p-3 text-sm text-foreground/80' data-testid='live-rooms-locked'>
          <Lock className='w-4 h-4 mt-0.5 shrink-0' />
          <span>
            {/* A group with Pro on a plan without rooms is told rooms need a higher plan, not Pro itself */}
            {groupHasPro(group) ? t('Live rooms come with a higher Hylo Pro plan.') : t('Live rooms are part of Hylo Pro.')}{' '}
            {state.canManage && <Link to={groupUrl(group.slug, 'settings/billing')} className='font-bold text-accent underline'>{t('See Hylo Pro')}</Link>}
          </span>
        </div>
      )}
      {hasRooms && (groupHasRecording || !!features.recording) && <Recordings group={group} />}
      {hasRooms && (groupHasTranscripts || !!features.transcriptions) && <TranscriptsList group={group} />}
    </div>
  )
}

export default function LiveRooms () {
  const { t } = useTranslation()
  const { groupSlug } = useParams()
  const group = useSelector(state => getGroupForSlug(state, groupSlug))
  const { setHeaderDetails } = useViewHeader()

  useEffect(() => {
    setHeaderDetails({ title: t('Room recordings'), icon: 'Video', search: false })
  }, [setHeaderDetails, t])

  if (!group?.id) return <Loading />

  return (
    <Routes>
      <Route path='transcripts/:transcriptId' element={<TranscriptView group={group} />} />
      <Route path='*' element={<RoomRecords group={group} />} />
    </Routes>
  )
}
