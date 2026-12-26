require('@babel/register') // this must be first
const skiff = require('./lib/skiff') // this must be second
require('./config/kue') // this must be third

const Promise = require('bluebird')
const lodash = require('lodash')
const sentry = require('./lib/sentry')
sentry.setProcess('worker')
const sails = skiff.sails
const { omit, throttle } = lodash
const kue = require('kue')
const { runAiJob } = require('./lib/aiJobs')

// define new jobs here.
// each job should return a promise.
// use Promise.method if the job is synchronous.
//
// use the classMethod job to run any class method that takes a single hash argument.
//
const jobDefinitions = {
  // Hylo Pro AI features: see lib/aiJobs.js
  aiJob: function (job) {
    return runAiJob(job.data)
  },

  classMethod: function (job) {
    const { id, data, data: { className, methodName } } = job
    sails.log.debug(`Job ${id}: ${className}.${methodName}`)
    if (className === 'Email') {
      sails.log.debug(`Job ${id}: sent to "${data.email}"`)
    }
    const fn = global[className][methodName]

    // we wrap the method call in a promise so that if it throws an error
    // immediately, e.g. if the method is not a function, the catch below will
    // handle it
    return Promise.resolve()
      .then(() => fn(omit(data, 'className', 'methodName')))
  }
}

// How many jobs of a type run at once. Each AI job runs a child Node process
// (and a theme import a headless browser) for up to a few minutes, so only a
// few run together, apart from the other jobs' 10.
const concurrency = {
  aiJob: Number(process.env.AI_JOB_CONCURRENCY) || 2
}

const queue = kue.createQueue()
queue.on('error', handleRedisError)
// Re-index inactive jobs that Redis lost track of; otherwise they never run.
queue.watchStuckJobs(60000)

function setupQueue (name, handler) {
  queue.process(name, concurrency[name] || 10, async (job, ctx, done) => {
    // put common behavior for all jobs here

    const label = `Job ${job.id}: `
    sails.log.debug(label + name)

    try {
      await handler(job)
      sails.log.debug(label + 'done')
      done()
    } catch (err) {
      const data = { jobId: job.id, jobData: job.data }
      const error = typeof err === 'string'
        ? new Error(err)
        : (err || new Error('kue job failed without error'))
      sails.log.error(label + error.message.red, error)
      sentry.error(error, null, data)
      done(error)
    }
  })
}

const throttledLog = throttle(error => {
  sails.log.error('Error setting up worker: ' + error.message)
  if (!sentry.disabled) sentry.error(error)
}, 30000)

function handleRedisError (err) {
  if (err && err.message) {
    throttledLog(err)
  }
}

setTimeout(() => {
  skiff.lift({
    start: () => {
      for (const name in jobDefinitions) {
        setupQueue(name, jobDefinitions[name])
      }
    },
    stop: done => {
      // kue's shutdown leaves the watchStuckJobs timer running, which keeps the process alive.
      clearInterval(queue.stuck_job_watch)
      queue.shutdown(5000, done)
    }
  })
}, Number(process.env.DELAY_START || 0) * 1000)

// Ensure queue cleanup on unexpected process exits
process.on('uncaughtException', (err) => {
  sails.log.error('Uncaught exception:', err)
  queue.shutdown(5000, () => {
    process.exit(1)
  })
})

process.on('unhandledRejection', (reason, promise) => {
  sails.log.error('Unhandled rejection at:', promise, 'reason:', reason)
  // Don't exit on unhandled rejection, but log it
})
