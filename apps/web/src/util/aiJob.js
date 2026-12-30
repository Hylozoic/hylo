import { getSocket } from 'client/websockets.js'
import fetchAiJob from 'store/actions/fetchAiJob'
import { runGraphql } from 'util/graphql'

/**
 * The Hylo Pro AI features run in the background: their mutations return a
 * job ({ id, status, ... }) at once (see lib/aiJobs.js on the server). When
 * the job is done or has failed, the server pushes it to the person's socket
 * as an aiJobUpdated event, with the same fields as the aiJob query.
 *
 * The push is what normally ends the wait. Asking for the job (the aiJob
 * query) is only a fallback: once right away, in case the job finished before
 * we started listening, again whenever the socket reconnects, since a push
 * sent while it was down is lost, and every AI_JOB_FALLBACK_POLL_MS in case a
 * push goes missing some other way.
 */

// The socket event the server sends (Websockets.js on the server)
export const AI_JOB_EVENT = 'aiJobUpdated'
// How often to ask anyway, when to say it is taking longer than usual, and when to stop waiting
export const AI_JOB_FALLBACK_POLL_MS = 10 * 1000
export const AI_JOB_SLOW_MS = 45 * 1000
export const AI_JOB_GIVE_UP_MS = 5 * 60 * 1000

const isFinished = job => job?.status === 'done' || job?.status === 'failed'

/** An error that only means the person moved on; callers show nothing for it. */
export function isAiJobCancelled (error) {
  return !!error?.aiJobCancelled
}

function jobError (message, code) {
  const error = new Error(message)
  error.code = code
  return error
}

/**
 * The error to show for a failure the server reported, with its code. The
 * server's own messages for jobs (lib/aiJobs.js there) are English, so the ones
 * with a code of their own are said here in the person's language; any other
 * message is shown as it came.
 */
export function aiJobServerError (message, code, t) {
  switch (code) {
    case 'AI_JOB_NOT_STARTED': return jobError(t('This could not be started. Please try again.'), code)
    case 'AI_JOB_STOPPED': return jobError(t('This took too long and was stopped. Please try again.'), code)
    case 'AI_JOB_UNEXPECTED': return jobError(t('Something went wrong. Please try again.'), code)
    default: return jobError(message || t('Something went wrong. Please try again.'), code)
  }
}

const cancelledError = () => Object.assign(new Error('cancelled'), { aiJobCancelled: true })

/**
 * Waits for a job a mutation returned and resolves with its result, as soon
 * as the server pushes it (see above). Rejects with the server's message when
 * the job failed, and with a translated message when it expired or took
 * longer than giveUpMs. Calls onSlow once after slowMs, for a "taking longer"
 * notice. isCancelled() returning true, or `signal` aborting, stops it
 * (rejecting with a cancelled error).
 */
export async function waitForAiJob (dispatch, job, {
  t,
  onSlow,
  isCancelled = () => false,
  signal,
  socket = getSocket(),
  pollMs = AI_JOB_FALLBACK_POLL_MS,
  slowMs = AI_JOB_SLOW_MS,
  giveUpMs = AI_JOB_GIVE_UP_MS
} = {}) {
  if (!job?.id) throw new Error(t('Something went wrong. Please try again.'))
  const cancelled = () => isCancelled() || !!signal?.aborted
  const started = Date.now()
  let current = job
  let pushed = null // the finished job, once the server has pushed it
  let askNow = !isFinished(job) // the first check, right away
  let wake = null // ends the current wait early

  // Listening starts before the first check, so a job that finishes at any
  // point after that check is pushed to us; one that finished before it is
  // what the check finds
  const onUpdate = data => {
    if (String(data?.id) !== String(job.id) || !isFinished(data)) return
    pushed = data
    if (wake) wake()
  }
  const onReconnect = () => {
    askNow = true
    if (wake) wake()
  }
  const onAbort = () => { if (wake) wake() }
  socket.on(AI_JOB_EVENT, onUpdate)
  socket.on('connect', onReconnect)
  socket.on('reconnect', onReconnect)
  if (signal) signal.addEventListener('abort', onAbort)

  try {
    let warned = false
    while (true) {
      if (cancelled()) throw cancelledError()
      // A push wins over an answer to a question asked before it
      if (pushed) current = pushed
      if (current?.status === 'done') return current.result
      if (current?.status === 'failed') throw aiJobServerError(current.error, current.errorCode, t)
      if (!current) throw jobError(t('This request expired before it finished. Please try again.'), 'AI_JOB_EXPIRED')

      const elapsed = Date.now() - started
      // Said before giving up, so a slow check that passes both still says it once
      if (!warned && elapsed >= slowMs) {
        warned = true
        if (onSlow) onSlow()
      }
      if (elapsed >= giveUpMs) throw jobError(t('This is taking too long. Please try again later.'), 'AI_JOB_TIMEOUT')

      if (askNow) {
        askNow = false
        try {
          current = await runGraphql(dispatch, fetchAiJob(job.id), 'aiJob')
        } catch (err) {
          // A dropped connection is not the job failing: ask again later
        }
        continue
      }

      // Wait for a push, a reconnect, the next fallback check, or the next deadline
      const nextDeadline = warned ? giveUpMs : Math.min(slowMs, giveUpMs)
      const waitMs = Math.max(0, Math.min(pollMs, nextDeadline - elapsed))
      const timedOut = await new Promise(resolve => {
        const timer = setTimeout(() => resolve(true), waitMs)
        wake = () => {
          clearTimeout(timer)
          resolve(false)
        }
      })
      wake = null
      // Time for the fallback check (a wait that only reached a deadline asks too, which is harmless)
      if (timedOut) askNow = true
    }
  } finally {
    socket.off(AI_JOB_EVENT, onUpdate)
    socket.off('connect', onReconnect)
    socket.off('reconnect', onReconnect)
    if (signal) signal.removeEventListener('abort', onAbort)
  }
}
