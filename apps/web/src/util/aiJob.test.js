import fakeSocket from 'util/testing/fakeSocket'
import { isAiJobCancelled, waitForAiJob } from './aiJob'

const t = text => text

// A dispatch that answers each FetchAiJob with the next of `jobs`
function fakeDispatch (jobs) {
  const asked = []
  const dispatch = jest.fn(async action => {
    asked.push(action.graphql.variables.id)
    const next = jobs.length > 1 ? jobs.shift() : jobs[0]
    if (next instanceof Error) throw next
    return { payload: { data: { aiJob: next } } }
  })
  dispatch.asked = asked
  return dispatch
}

let socket
beforeEach(() => { socket = fakeSocket() })

const options = () => ({ t, socket, pollMs: 1, slowMs: 1000, giveUpMs: 2000 })
// No fallback checks within a test's time, so only a push or a reconnect can end the wait
const pushOnly = () => ({ t, socket, pollMs: 60 * 1000, slowMs: 60 * 1000, giveUpMs: 120 * 1000 })
const running = { id: 'j1', status: 'running' }
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

describe('waitForAiJob, with the server pushing the job', () => {
  it('resolves as soon as the finished job is pushed, without waiting for a check', async () => {
    const dispatch = fakeDispatch([running])
    const waiting = waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, pushOnly())
    await settle()
    socket.emit('aiJobUpdated', { id: 'j1', status: 'done', result: { reply: 'Hello' } })
    await expect(waiting).resolves.toEqual({ reply: 'Hello' })
    // Only the one check right after starting
    expect(dispatch.asked).toEqual(['j1'])
    expect(socket.listenerCount()).toBe(0)
  })

  it('rejects with the message and code of a pushed failure', async () => {
    const dispatch = fakeDispatch([running])
    const waiting = waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, pushOnly())
    await settle()
    socket.emit('aiJobUpdated', { id: 'j1', status: 'failed', error: 'This group has used all of its AI tokens for this month.', errorCode: 'USAGE_LIMIT_REACHED' })
    const error = await waiting.catch(err => err)
    expect(error.message).toBe('This group has used all of its AI tokens for this month.')
    expect(error.code).toBe('USAGE_LIMIT_REACHED')
  })

  it('ignores pushes for other jobs, and jobs that are still running', async () => {
    const dispatch = fakeDispatch([running])
    let settled = false
    const waiting = waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, pushOnly()).finally(() => { settled = true })
    await settle()
    socket.emit('aiJobUpdated', { id: 'j2', status: 'done', result: 'not mine' })
    socket.emit('aiJobUpdated', { id: 'j1', status: 'running' })
    await settle()
    expect(settled).toBe(false)
    socket.emit('aiJobUpdated', { id: 'j1', status: 'done', result: 'mine' })
    await expect(waiting).resolves.toBe('mine')
  })

  it('finds a job that finished before it started listening, with its first check', async () => {
    const dispatch = fakeDispatch([{ id: 'j1', status: 'done', result: 'early' }])
    await expect(waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, pushOnly())).resolves.toBe('early')
    expect(dispatch.asked).toEqual(['j1'])
  })

  it('listens before its first check, so a push during that check is not lost', async () => {
    let answerCheck
    const dispatch = jest.fn(() => new Promise(resolve => { answerCheck = resolve }))
    const waiting = waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, pushOnly())
    await settle()
    expect(dispatch).toHaveBeenCalledTimes(1)
    // The job finishes while the check is on its way, and the check then comes back with what it saw before
    socket.emit('aiJobUpdated', { id: 'j1', status: 'done', result: 'pushed' })
    answerCheck({ payload: { data: { aiJob: running } } })
    await expect(waiting).resolves.toBe('pushed')
  })

  it('checks again when the socket reconnects, since a push sent meanwhile is lost', async () => {
    const dispatch = fakeDispatch([running, { id: 'j1', status: 'done', result: 'after reconnect' }])
    const waiting = waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, pushOnly())
    await settle()
    expect(dispatch.asked).toEqual(['j1'])
    socket.emit('reconnect')
    await expect(waiting).resolves.toBe('after reconnect')
    expect(dispatch.asked).toEqual(['j1', 'j1'])
  })

  it('stops at once when its signal aborts', async () => {
    const dispatch = fakeDispatch([running])
    const controller = new AbortController()
    const waiting = waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, { ...pushOnly(), signal: controller.signal })
    await settle()
    controller.abort()
    const error = await waiting.catch(err => err)
    expect(isAiJobCancelled(error)).toBe(true)
    expect(socket.listenerCount()).toBe(0)
  })

  it('says it is slow on time even when the next check is far off', async () => {
    const dispatch = fakeDispatch([running])
    const onSlow = jest.fn()
    const error = await waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, { t, socket, onSlow, pollMs: 60 * 1000, slowMs: 20, giveUpMs: 60 }).catch(err => err)
    expect(onSlow).toHaveBeenCalledTimes(1)
    expect(error.code).toBe('AI_JOB_TIMEOUT')
    expect(dispatch.asked.length).toBeLessThan(4)
  })
})

describe('waitForAiJob, falling back to asking', () => {
  it('asks every pollMs until the job is done, when nothing is pushed', async () => {
    const dispatch = fakeDispatch([
      { id: 'j1', status: 'pending' },
      { id: 'j1', status: 'running' },
      { id: 'j1', status: 'done', result: { reply: 'Hello' } }
    ])
    await expect(waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, options())).resolves.toEqual({ reply: 'Hello' })
    expect(dispatch.asked).toEqual(['j1', 'j1', 'j1'])
  })

  it('rejects with the server\'s message and code when the job failed', async () => {
    const dispatch = fakeDispatch([{ id: 'j1', status: 'failed', error: 'The page could not be reached.', errorCode: 'AI_JOB_FAILED' }])
    const error = await waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, options()).catch(err => err)
    expect(error.message).toBe('The page could not be reached.')
    expect(error.code).toBe('AI_JOB_FAILED')
  })

  it('says the server\'s own failures in the person\'s language, by their code', async () => {
    const translate = text => `translated: ${text}`
    for (const [errorCode, text] of [
      ['AI_JOB_NOT_STARTED', 'This could not be started. Please try again.'],
      ['AI_JOB_STOPPED', 'This took too long and was stopped. Please try again.'],
      ['AI_JOB_UNEXPECTED', 'Something went wrong. Please try again.']
    ]) {
      const dispatch = fakeDispatch([{ id: 'j1', status: 'failed', error: 'English from the server', errorCode }])
      const error = await waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, { ...options(), t: translate }).catch(err => err)
      expect(error.message).toBe(`translated: ${text}`)
      expect(error.code).toBe(errorCode)
    }
  })

  it('keeps asking through a dropped connection', async () => {
    const dispatch = fakeDispatch([new Error('Network error'), { id: 'j1', status: 'done', result: 7 }])
    await expect(waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, options())).resolves.toBe(7)
  })

  it('says so when the job expired', async () => {
    const dispatch = fakeDispatch([null])
    await expect(waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, options())).rejects.toThrow('This request expired before it finished. Please try again.')
  })

  it('says it is slow once, then gives up after the cap', async () => {
    const dispatch = fakeDispatch([{ id: 'j1', status: 'running' }])
    const onSlow = jest.fn()
    const error = await waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, { t, socket, onSlow, pollMs: 5, slowMs: 20, giveUpMs: 60 }).catch(err => err)
    expect(onSlow).toHaveBeenCalledTimes(1)
    expect(error.message).toBe('This is taking too long. Please try again later.')
    expect(error.code).toBe('AI_JOB_TIMEOUT')
  })

  it('still says it is slow when one check outlasts both limits', async () => {
    const dispatch = jest.fn(() => new Promise(resolve => setTimeout(() => resolve({ payload: { data: { aiJob: running } } }), 100)))
    const onSlow = jest.fn()
    const error = await waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, { t, socket, onSlow, pollMs: 5, slowMs: 20, giveUpMs: 60 }).catch(err => err)
    expect(onSlow).toHaveBeenCalledTimes(1)
    expect(error.code).toBe('AI_JOB_TIMEOUT')
  })

  it('stops when cancelled', async () => {
    const dispatch = fakeDispatch([{ id: 'j1', status: 'running' }])
    let cancelled = false
    const waiting = waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, { ...options(), isCancelled: () => cancelled })
    cancelled = true
    const error = await waiting.catch(err => err)
    expect(isAiJobCancelled(error)).toBe(true)
  })

  it('returns a result the mutation already had, without asking', async () => {
    const dispatch = fakeDispatch([])
    await expect(waitForAiJob(dispatch, { id: 'j1', status: 'done', result: 'x' }, options())).resolves.toBe('x')
    expect(dispatch).not.toHaveBeenCalled()
  })
})
