/* eslint-disable no-unused-expressions */
/* global bookshelf */
import { GraphQLError } from 'graphql'
import factories from '../test/setup/factories'
import RedisClient from '../api/services/RedisClient'
import { recordAiUsage } from './metering'
import {
  AI_JOB_FAILED,
  AI_JOB_NOT_STARTED,
  AI_JOB_STALE_MS,
  AI_JOB_STOPPED,
  AI_JOB_UNEXPECTED,
  aiJobHandler,
  getAiJob,
  presentAiJob,
  pushAiJob,
  readableAiJobError,
  runAiJob,
  startAiJob
} from './aiJobs'

describe('aiJobs', () => {
  let user, otherUser, group, queued, handlers, calls, pushes

  const enqueue = async data => { queued.push(data) }
  const start = (extra = {}) => startAiJob({ kind: 'testJob', userId: user.id, groupId: group.id, input: { url: 'https://example.org' }, ...extra }, { enqueue, handlers })
  const push = async (userId, job) => { pushes.push({ userId, job }) }
  const runQueued = (data = queued[queued.length - 1]) => runAiJob(data, { handlers, push })

  before(async () => {
    user = await factories.user().save()
    otherUser = await factories.user().save()
    group = await factories.group().save()
  })

  beforeEach(() => {
    queued = []
    calls = []
    pushes = []
    handlers = {
      testJob: async (input, context) => {
        calls.push({ input, context })
        return { answer: 42, url: input.url }
      }
    }
  })

  afterEach(async () => {
    await bookshelf.knex('usage_events').where('group_id', group.id).del()
    await bookshelf.knex('usage_totals').where('group_id', group.id).del()
  })

  it('stores a new job as pending and queues it, returning at once', async () => {
    const job = await start()
    expect(job).to.deep.include({ kind: 'testJob', status: 'pending', result: null, error: null })
    expect(job.id).to.match(/^[0-9a-f-]{36}$/)
    expect(queued).to.have.length(1)
    expect(queued[0]).to.deep.equal({ jobId: job.id, kind: 'testJob', userId: String(user.id), groupId: String(group.id), input: { url: 'https://example.org' } })
    expect(calls).to.have.length(0)
    expect(await getAiJob({ userId: user.id, id: job.id })).to.deep.include({ status: 'pending' })
  })

  it('shows a job only to the person who started it', async () => {
    const job = await start()
    expect(await getAiJob({ userId: otherUser.id, id: job.id })).to.be.null
    expect(await getAiJob({ userId: user.id, id: 'not-a-job' })).to.be.null
    expect(await getAiJob({ userId: user.id, id: '00000000-0000-4000-8000-000000000000' })).to.be.null
  })

  it('runs the job in the worker and stores its result', async () => {
    const job = await start()
    const finished = await runQueued()
    expect(finished).to.deep.include({ id: job.id, status: 'done', result: { answer: 42, url: 'https://example.org' }, error: null })
    expect(calls).to.have.length(1)
    expect(calls[0].input).to.deep.equal({ url: 'https://example.org' })
    expect(calls[0].context).to.deep.equal({ jobId: job.id, userId: String(user.id), groupId: String(group.id) })
    expect(await getAiJob({ userId: user.id, id: job.id })).to.deep.include({ status: 'done', result: { answer: 42, url: 'https://example.org' } })
  })

  it('stores a failure as a readable message, never the stack', async () => {
    handlers.testJob = async () => { throw new Error('The page could not be reached. Check the address and try again.\n    at captureSite (lib/x.js:1)') }
    const job = await start()
    await runQueued()
    expect(await getAiJob({ userId: user.id, id: job.id })).to.deep.include({
      status: 'failed',
      result: null,
      error: 'The page could not be reached. Check the address and try again.',
      errorCode: AI_JOB_FAILED
    })
  })

  it('has a code of its own for a failure with no message to show', async () => {
    handlers.testJob = async () => { throw new Error('') }
    const job = await start()
    await runQueued()
    expect(await getAiJob({ userId: user.id, id: job.id })).to.deep.include({ status: 'failed', errorCode: AI_JOB_UNEXPECTED })
  })

  it('keeps the code of a GraphQL error, so the web can tell what happened', async () => {
    handlers.testJob = async () => { throw new GraphQLError('This group has used all of its AI tokens for this month.', { extensions: { code: 'USAGE_LIMIT_REACHED' } }) }
    const job = await start()
    await runQueued()
    expect(await getAiJob({ userId: user.id, id: job.id })).to.deep.include({ status: 'failed', errorCode: 'USAGE_LIMIT_REACHED' })
  })

  it('runs each job at most once and records its usage once', async () => {
    handlers.testJob = async (input, { jobId, userId, groupId }) => {
      calls.push(jobId)
      await recordAiUsage({ groupId, userId, feature: 'test', reference: `ai-job:${jobId}`, usage: { model: 'm', inputTokens: 10, outputTokens: 5 } })
      return { ok: true }
    }
    const job = await start()
    await runQueued()
    const again = await runQueued()
    expect(calls).to.deep.equal([job.id])
    expect(again).to.deep.include({ status: 'done', result: { ok: true } })
    // Even a handler that recorded twice for the same job counts once
    await recordAiUsage({ groupId: group.id, userId: user.id, feature: 'test', reference: `ai-job:${job.id}`, usage: { model: 'm', inputTokens: 10, outputTokens: 5 } })
    const events = await bookshelf.knex('usage_events').where('group_id', group.id)
    expect(events).to.have.length(1)
    expect(Number(events[0].quantity)).to.equal(15)
  })

  it('pushes the job to its owner when it starts running and when it is done', async () => {
    const job = await start()
    expect(pushes).to.have.length(0)
    const finished = await runQueued()
    expect(pushes.map(p => p.userId)).to.deep.equal([String(user.id), String(user.id)])
    expect(pushes[0].job).to.deep.include({ id: job.id, status: 'running', result: null })
    // The same shape as the aiJob query, so the web can use it as it is
    expect(pushes[1].job).to.deep.equal(finished)
    expect(pushes[1].job).to.deep.equal(await getAiJob({ userId: user.id, id: job.id }))
  })

  it('pushes a failed job to its owner, with its message and code', async () => {
    handlers.testJob = async () => { throw new GraphQLError('This group has used all of its AI tokens for this month.', { extensions: { code: 'USAGE_LIMIT_REACHED' } }) }
    const job = await start()
    await runQueued()
    expect(pushes[1]).to.deep.equal({
      userId: String(user.id),
      job: { id: job.id, kind: 'testJob', status: 'failed', result: null, error: 'This group has used all of its AI tokens for this month.', errorCode: 'USAGE_LIMIT_REACHED' }
    })
  })

  it('pushes only to the person who started the job, whatever the queued data says', async () => {
    const job = await start()
    await runQueued({ ...queued[0], userId: String(otherUser.id) })
    expect(pushes).to.have.length(2)
    expect(pushes.every(p => p.userId === String(user.id))).to.be.true
    expect(calls[0].context.userId).to.equal(String(user.id))
    expect(await getAiJob({ userId: user.id, id: job.id })).to.deep.include({ status: 'done' })
  })

  it('pushes nothing when the queue hands out a job again', async () => {
    await start()
    await runQueued()
    pushes = []
    await runQueued()
    expect(pushes).to.have.length(0)
  })

  it('sends the push to the owner\'s socket room as aiJobUpdated', async () => {
    const sent = []
    const job = { id: 'x', status: 'done' }
    await pushAiJob(user.id, job, async (...args) => { sent.push(args) })
    expect(sent).to.deep.equal([[`users/${user.id}`, 'aiJobUpdated', job]])
  })

  it('still finishes the job when the push fails', async () => {
    const job = await start()
    const socketDown = async () => { throw new Error('socket down') }
    const finished = await runAiJob(queued[0], { handlers, push: (userId, j) => pushAiJob(userId, j, socketDown) })
    expect(finished).to.deep.include({ id: job.id, status: 'done' })
    expect(await getAiJob({ userId: user.id, id: job.id })).to.deep.include({ status: 'done' })
  })

  it('marks the job failed and says so when it cannot be queued', async () => {
    let jobId
    const failingEnqueue = async data => { jobId = data.jobId; throw new Error('Redis is down') }
    const error = await startAiJob({ kind: 'testJob', userId: user.id, groupId: group.id }, { enqueue: failingEnqueue, handlers }).catch(err => err)
    expect(error.message).to.match(/could not be started/)
    expect(error.extensions.code).to.equal(AI_JOB_NOT_STARTED)
    expect(await getAiJob({ userId: user.id, id: jobId })).to.deep.include({ status: 'failed', errorCode: AI_JOB_NOT_STARTED })
  })

  it('refuses a kind of job it has no handler for', async () => {
    await expect(startAiJob({ kind: 'nothingLikeThis', userId: user.id }, { enqueue })).to.be.rejectedWith(/Unknown AI job kind/)
    expect(aiJobHandler('../aiJobs')).to.be.null
    expect(aiJobHandler('nothingLikeThis')).to.be.null
    expect(queued).to.have.length(0)
  })

  it('reports a job that has waited too long as stopped', () => {
    const createdAt = new Date(Date.now() - AI_JOB_STALE_MS - 1000).toISOString()
    expect(presentAiJob({ id: 'x', kind: 'testJob', status: 'running', createdAt })).to.deep.include({ status: 'failed', errorCode: AI_JOB_STOPPED })
    expect(presentAiJob({ id: 'x', kind: 'testJob', status: 'done', result: 1, createdAt })).to.deep.include({ status: 'done', result: 1 })
  })

  it('expires job state after an hour', async () => {
    const job = await start()
    const ttl = await RedisClient.create().ttl(`aiJob:${job.id}`)
    expect(ttl).to.be.within(3500, 3600)
  })

  it('writes a fallback message for an error with none', () => {
    expect(readableAiJobError(new Error(''))).to.equal('Something went wrong. Please try again.')
    expect(readableAiJobError(new Error('x'.repeat(900)))).to.have.length(500)
  })
})
