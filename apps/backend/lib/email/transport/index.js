// Where a rendered email goes. Every transport has one function:
//   send({ attachments, from, headers, html, replyTo, subject, template, text, to })
// with from as { address, name } and attachments as [{ content (base64), filename }].
const TRANSPORTS = {
  file: () => require('./file'),
  none: () => require('./none'),
  sendgrid: () => require('./sendgrid')
}

// EMAIL_TRANSPORT picks one. Left unset, tests deliver nothing, and elsewhere mail goes to
// SendGrid when there is a key for it; without a key it is written to files, except in
// production, where that would lose mail.
function transportName () {
  const configured = process.env.EMAIL_TRANSPORT
  if (configured) {
    if (!TRANSPORTS[configured]) throw new Error(`Unknown EMAIL_TRANSPORT "${configured}"`)
    return configured
  }
  if (process.env.NODE_ENV === 'test') return 'none'
  if (process.env.SENDGRID_API_KEY) return 'sendgrid'
  if (process.env.NODE_ENV === 'production') {
    throw new Error('No email transport: set SENDGRID_API_KEY or EMAIL_TRANSPORT')
  }
  return 'file'
}

function getTransport () {
  return TRANSPORTS[transportName()]()
}

module.exports = { getTransport, transportName }
