import { Video, Volume2 } from 'lucide-react'
import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDispatch } from 'react-redux'
import { useTranslation } from 'react-i18next'
import Loading from 'components/Loading'
import fetchPost from 'store/actions/fetchPost'
import { cn } from 'util/index'
import LivePreview from './LivePreview'
import { getLocaleFromLocalStorage } from 'util/locale'

// The room player brings the media SDK's glue with it, so it is loaded when someone comes in
const RoomScreen = React.lazy(() => import('routes/LiveRooms/RoomScreen'))
const Comments = React.lazy(() => import('routes/PostDetail/Comments/Comments'))

/**
 * What a live room post shows where another post would show its picture.
 *
 * On a card (`variant='card'`) it says where the room is in its life and opens
 * the post; a live video room is shown there, muted, for a short while. In the opened post (`variant='detail'`) it is the way in: the room
 * plays here, and its expand button makes it fill the whole view, header
 * included, with the post's comments beside it as the room's chat.
 *
 * `post.liveRoom` is { id, mode, speakers, status, liveCount, stillUrl } from the server.
 * stillUrl is a picture of the room taken while it was live, shown when nobody is in it.
 */
export default function LiveRoomMedia ({ post, variant = 'card', groupSlug, onOpen, className }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const [inRoom, setInRoom] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const room = post?.liveRoom
  const slotRef = useRef(null)
  const host = useMemo(() => document.createElement('div'), [])

  const left = useCallback(() => {
    setInRoom(false)
    setExpanded(false)
    // Who is in the room, and whether it has ended, has changed
    if (post?.id) dispatch(fetchPost(post.id))
  }, [dispatch, post?.id])

  // The room is drawn into one element of its own, which sits in the post or, expanded, over the
  // whole centre column, its header too. Moving that element, where drawing the room again in a new
  // place would start it over, keeps everything in the room as it was: who has a hand up, the
  // captions so far, the microphone.
  useLayoutEffect(() => {
    if (!inRoom) {
      host.remove()
      return
    }
    const column = expanded ? document.getElementById('center-column-container') : null
    const target = column || slotRef.current
    if (!target) return
    host.className = column ? 'absolute inset-0 z-[120] bg-background' : 'h-full'
    host.dataset.testid = column ? 'live-room-expanded' : 'live-room-in-post'
    target.appendChild(host)
    // A video or audio element stops when it is moved
    host.querySelectorAll('video, audio').forEach(element => { element.play?.().catch(() => {}) })
  }, [inRoom, expanded, host])
  useEffect(() => () => host.remove(), [host])

  if (!room) return null

  const { status, liveCount = 0 } = room
  const isAudio = room.mode === 'audio'
  const ModeIcon = isAudio ? Volume2 : Video
  const startsAt = post.startTime ? new Date(post.startTime) : null
  const statusLine = {
    live: t('{{count}} here now', { count: liveCount }),
    upcoming: startsAt
      ? t('Starts {{time}}', { time: startsAt.toLocaleString(getLocaleFromLocalStorage(), { dateStyle: 'medium', timeStyle: 'short' }) })
      : t('Nobody is here yet'),
    open: t('Nobody is here yet'),
    ended: t('This room has ended')
  }[status] || ''

  if (inRoom && variant === 'detail') {
    return (
      <div ref={slotRef} className={cn('h-[min(72vh,600px)] overflow-hidden rounded-t-lg border-b border-foreground/10', className)} data-testid='live-room-inline'>
        {createPortal(
          <Suspense fallback={<div className='h-full grid place-items-center'><Loading /></div>}>
            <RoomScreen
              roomId={room.id}
              onLeft={left}
              compact={!expanded}
              expanded={expanded}
              onToggleExpand={() => setExpanded(now => !now)}
              chat={expanded ? <Suspense fallback={<Loading />}><Comments post={post} slug={groupSlug} /></Suspense> : null}
            />
          </Suspense>,
          host
        )}
      </div>
    )
  }

  const canComeIn = status !== 'ended'
  // On its card, a live video room is looked into: muted, for a short while (see LivePreview)
  const looksIn = variant === 'card' && status === 'live' && !isAudio
  const act = variant === 'detail' ? () => setInRoom(true) : onOpen

  return (
    <div
      className={cn(
        'relative aspect-video w-full overflow-hidden bg-neutral-900 text-white grid place-items-center',
        variant === 'card' ? 'rounded-lg cursor-pointer' : 'rounded-t-lg',
        className
      )}
      onClick={variant === 'card' ? event => { event.stopPropagation(); onOpen?.() } : undefined}
      data-testid='live-room-media'
      data-status={status}
      data-variant={variant}
    >
      {room.stillUrl && status !== 'live' && <img src={room.stillUrl} alt='' className='absolute inset-0 w-full h-full object-cover' data-testid='live-room-still' />}
      <div className={cn('absolute inset-0 pointer-events-none', room.stillUrl && status !== 'live' ? 'bg-neutral-900/50' : 'bg-gradient-to-br from-events/35 to-transparent')} />
      {looksIn && <LivePreview roomId={room.id} onOpen={onOpen} />}
      <div className='absolute top-3 left-3 flex items-center gap-2 pointer-events-none'>
        {status === 'live'
          ? (
            <span className='inline-flex items-center gap-1.5 h-6 px-2 rounded-md bg-events text-white text-xs font-bold' data-testid='live-room-live'>
              <span className='w-2 h-2 rounded-full bg-white animate-pulse' />{t('Live')}
            </span>
            )
          : status === 'ended'
            ? <span className='inline-flex items-center h-6 px-2 rounded-md bg-neutral-900/60 text-xs font-bold'>{t('Ended')}</span>
            : null}
        <span className='inline-flex items-center gap-1.5 h-6 px-2 rounded-md bg-neutral-900/60 text-xs font-semibold'>
          <ModeIcon className='w-3.5 h-3.5' />{isAudio ? t('Audio room') : t('Video room')}
        </span>
      </div>
      <div className={cn('flex items-center px-4 text-center', looksIn ? 'absolute bottom-3 inset-x-0 justify-center gap-3 pointer-events-none [&>button]:pointer-events-auto' : 'relative flex-col gap-3')}>
        {!looksIn && <ModeIcon className='w-10 h-10 opacity-80' />}
        <p className={cn('m-0 text-sm font-semibold', looksIn && 'px-2 py-1 rounded-md bg-neutral-900/60')}>{statusLine}</p>
        {canComeIn && (
          <button
            type='button'
            onClick={event => { event.stopPropagation(); act?.() }}
            className='inline-flex items-center gap-2 h-10 px-5 rounded-full bg-events text-white text-sm font-bold hover:brightness-110'
            data-testid='live-room-join'
          >
            {status === 'live' ? t('Join room') : t('Open room')}
          </button>
        )}
      </div>
    </div>
  )
}
