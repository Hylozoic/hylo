import { useEffect } from 'react'
import { useDispatch } from 'react-redux'
import { saveLiveRoomStill } from 'store/actions/liveRooms'

const FIRST_AFTER_MS = 15000
const EVERY_MS = 60000
const WIDTH = 960
const HEIGHT = 540

/**
 * Draws the cameras that are on into one picture, side by side, and gives it back
 * as a JPEG data URL. null when no camera is showing anything, so a room of
 * people with their cameras off leaves no picture.
 */
export function drawRoomStill (videos, doc = document) {
  const showing = videos.filter(video => video.videoWidth > 0 && video.videoHeight > 0)
  if (showing.length === 0) return null
  const canvas = doc.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const context = canvas.getContext('2d')
  if (!context) return null
  context.fillStyle = '#171717'
  context.fillRect(0, 0, WIDTH, HEIGHT)
  const columns = Math.ceil(Math.sqrt(showing.length))
  const rows = Math.ceil(showing.length / columns)
  const cellWidth = WIDTH / columns
  const cellHeight = HEIGHT / rows
  showing.forEach((video, index) => {
    // Each camera fills its cell, cropped from the middle
    const scale = Math.max(cellWidth / video.videoWidth, cellHeight / video.videoHeight)
    const sourceWidth = cellWidth / scale
    const sourceHeight = cellHeight / scale
    context.drawImage(
      video,
      (video.videoWidth - sourceWidth) / 2, (video.videoHeight - sourceHeight) / 2, sourceWidth, sourceHeight,
      (index % columns) * cellWidth, Math.floor(index / columns) * cellHeight, cellWidth, cellHeight
    )
  })
  return canvas.toDataURL('image/jpeg', 0.72)
}

/**
 * While `enabled` (a host, in a video room), sends a picture of the room to the
 * server now and then, for the room's post to show once the room is over. The
 * server keeps one picture for a room, as a private file, and everyone in the
 * room has been told it is kept. Nothing is sent from a tab nobody is looking at.
 */
export default function useRoomStill (roomId, enabled) {
  const dispatch = useDispatch()

  useEffect(() => {
    if (!enabled || !roomId) return
    const take = () => {
      if (document.visibilityState === 'hidden') return
      let image = null
      try {
        image = drawRoomStill([...document.querySelectorAll('[data-testid=live-room] [data-testid=room-tile] video')])
      } catch (err) {}
      if (image) dispatch(saveLiveRoomStill(roomId, image))
    }
    const first = setTimeout(take, FIRST_AFTER_MS)
    const timer = setInterval(take, EVERY_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [dispatch, roomId, enabled])
}
