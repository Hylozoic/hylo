import { useCallback, useEffect, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { runGraphql } from 'util/graphql'
import { aiJobServerError, waitForAiJob } from 'util/aiJob'

/**
 * Runs a Hylo Pro AI request from a component: `run(action, field)` sends the
 * mutation, which returns a job (data[field]), then waits for the job and
 * resolves with its result (see util/aiJob.js). `pending` is true meanwhile and
 * `slow` once it is taking longer than usual (show AiJobSlowNotice). Waiting
 * stops when the component unmounts: run then rejects with an error that
 * isAiJobCancelled recognises, which callers ignore.
 */
export default function useAiJob (options = {}) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const [pending, setPending] = useState(false)
  const [slow, setSlow] = useState(false)
  const unmounted = useRef(false)
  // Aborted on unmount, so a wait stops at once instead of at its next check
  const abortRef = useRef(null)
  const optionsRef = useRef(options)
  optionsRef.current = options

  useEffect(() => {
    unmounted.current = false
    abortRef.current = new AbortController()
    return () => {
      unmounted.current = true
      abortRef.current.abort()
    }
  }, [])

  const run = useCallback(async (action, field) => {
    setPending(true)
    setSlow(false)
    try {
      const job = await runGraphql(dispatch, action, field)
        .catch(err => { throw err?.extensions?.code === 'AI_JOB_NOT_STARTED' ? aiJobServerError(err.message, 'AI_JOB_NOT_STARTED', t) : err })
      return await waitForAiJob(dispatch, job, {
        ...optionsRef.current,
        t,
        onSlow: () => { if (!unmounted.current) setSlow(true) },
        isCancelled: () => unmounted.current,
        signal: abortRef.current?.signal
      })
    } finally {
      if (!unmounted.current) {
        setPending(false)
        setSlow(false)
      }
    }
  }, [dispatch, t])

  return { run, pending, slow }
}
