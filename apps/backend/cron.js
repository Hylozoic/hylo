require('@babel/register')
const skiff = require('./lib/skiff') // this must be required first
const { DateTime } = require('luxon')
const sentry = require('./lib/sentry')
sentry.setProcess('cron')
const sails = skiff.sails
const digest2 = require('./lib/group/digest2')
const Promise = require('bluebird')
const { red } = require('chalk')
const savedSearches = require('./lib/group/digest2/savedSearches')
const OIDCAdapter = require('./api/services/oidc/KnexAdapter')
const { computeDueSnapshots } = require('./lib/analytics/snapshots')
const { computeDailyCounts } = require('./lib/analytics/dailyCounts')
const { utcDay } = require('./lib/analytics/periods')
const { runDaily: buildSitemap } = require('./api/services/Sitemap')
const { sendTaskDueReminders } = require('./api/models/task/notifications')
const { syncLiveRoomUsageSafely } = require('./lib/liveRoomUsage')
const { refreshLiveRoomRecordingsSafely } = require('./api/graphql/mutations/live_room_recordings')
const { syncLiveRoomTranscriptsSafely } = require('./api/graphql/mutations/live_room_transcripts')
const { enforceLiveRoomGuestsSafely } = require('./api/graphql/mutations/live_rooms')
const { sendFirstWeekEmails } = require('./api/models/user/firstWeekEmails')

// Runs every hour: digests go out in each member's local morning
const sendAndLogDigests = (type, now) =>
  digest2.sendAllDigests(type, { at: now })
    .then(results => { sails.log.debug(`Sent ${type} digests for: ${results}`); return results })
    .catch(err => {
      sails.log.error(`The ${type} digest job failed; continuing hourly tasks`, err)
      sentry.error(err, null, { type })
    })

const sendSavedSearchDigests = userId =>
  savedSearches.sendAllDigests(userId)

const resendInvites = () =>
  Invitation.resendAllReady()
    .then(results => { sails.log.debug(`Resent the following invites: ${results}`); return results })

const daily = now => {
  const tasks = []

  sails.log.debug('Removing old kue jobs')
  tasks.push(Queue.removeOldJobs('complete', 20000))
  tasks.push(Queue.removeOldJobs('failed', 20000, 7).then(count => sails.log.debug(`Removed ${count} failed kue jobs`)))

  sails.log.debug('Computing platform and group metric snapshots')
  tasks.push(computeDueSnapshots(bookshelf.knex)
    .then(() => sails.log.debug('Metric snapshots updated'))
    .catch(err => sails.log.error('Metric snapshots failed; continuing daily tasks', err)))

  const today = utcDay(new Date())
  const yesterday = utcDay(new Date(Date.parse(`${today}T00:00:00.000Z`) - 24 * 60 * 60 * 1000))
  sails.log.debug('Computing daily activity counts')
  tasks.push(computeDailyCounts(bookshelf.knex, yesterday, today)
    .then(() => sails.log.debug('Daily activity counts updated'))
    .catch(err => sails.log.error('Daily activity counts failed; continuing daily tasks', err)))

  sails.log.debug('Removing old notifications')
  tasks.push(Notification.removeOldNotifications())

  sails.log.debug('Checking funding round reminders')
  tasks.push(FundingRound.sendReminderNotifications().then(count => sails.log.debug(`Sent ${count} funding round reminder notifications`)))

  sails.log.debug('Sending subscription renewal reminders')
  tasks.push(ContentAccess.sendRenewalReminders().then(count => sails.log.debug(`Sent ${count} subscription renewal reminder emails`)))

  sails.log.debug('Sending expired access notifications')
  tasks.push(ContentAccess.sendExpiredAccessNotifications().then(count => sails.log.debug(`Sent ${count} expired access notification emails`)))

  sails.log.debug('Syncing Open Collective contributions')
  tasks.push(OpenCollectiveService.syncOrders()
    .then(result => sails.log.debug(result.skipped ? 'Open Collective sync skipped' : `Synced ${result.count} Open Collective contributions`))
    .catch(err => sails.log.error('Open Collective sync failed; continuing daily tasks', err)))
  sails.log.debug('Emailing API key expiry reminders')
  tasks.push(ApiKey.sendExpiryReminders().then(count => {
    sails.log.debug(`Sent ${count} API key expiry reminders`)
    return count
  }).catch(err => sails.log.error('API key expiry reminders failed; continuing daily tasks', err)))

  sails.log.debug('Building the sitemap')
  tasks.push(buildSitemap())

  sails.log.debug('Sending first-week emails')
  tasks.push(sendFirstWeekEmails().then(sent => {
    sails.log.debug(`Sent ${sent.findGroup} find a group and ${sent.introduce} introduce yourself emails`)
    return sent
  }).catch(err => {
    sails.log.error('First-week emails failed; continuing daily tasks', err)
    sentry.error(err)
  }))

  sails.log.debug('Cleaning up expired OIDC payloads')
  tasks.push(OIDCAdapter.cleanupExpired().then(count => {
    sails.log.debug(`Removed ${count} expired OIDC payloads`)
    return count
  }))

  return tasks
}

// Re-syncs one 24th of the Hylo Pro subscriptions from Stripe, picked by the UTC hour (not the
// local one, so daylight saving doesn't skip or repeat a slice): each is checked once a day
const resyncHyloPro = now =>
  HyloProService.resyncSubscriptions({ slot: now.toUTC().hour })
    .then(result => sails.log.debug(`Hylo Pro re-sync: ${result.synced} subscriptions synced for ${result.groups} groups, ${result.failed} failed${result.rateLimited ? ', stopped by Stripe rate limit' : ''}`))
    .catch(err => sails.log.error('Hylo Pro re-sync failed; continuing hourly tasks', err))

const hourly = now => {
  const tasks = [
    User.requeueUnfinishedDeletions()
      .then(count => sails.log.debug(`Queued ${count} unfinished account deletions again`))
      .catch(err => {
        sails.log.error('Queueing unfinished account deletions failed; continuing hourly tasks', err)
        sentry.error(err)
        return 0
      }),
    sendTaskDueReminders()
      .then(count => sails.log.debug(`Sent ${count} task due reminders`))
      .catch(err => {
        sails.log.error('Task due reminders failed; continuing hourly tasks', err)
        return 0
      }),
    GroupViewUser.sendDigests()
      .then(count => sails.log.debug(`Sent ${count} chat digests`))
      .catch(err => {
        sails.log.error('Chat digest job failed; continuing hourly tasks', err)
        return 0
      }),
    resyncHyloPro(now),
    sendAndLogDigests('daily', now),
    sendAndLogDigests('weekly', now)
  ]

  switch (now.hour) {
    case 12:
      sails.log.debug('Sending saved search digests')
      tasks.push(sendSavedSearchDigests('daily'))
      // Luxon weekday: 1 = Monday ... 3 = Wednesday. (now.day is the day of month.)
      if (now.weekday === 3) {
        tasks.push(sendSavedSearchDigests('weekly'))
      }
      break
    case 13:
      sails.log.debug('Resending invites')
      tasks.push(resendInvites())
      break
  }

  return tasks
}

const every10minutes = now => {
  sails.log.debug('Refreshing full-text search index, sending unsent notifications and comment digests, updating member counts, updating proposal statuses, and checking funding round phase transitions')
  return [
    FullTextSearch.refreshView(),
    // Retries failed notifications; claimUnsentIds skips rows a worker job has locked.
    Notification.sendUnsent(),
    Comment.sendDigests().then(count => sails.log.debug(`Sent ${count} comment/message digests`)),
    Group.updateAllMemberCounts(),
    Post.updateProposalStatuses(),
    FundingRound.checkPhaseTransitions().then(count => sails.log.debug(`Sent ${count} funding round phase transition notifications`)),
    // Room time from the media provider into each group's usage; logs and carries on if it fails
    syncLiveRoomUsageSafely(),
    // Finished room recordings are fetched from the provider into Hylo's storage
    refreshLiveRoomRecordingsSafely(),
    // Transcripts of finished rooms are kept for the groups that chose to keep them
    syncLiveRoomTranscriptsSafely(),
    // Guests left in a public room with no member of its group are put out, for rooms nobody's browser is checking
    enforceLiveRoomGuestsSafely()
  ]
}

const runJob = Promise.method(name => {
  const job = { hourly, daily, every10minutes }[name]
  if (typeof job !== 'function') {
    throw new Error(`Unknown job name: "${name}"`)
  }
  sails.log.debug(`Running ${name} job`)
  const now = DateTime.now().setZone('America/Los_Angeles')
  return Promise.all(job(now))
})

skiff.lift({
  start: function (argv) {
    runJob(argv.interval)
      .then(function () {
        skiff.lower()
      })
      .catch(function (err) {
        sails.log.error(red(err.message))
        sails.log.error(err)
        sentry.error(err, () => skiff.lower())
      })
  }
})
