import React, { useCallback, useEffect, useState } from 'react'
import { useDispatch } from 'react-redux'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, FileText, Search, Trash2 } from 'lucide-react'
import { groupUrl } from '@hylo/navigation'
import Loading from 'components/Loading'
import { deleteLiveRoomTranscript, fetchGroupLiveRoomTranscripts, fetchLiveRoomTranscript } from 'store/actions/liveRooms'

/**
 * Saved transcripts of a group's rooms: what the captions heard, for the
 * group's members to read and search afterwards. Kept only when the group's
 * stewards chose to keep them.
 */

const when = iso => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
const clock = iso => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

// The list on the rooms page, with a search across everything that was said
export function TranscriptsList ({ group }) {
  const dispatch = useDispatch()
  const { t } = useTranslation()
  const [state, setState] = useState(null)
  const [search, setSearch] = useState('')
  const [searched, setSearched] = useState('')
  const groupId = group.id

  const load = useCallback(async words => {
    const response = await dispatch(fetchGroupLiveRoomTranscripts(groupId, words))
    const result = response?.payload?.data?.groupLiveRoomTranscripts
    if (!response?.error && result) {
      setState(result)
      setSearched(words || '')
    }
  }, [dispatch, groupId])

  useEffect(() => { load('') }, [load])

  // Nothing to show for a group that keeps none and has none
  if (!state || (!state.kept && state.transcripts.length === 0 && !searched)) return null

  return (
    <div data-testid='live-room-transcripts'>
      <h2 className='m-0 mb-2 text-sm font-bold text-foreground'>{t('Transcripts')}</h2>
      <form
        onSubmit={event => { event.preventDefault(); load(search.trim()) }}
        className='flex gap-2 mb-2'
      >
        <span className='relative flex-1 min-w-0'>
          <Search className='absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-foreground/50' />
          <input
            value={search}
            onChange={event => setSearch(event.target.value)}
            maxLength={100}
            placeholder={t('Search what was said')}
            aria-label={t('Search what was said')}
            data-testid='live-room-transcripts-search'
            className='block w-full h-9 rounded-lg border-2 border-foreground/20 bg-card text-sm text-foreground pl-9 pr-3 outline-none focus:border-focus'
          />
        </span>
        <button type='submit' className='h-9 px-3 rounded-md border-2 border-foreground/20 text-sm font-bold text-foreground hover:border-foreground/50'>{t('Search')}</button>
      </form>

      {state.transcripts.length === 0 && (
        <p className='m-0 text-sm text-foreground/60'>
          {searched ? t('Nothing found for “{{words}}”.', { words: searched }) : t('No transcripts yet. One is kept each time a room with captions ends.')}
        </p>
      )}

      <div className='flex flex-col gap-2'>
        {state.transcripts.map(transcript => (
          <Link
            key={transcript.id}
            to={groupUrl(group.slug, `rooms/transcripts/${transcript.id}`)}
            className='flex items-start gap-3 rounded-lg border-2 border-foreground/15 bg-card p-3 text-foreground hover:text-foreground hover:border-foreground/40'
            data-testid='live-room-transcript'
          >
            <span className='grid place-items-center w-9 h-9 rounded-lg bg-foreground/10 text-foreground/70 shrink-0'><FileText className='w-4 h-4' /></span>
            <span className='min-w-0 flex-1'>
              <span className='block text-sm font-bold truncate'>{transcript.roomName}</span>
              <span className='block text-xs text-foreground/60'>{when(transcript.startedAt)}</span>
              {transcript.snippet && (
                <span className='block mt-1 text-xs text-foreground/80' data-testid='live-room-transcript-snippet'>
                  <b>{transcript.snippet.name}:</b> {transcript.snippet.text}
                </span>
              )}
            </span>
          </Link>
        ))}
      </div>
    </div>
  )
}

// One transcript, with a filter over its own lines
export default function TranscriptView ({ group }) {
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { transcriptId } = useParams()
  const [transcript, setTranscript] = useState(null)
  const [error, setError] = useState(null)
  const [filter, setFilter] = useState('')
  const roomsUrl = groupUrl(group.slug, 'rooms')

  useEffect(() => {
    let cancelled = false
    dispatch(fetchLiveRoomTranscript(transcriptId)).then(response => {
      if (cancelled) return
      const result = response?.payload?.data?.liveRoomTranscript
      if (response?.error || !result) setError(response?.payload?.message || t('Something went wrong. Please try again.'))
      else setTranscript(result)
    })
    return () => { cancelled = true }
  }, [dispatch, transcriptId, t])

  const remove = async () => {
    if (!window.confirm(t('Delete this transcript? It cannot be brought back.'))) return
    const response = await dispatch(deleteLiveRoomTranscript(transcriptId))
    if (response?.error) return setError(response?.payload?.message || t('Something went wrong. Please try again.'))
    navigate(roomsUrl)
  }

  if (!transcript) {
    return error
      ? <div className='p-4'><p className='m-0 text-accent' role='alert'>{error}</p><Link to={roomsUrl} className='text-sm font-bold text-selected'>{t('Back to rooms')}</Link></div>
      : <Loading />
  }

  const words = filter.trim().toLowerCase()
  const lines = words ? transcript.lines.filter(line => line.text.toLowerCase().includes(words) || line.name.toLowerCase().includes(words)) : transcript.lines

  return (
    <div className='max-w-2xl mx-auto p-4 flex flex-col gap-3' data-testid='live-room-transcript-view'>
      <Link to={roomsUrl} className='inline-flex items-center gap-1 self-start text-sm font-bold text-selected'>
        <ArrowLeft className='w-4 h-4' />{t('Back to rooms')}
      </Link>
      <div className='flex items-start gap-3'>
        <div className='min-w-0 flex-1'>
          <h1 className='m-0 text-lg font-bold text-foreground'>{transcript.roomName}</h1>
          <p className='m-0 text-xs text-foreground/60'>{when(transcript.startedAt)}</p>
        </div>
        {transcript.canManage && (
          <button type='button' onClick={remove} title={t('Delete transcript')} aria-label={t('Delete transcript')} className='grid place-items-center w-8 h-8 rounded-md text-foreground/50 hover:text-accent hover:bg-foreground/10' data-testid='live-room-transcript-delete'>
            <Trash2 className='w-4 h-4' />
          </button>
        )}
      </div>
      <p className='m-0 text-xs text-foreground/60'>{t('Written by automatic captions, so some words will be wrong.')}</p>
      <input
        value={filter}
        onChange={event => setFilter(event.target.value)}
        placeholder={t('Find in this transcript')}
        aria-label={t('Find in this transcript')}
        className='block w-full h-9 rounded-lg border-2 border-foreground/20 bg-card text-sm text-foreground px-3 outline-none focus:border-focus'
      />
      <div className='flex flex-col gap-3'>
        {lines.map((line, index) => (
          <div key={`${line.at}-${index}`} data-testid='live-room-transcript-line'>
            <p className='m-0 text-xs text-foreground/60'><b className='text-foreground/85'>{line.name}</b> · {clock(line.at)}</p>
            <p className='m-0 text-sm text-foreground/90 whitespace-pre-wrap break-words'>{line.text}</p>
          </div>
        ))}
        {lines.length === 0 && <p className='m-0 text-sm text-foreground/60'>{t('Nothing found for “{{words}}”.', { words: filter.trim() })}</p>}
      </div>
      {error && <p className='m-0 text-sm text-accent' role='alert'>{error}</p>}
    </div>
  )
}
