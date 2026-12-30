/**
 * Brings room time from the media provider into each group's usage, once, now.
 * The scheduler does this every ten minutes (cron.js); this is for running it by hand:
 *
 *   node scripts/sync-live-room-usage.js
 *
 * Safe to run at any time and as often as you like: nothing is counted twice.
 */
require('@babel/register')
const skiff = require('../lib/skiff') // this must be required first
const { syncLiveRoomUsage } = require('../lib/liveRoomUsage')
const { isLiveRoomProviderConfigured } = require('../lib/liveRoomProvider')

skiff.lift({
  start: function () {
    if (!isLiveRoomProviderConfigured()) {
      console.log('Live rooms are not set up on this server; nothing to do.')
      return skiff.lower()
    }
    syncLiveRoomUsage()
      .then(result => console.log(`Recorded ${result.seconds} seconds for ${result.recorded} people, across ${result.sessions} sessions in Hylo rooms.`))
      .catch(err => { console.error(`Failed: ${err.message}`); process.exitCode = 1 })
      .then(() => skiff.lower())
  }
})
