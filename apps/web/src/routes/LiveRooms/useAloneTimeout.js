import { useCallback, useEffect, useState } from 'react'

export const ALONE_PROMPT_MINUTES = 10
export const ALONE_GRACE_SECONDS = 60

/**
 * Someone left alone in a room is asked, after a while, whether they are
 * still there, and leaves if they do not answer. A forgotten open tab would
 * otherwise sit in the room for hours, and room time is paid for by the
 * minute for everyone in it.
 *
 * Returns { asking, secondsLeft, stay }. `asking` turns true after
 * `promptMinutes` alone; `onTimeout` is called `graceSeconds` later unless
 * `stay` was called, or someone else came in, in between. Either of those
 * starts the count again.
 */
export default function useAloneTimeout (alone, onTimeout, { promptMinutes = ALONE_PROMPT_MINUTES, graceSeconds = ALONE_GRACE_SECONDS } = {}) {
  const [asking, setAsking] = useState(false)
  const [secondsLeft, setSecondsLeft] = useState(graceSeconds)
  const [stays, setStays] = useState(0)

  useEffect(() => {
    setAsking(false)
    if (!alone) return
    const timer = setTimeout(() => {
      setSecondsLeft(graceSeconds)
      setAsking(true)
    }, promptMinutes * 60 * 1000)
    return () => clearTimeout(timer)
  }, [alone, stays, promptMinutes, graceSeconds])

  useEffect(() => {
    if (!asking) return
    const timer = setInterval(() => setSecondsLeft(seconds => seconds - 1), 1000)
    return () => clearInterval(timer)
  }, [asking])

  useEffect(() => {
    if (asking && secondsLeft <= 0) {
      setAsking(false)
      onTimeout()
    }
  }, [asking, secondsLeft, onTimeout])

  const stay = useCallback(() => setStays(count => count + 1), [])

  return { asking, secondsLeft: Math.max(0, secondsLeft), stay }
}
