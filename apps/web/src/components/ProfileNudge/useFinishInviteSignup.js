import { useEffect, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import { AnalyticsEvents } from '@hylo/shared'
import trackAnalyticsEvent from 'store/actions/trackAnalyticsEvent'
import updateUserSettings from 'store/actions/updateUserSettings'
import { isInviteReturnPath } from 'util/returnToPath'
import { PROFILE_NUDGE_PENDING } from './profileNudgeState'

/**
 * Someone who signs up with an invitation goes straight back to it, without the welcome
 * photo and location steps. This completes their signup on the server, once, and marks
 * them to be asked for both later (see ProfileNudge).
 *
 * The caller waits while `finishing`: leaving before the server confirms would race a
 * fetch of the current user that still says signup is in progress. If the update fails,
 * signup stays in progress and the person sees the usual welcome steps.
 *
 * @param {{ signupInProgress: boolean, returnToPath?: string, ready: boolean }} state
 *   ready: the current user has loaded, so the update can apply to it
 * @returns {{ finishing: boolean, finished: boolean }}
 */
export default function useFinishInviteSignup ({ signupInProgress, returnToPath, ready }) {
  const shouldFinish = !!signupInProgress && isInviteReturnPath(returnToPath)
  const dispatch = useDispatch()
  const startedRef = useRef(false)
  const [status, setStatus] = useState(null)

  useEffect(() => {
    if (!shouldFinish || !ready || startedRef.current) return
    startedRef.current = true
    setStatus('finishing')
    ;(async () => {
      try {
        const result = await dispatch(updateUserSettings({ settings: { signupInProgress: false, profileNudge: PROFILE_NUDGE_PENDING } }))
        if (result?.error) throw result.payload
        dispatch(trackAnalyticsEvent(AnalyticsEvents.SIGNUP_COMPLETE))
        setStatus('finished')
      } catch {
        setStatus('failed')
      }
    })()
  }, [dispatch, shouldFinish, ready])

  return {
    // Also on the first render, before the effect has started the update
    finishing: status === 'finishing' || (status === null && shouldFinish),
    finished: status === 'finished'
  }
}
