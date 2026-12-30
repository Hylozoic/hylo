/**
 * Checks that the media provider's transcript for one session can be fetched
 * and read. Prints how many lines it has and who spoke, never what was said.
 *
 *   node scripts/check-live-room-transcript.js <provider session id>
 */
require('@babel/register')
require('dotenv').config()
const { getProviderTranscript } = require('../lib/liveRoomProvider')

const sessionId = process.argv[2]
if (!sessionId) {
  console.error('Give a provider session id.')
  process.exit(1)
}

getProviderTranscript({ sessionId })
  .then(lines => {
    const speakers = [...new Set(lines.map(line => line.name))]
    console.log(`${lines.length} lines, ${speakers.length} speakers (${speakers.join(', ')})`)
    if (lines.length > 0) console.log(`from ${lines[0].at} to ${lines[lines.length - 1].at}; longest line ${Math.max(...lines.map(line => line.text.length))} characters`)
  })
  .catch(err => {
    console.error(`Failed: ${err.message}`)
    process.exit(1)
  })
