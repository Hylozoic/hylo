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

const options = { t, pollMs: 1, slowMs: 1000, giveUpMs: 2000 }

describe('waitForAiJob', () => {
  it('asks until the job is done and resolves with its result', async () => {
    const dispatch = fakeDispatch([
      { id: 'j1', status: 'pending' },
      { id: 'j1', status: 'running' },
      { id: 'j1', status: 'done', result: { reply: 'Hello' } }
    ])
    await expect(waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, options)).resolves.toEqual({ reply: 'Hello' })
    expect(dispatch.asked).toEqual(['j1', 'j1', 'j1'])
  })

  it('rejects with the server\'s message and code when the job failed', async () => {
    const dispatch = fakeDispatch([{ id: 'j1', status: 'failed', error: 'The page could not be reached.', errorCode: 'AI_JOB_FAILED' }])
    const error = await waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, options).catch(err => err)
    expect(error.message).toBe('The page could not be reached.')
    expect(error.code).toBe('AI_JOB_FAILED')
  })

  it('keeps asking through a dropped connection', async () => {
    const dispatch = fakeDispatch([new Error('Network error'), { id: 'j1', status: 'done', result: 7 }])
    await expect(waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, options)).resolves.toBe(7)
  })

  it('says so when the job expired', async () => {
    const dispatch = fakeDispatch([null])
    await expect(waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, options)).rejects.toThrow('This request expired before it finished. Please try again.')
  })

  it('says it is slow once, then gives up after the cap', async () => {
    const dispatch = fakeDispatch([{ id: 'j1', status: 'running' }])
    const onSlow = jest.fn()
    const error = await waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, { t, onSlow, pollMs: 5, slowMs: 20, giveUpMs: 60 }).catch(err => err)
    expect(onSlow).toHaveBeenCalledTimes(1)
    expect(error.message).toBe('This is taking too long. Please try again later.')
    expect(error.code).toBe('AI_JOB_TIMEOUT')
  })

  it('stops when cancelled', async () => {
    const dispatch = fakeDispatch([{ id: 'j1', status: 'running' }])
    let cancelled = false
    const waiting = waitForAiJob(dispatch, { id: 'j1', status: 'pending' }, { ...options, isCancelled: () => cancelled })
    cancelled = true
    const error = await waiting.catch(err => err)
    expect(isAiJobCancelled(error)).toBe(true)
  })

  it('returns a result the mutation already had, without asking', async () => {
    const dispatch = fakeDispatch([])
    await expect(waitForAiJob(dispatch, { id: 'j1', status: 'done', result: 'x' }, options)).resolves.toBe('x')
    expect(dispatch).not.toHaveBeenCalled()
  })
})
