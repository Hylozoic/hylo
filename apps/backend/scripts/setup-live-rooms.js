/**
 * Sets up the media provider's app for live rooms: makes sure Hylo's roles
 * exist there and match lib/liveRoomProvider.js. Run it once for each
 * provider app (development, staging, production), and again whenever the
 * roles in that file change:
 *
 *   node scripts/setup-live-rooms.js
 *
 * Needs CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_REALTIME_APP_ID and
 * CLOUDFLARE_REALTIME_API_TOKEN. Safe to run at any time.
 */
require('@babel/register')
require('dotenv').config()
const { ensureProviderRoles, isLiveRoomProviderConfigured } = require('../lib/liveRoomProvider')

if (!isLiveRoomProviderConfigured()) {
  console.error('Live rooms are not set up: the three CLOUDFLARE_ variables are missing.')
  process.exit(1)
}

ensureProviderRoles()
  .then(({ created, updated }) => {
    console.log(`Created ${created.length} roles${created.length ? `: ${created.join(', ')}` : ''}`)
    console.log(`Updated ${updated.length} roles${updated.length ? `: ${updated.join(', ')}` : ''}`)
  })
  .catch(err => {
    console.error(`Failed: ${err.message}`)
    process.exit(1)
  })
