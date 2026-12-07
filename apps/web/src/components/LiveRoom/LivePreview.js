/* global MediaStream, IntersectionObserver */
import { Play } from 'lucide-react'
import React, { useEffect, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { endLiveRoomPreview, previewLiveRoom } from 'store/actions/liveRooms'

const MAX_SHOWN = 4

// One card looks into a room at a time, and each room is looked into once in a visit: every
// look is a connection to the room that the group's minutes pay for.
let lookingAt = null
const looked = new Set()

/** For tests: forgets which rooms this page has looked into. */
export function forgetPreviews () {
  lookingAt = null
  looked.clear()
}

// A camera, muted, filling its cell
function MutedVideo ({ track }) {
  const ref = useRef(null)
  useEffect(() => {
    const element = ref.current
    if (!element || !track) return
    element.srcObject = new MediaStream([track])
    element.play?.().catch(() => {})
    return () => { element.srcObject = null }
  }, [track])
  return <video ref={ref} muted playsInline autoPlay className='w-full h-full object-cover bg-neutral-900' />
}

// The frame a video is showing now, as a picture, or null
function frameOf (video) {
  if (!video || !video.videoWidth) return null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = Math.round(640 * video.videoHeight / video.videoWidth)
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.7)
  } catch (err) {
    return null
  }
}

/**
 * A muted look into a live video room, for the room's card.
 *
 * It is a real connection to the room, as a viewer nobody in the room sees, so
 * it is kept short and only made when it will be watched: the card has to be
 * on screen in a tab that is in front, one card looks at a time, and after
 * about two minutes (the server says how long) it stops on its last frame
 * with a play button that opens the post. Scrolling the card away or leaving
 * the tab stops it the same way. If the look cannot be had, for any reason,
 * this draws nothing and the card keeps its plain panel.
 */
export default function LivePreview ({ roomId, onOpen }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const box = useRef(null)
  const [watching, setWatching] = useState(false)
  const [tracks, setTracks] = useState([])
  const [frame, setFrame] = useState(null)
  const [, setTick] = useState(0)

  // On screen, in a tab that is in front
  useEffect(() => {
    const element = box.current
    if (!element || typeof IntersectionObserver === 'undefined') return
    let onScreen = false
    const update = () => setWatching(onScreen && document.visibilityState !== 'hidden')
    const observer = new IntersectionObserver(entries => {
      onScreen = entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= 0.6)
      update()
    }, { threshold: [0, 0.6, 1] })
    observer.observe(element)
    document.addEventListener('visibilitychange', update)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  useEffect(() => {
    if (!watching || !roomId || looked.has(roomId) || lookingAt) return
    lookingAt = roomId
    looked.add(roomId)
    let stopped = false
    let client = null
    let timer = null
    let granted = false
    const read = () => {
      if (stopped || !client) return
      setTracks(client.participants.joined.toArray()
        .filter(person => person.videoEnabled && person.videoTrack)
        .slice(0, MAX_SHOWN)
        .map(person => ({ id: person.id, track: person.videoTrack })))
    }
    const stop = () => {
      if (stopped) return
      stopped = true
      clearTimeout(timer)
      // What was on screen last stays as a picture
      setFrame(frameOf(box.current?.querySelector('video')))
      setTracks([])
      if (client) {
        client.participants.joined.removeListener('*', read)
        client.leave().catch(() => {})
      }
      if (lookingAt === roomId) lookingAt = null
      // The server stops leaving this look out of the room's count
      if (granted) dispatch(endLiveRoomPreview(roomId))
      setTick(count => count + 1)
    }

    ;(async () => {
      const response = await dispatch(previewLiveRoom(roomId))
      const look = response?.payload?.data?.previewLiveRoom
      if (stopped) return
      if (response?.error || !look) return stop()
      granted = true
      const { default: RealtimeKitClient } = await import('@cloudflare/realtimekit')
      if (stopped) return
      const joining = await RealtimeKitClient.init({ authToken: look.authToken, defaults: { audio: false, video: false } })
      if (stopped) return joining.leave().catch(() => {})
      client = joining
      await client.join()
      if (stopped) return client.leave().catch(() => {})
      client.participants.joined.on('*', read)
      read()
      timer = setTimeout(stop, (look.seconds || 120) * 1000)
    })().catch(stop)

    return stop
  }, [dispatch, roomId, watching])

  const ended = looked.has(roomId) && lookingAt !== roomId && tracks.length === 0
  return (
    <div ref={box} className='absolute inset-0' data-testid='live-room-preview' data-state={tracks.length > 0 ? 'playing' : frame ? 'stopped' : 'idle'}>
      {tracks.length > 0 && (
        <div className={tracks.length === 1 ? 'w-full h-full' : 'grid grid-cols-2 w-full h-full'}>
          {tracks.map(({ id, track }) => <MutedVideo key={id} track={track} />)}
        </div>
      )}
      {tracks.length === 0 && frame && <img src={frame} alt='' className='w-full h-full object-cover' />}
      {ended && frame && (
        <button
          type='button'
          onClick={event => { event.stopPropagation(); onOpen?.() }}
          aria-label={t('Open room')}
          className='absolute inset-0 grid place-items-center bg-neutral-900/30'
          data-testid='live-room-preview-play'
        >
          <span className='grid place-items-center w-14 h-14 rounded-full bg-white/90 text-neutral-900 shadow-lg'><Play className='w-6 h-6 ml-0.5' /></span>
        </button>
      )}
    </div>
  )
}
