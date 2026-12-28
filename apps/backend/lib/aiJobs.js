/* global Queue, sails */
import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import { GraphQLError } from 'graphql'
import RedisClient from '../api/services/RedisClient'
import { pushToSockets, userRoom } from '../api/services/Websockets'

/**
 * Background jobs for the Hylo Pro AI features. A model call can take a minute
 * or more, and Heroku ends any web request after 30 seconds, so the AI
 * features never call the model inside a request:
 *
 *   1. The mutation does the quick checks (who is asking, Hylo Pro, limits,
 *      allowance, input) and calls startAiJob, which stores the job as
 *      pending and queues it. The mutation returns the job at once.
 *   2. The worker process runs the job (runAiJob), on its own queue job type
 *      so long model calls never hold up emails and other jobs (see
 *      Queue.aiJob and worker.js). The job does the work, records its usage,
 *      and stores what it made, or a message saying why it failed.
 *   3. When the job starts running, and when it is done or has failed, the
 *      worker pushes it (as the aiJob query presents it) to the socket room of
 *      the person who started it, as an aiJobUpdated event (pushAiJob). Only
 *      that person's own sockets join their room, so nobody else gets it.
 *      The web waits for that event, and also asks for the job (the aiJob
 *      query, getAiJob) once at the start and then every 10 seconds as a
 *      fallback, in case its socket was down when the event was sent.
 *
 * Each kind of job is one file in lib/aiJobHandlers, named after the kind,
 * whose default export does the work: async (input, { jobId, userId, groupId }) => result.
 * The result must be plain JSON. An error's message is what the person is
 * shown, so handlers throw errors written for them.
 *
 * The messages in this file are English fallbacks. Each comes with a code of
 * its own (AI_JOB_NOT_STARTED, AI_JOB_STOPPED, AI_JOB_UNEXPECTED), which the
 * web shows in the person's language (util/aiJob.js there).
 *
 * Job state is kept in Redis for AI_JOB_TTL_SECONDS, and only the person who
 * started a job can read it.
 */

export const AI_JOB_TTL_SECONDS = 60 * 60
// A job still waiting or running after this long is reported as failed: the worker running it has stopped
export const AI_JOB_STALE_MS = 10 * 60 * 1000
export const AI_JOB_STATUSES = ['pending', 'running', 'done', 'failed']
export const AI_JOB_FAILED = 'AI_JOB_FAILED'
export const AI_JOB_STOPPED = 'AI_JOB_STOPPED'
export const AI_JOB_NOT_STARTED = 'AI_JOB_NOT_STARTED'
// Failed without a message of its own to show
export const AI_JOB_UNEXPECTED = 'AI_JOB_UNEXPECTED'

const GENERIC_ERROR = 'Something went wrong. Please try again.'
const NOT_STARTED_ERROR = 'This could not be started. Please try again.'
const STOPPED_ERROR = 'This took too long and was stopped. Please try again.'
const MAX_ERROR_LENGTH = 500
const HANDLERS_DIR = path.join(__dirname, 'aiJobHandlers')
const KIND_PATTERN = /^[a-zA-Z][a-zA-Z0-9]{0,63}$/
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const stateKey = id => `aiJob:${id}`
const claimKey = id => `aiJob:${id}:claim`

/** The function that runs a kind of job, from lib/aiJobHandlers/<kind>.js, or null. */
export function aiJobHandler (kind) {
  if (typeof kind !== 'string' || !KIND_PATTERN.test(kind)) return null
  const file = path.join(HANDLERS_DIR, `${kind}.js`)
  if (!fs.existsSync(file)) return null
  const handler = require(file)
  return typeof handler.default === 'function' ? handler.default : null
}

async function readState (redis, id) {
  const raw = await redis.get(stateKey(id))
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch (err) {
    return null
  }
}

async function writeState (redis, state) {
  const saved = { ...state, updatedAt: new Date().toISOString() }
  await redis.set(stateKey(state.id), JSON.stringify(saved), 'EX', AI_JOB_TTL_SECONDS)
  return saved
}

/**
 * Pushes a job, as presented, to its owner's sockets (see Websockets.js and
 * the web's util/aiJob.js). Never throws: the web asks for the job anyway if
 * the push does not arrive.
 */
export async function pushAiJob (userId, job, send = pushToSockets) {
  if (!userId || !job) return
  try {
    await send(userRoom(userId), 'aiJobUpdated', job)
  } catch (err) {
    sails.log.error(`Could not push AI job ${job.id} to user ${userId}: ${err.message}`)
  }
}

/** The first line of an error's message, for the person who asked. */
export function readableAiJobError (err) {
  const message = String(err?.message || '').split('\n')[0].trim()
  return message ? message.slice(0, MAX_ERROR_LENGTH) : GENERIC_ERROR
}

const errorCode = err => {
  const code = err?.extensions?.code || err?.code
  if (typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code)) return code
  return readableAiJobError(err) === GENERIC_ERROR ? AI_JOB_UNEXPECTED : AI_JOB_FAILED
}

/**
 * What the aiJob query returns: { id, kind, status, result, error, errorCode }.
 * result is set once the job is done, error and errorCode once it failed.
 */
export function presentAiJob (state, now = Date.now()) {
  if (!state) return null
  const waiting = state.status === 'pending' || state.status === 'running'
  if (waiting && now - new Date(state.createdAt).getTime() > AI_JOB_STALE_MS) {
    return { id: state.id, kind: state.kind, status: 'failed', result: null, error: STOPPED_ERROR, errorCode: AI_JOB_STOPPED }
  }
  return {
    id: state.id,
    kind: state.kind,
    status: state.status,
    result: state.status === 'done' ? (state.result ?? null) : null,
    error: state.status === 'failed' ? (state.error || GENERIC_ERROR) : null,
    errorCode: state.status === 'failed' ? (state.errorCode || AI_JOB_FAILED) : null
  }
}

/**
 * Stores a new job as pending and queues it for the worker. Returns the job as
 * the aiJob query presents it. `input` must be plain JSON: it is what the
 * handler is given.
 */
export async function startAiJob ({ kind, userId, groupId = null, input = {} }, deps = {}) {
  if (!((deps.handlers && deps.handlers[kind]) || aiJobHandler(kind))) throw new Error(`Unknown AI job kind "${kind}"`)
  if (!userId) throw new GraphQLError('No userId passed into function')
  const redis = deps.redis || RedisClient.create()
  const enqueue = deps.enqueue || (data => Queue.aiJob(data))

  const now = new Date().toISOString()
  const state = await writeState(redis, {
    id: randomUUID(),
    kind,
    userId: String(userId),
    groupId: groupId == null ? null : String(groupId),
    status: 'pending',
    createdAt: now
  })
  try {
    await enqueue({ jobId: state.id, kind, userId: state.userId, groupId: state.groupId, input })
  } catch (err) {
    sails.log.error(`startAiJob could not queue ${kind} job ${state.id}: ${err.message}`)
    await writeState(redis, { ...state, status: 'failed', error: NOT_STARTED_ERROR, errorCode: AI_JOB_NOT_STARTED })
    throw new GraphQLError(NOT_STARTED_ERROR, { extensions: { code: AI_JOB_NOT_STARTED } })
  }
  return presentAiJob(state)
}

/**
 * Runs a queued job, in the worker. Each job runs at most once, even if the
 * queue hands it out again. Returns the job as presented; never throws, since
 * a failure is stored for the person who asked.
 */
export async function runAiJob ({ jobId, kind, userId, groupId = null, input = {} }, deps = {}) {
  const redis = deps.redis || RedisClient.create()
  const push = deps.push || pushAiJob
  if (!ID_PATTERN.test(String(jobId))) throw new Error(`Invalid AI job id "${jobId}"`)

  const claimed = await redis.set(claimKey(jobId), '1', 'EX', AI_JOB_TTL_SECONDS, 'NX')
  if (claimed !== 'OK') {
    sails.log.info(`AI job ${jobId} (${kind}) was already run`)
    return presentAiJob(await readState(redis, jobId))
  }

  const stored = await readState(redis, jobId)
  const base = stored || { id: jobId, kind, userId: String(userId), groupId: groupId == null ? null : String(groupId), createdAt: new Date().toISOString() }
  await push(base.userId, presentAiJob(await writeState(redis, { ...base, status: 'running' })))

  let finished
  try {
    const handler = (deps.handlers && deps.handlers[kind]) || aiJobHandler(kind)
    if (!handler) throw new Error(GENERIC_ERROR)
    const result = await handler(input, { jobId, userId: base.userId, groupId: base.groupId })
    // Kept as JSON, so the result is exactly what the aiJob query will return
    finished = { ...base, status: 'done', result: result === undefined ? null : JSON.parse(JSON.stringify(result)) }
  } catch (err) {
    sails.log.error(`AI job ${jobId} (${kind}) failed for group ${base.groupId}: ${err.message}`)
    finished = { ...base, status: 'failed', error: readableAiJobError(err), errorCode: errorCode(err) }
  }
  // Stored before it is pushed, so the aiJob query never returns an older state than the push
  const presented = presentAiJob(await writeState(redis, finished))
  await push(base.userId, presented)
  return presented
}

/**
 * A job for the person who started it, as presented, or null for anyone else,
 * an unknown id, or a job older than AI_JOB_TTL_SECONDS.
 */
export async function getAiJob ({ userId, id }, deps = {}) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!ID_PATTERN.test(String(id || ''))) return null
  const state = await readState(deps.redis || RedisClient.create(), id)
  if (!state || String(state.userId) !== String(userId)) return null
  return presentAiJob(state)
}
