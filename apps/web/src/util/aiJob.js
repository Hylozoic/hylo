import fetchAiJob from 'store/actions/fetchAiJob'
import { runGraphql } from 'util/graphql'

/**
 * The Hylo Pro AI features run in the background: their mutations return a
 * job ({ id, status, ... }) at once, and the result comes from asking for the
 * job until it is done (see lib/aiJobs.js on the server).
 */

// How often to ask, when to say it is taking longer than usual, and when to stop asking
export const AI_JOB_POLL_MS = 2000
export const AI_JOB_SLOW_MS = 45 * 1000
export const AI_JOB_GIVE_UP_MS = 5 * 60 * 1000

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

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
 * Waits for a job a mutation returned and resolves with its result, asking
 * the server every pollMs. Rejects with the server's message when the job
 * failed, and with a translated message when it expired or took longer than
 * giveUpMs. Calls onSlow once after slowMs, for a "taking longer" notice.
 * isCancelled() returning true stops it (rejecting with a cancelled error).
 */
export async function waitForAiJob (dispatch, job, {
  t,
  onSlow,
  isCancelled = () => false,
  pollMs = AI_JOB_POLL_MS,
  slowMs = AI_JOB_SLOW_MS,
  giveUpMs = AI_JOB_GIVE_UP_MS
} = {}) {
  if (!job?.id) throw new Error(t('Something went wrong. Please try again.'))
  const started = Date.now()
  let current = job
  let warned = false
  while (true) {
    if (isCancelled()) throw Object.assign(new Error('cancelled'), { aiJobCancelled: true })
    if (current?.status === 'done') return current.result
    if (current?.status === 'failed') throw jobError(current.error || t('Something went wrong. Please try again.'), current.errorCode)
    if (!current) throw jobError(t('This request expired before it finished. Please try again.'), 'AI_JOB_EXPIRED')

    const elapsed = Date.now() - started
    if (elapsed >= giveUpMs) throw jobError(t('This is taking too long. Please try again later.'), 'AI_JOB_TIMEOUT')
    if (!warned && elapsed >= slowMs) {
      warned = true
      if (onSlow) onSlow()
    }

    await wait(pollMs)
    if (isCancelled()) throw Object.assign(new Error('cancelled'), { aiJobCancelled: true })
    try {
      current = await runGraphql(dispatch, fetchAiJob(job.id), 'aiJob')
    } catch (err) {
      // A dropped connection is not the job failing: ask again next time
    }
  }
}
