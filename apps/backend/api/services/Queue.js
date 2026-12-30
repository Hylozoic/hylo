import { filter, merge } from 'lodash'
const kue = require('kue')
const Promise = require('bluebird')
const promisify = Promise.promisify
const rangeByState = (...args) => promisify(kue.Job.rangeByState, kue.Job)(...args)

// Singleton queue instance to prevent memory leaks from creating multiple queues
let queueInstance = null

function getQueue () {
  if (!queueInstance) {
    queueInstance = kue.createQueue()
  }
  return queueInstance
}

module.exports = {
  addJob: function (name, data, delay = 2000) {
    const queue = getQueue()

    // there's a delay here because the job could be queued while an object it
    // depends upon hasn't been saved yet; but this can and should be avoided
    const job = queue.create(name, data)
      .delay(delay)
      .attempts(3)
      .backoff({ delay: 20000, type: 'exponential' })

    return promisify(job.save, job)()
  },

  // A Hylo Pro AI job (lib/aiJobs.js). It has its own job type, which the worker
  // runs a few at a time beside the others, so long model calls never hold up
  // emails and other jobs. It is tried once: every try is a paid model call.
  // The ttl lets the queue give up on a job whose worker stopped.
  aiJob: function (data) {
    const job = getQueue().create('aiJob', data)
      .attempts(1)
      .ttl(15 * 60 * 1000)
      .removeOnComplete(true)

    return promisify(job.save, job)()
  },

  classMethod: function (className, methodName, data, delay = 2000) {
    data = merge({ className, methodName }, data)
    return this.addJob('classMethod', data, delay)
  },

  removeOldJobs: function (state, size, days = 3) {
    const now = new Date().getTime()
    const removeIfOldEnough = job => {
      if (now - Number(job.created_at) > days * 86400000) {
        return promisify(job.remove, job)().then(() => true)
      }
      return false
    }

    return rangeByState(state, 0, size - 1, 'asc')
      .then(jobs => Promise.map(jobs, removeIfOldEnough))
      .then(results => filter(results).length)
  },

  // just for development use
  clearAllPendingJobs: () =>
    Promise.map(['active', 'inactive', 'failed', 'delayed'], state =>
      Queue.removeOldJobs(state, 10000, 0))
}
