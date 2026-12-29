/* global EmailEvents */
import sentry from '../../lib/sentry'

module.exports = {
  /**
   * SendGrid Event Webhook: a signed JSON array of delivery events (delivered, bounce, spamreport, ...).
   * The body arrives unparsed (see config/customMiddleware.js) because the signature covers the raw bytes.
   */
  sendgridWebhook: async function (req, res) {
    const signatureStatus = EmailEvents.signatureStatus(req.headers, req.body)
    if (signatureStatus === 'not-configured') {
      sails.log.error('SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY is not set, refusing SendGrid events')
      return res.status(503).send({ error: 'Event webhook is not configured' })
    }
    if (signatureStatus !== 'valid') return res.status(403).send({ error: 'Invalid signature' })

    let events
    try {
      events = JSON.parse(req.body.toString('utf8'))
    } catch (err) {
      return res.status(400).send({ error: 'Invalid payload' })
    }
    if (!Array.isArray(events)) return res.status(400).send({ error: 'Invalid payload' })

    try {
      const result = await EmailEvents.ingest(events)
      // Counts only: the events hold recipient addresses
      sails.log.info(`SendGrid events: received ${result.received}, stored ${result.stored}, skipped ${result.skipped}, suppressed ${result.suppressed} users`)
      return res.status(200).send(result)
    } catch (err) {
      // A non-2xx response makes SendGrid retry the batch. The database's message can quote values, and the
      // events hold recipient addresses, so report only which kind of error it was.
      const error = new Error(`Could not store SendGrid events (${err.code || err.name})`)
      sails.log.error(error.message)
      sentry.error(error, null, {
        column: err.column,
        constraint: err.constraint,
        eventCount: events.length,
        table: err.table
      })
      return res.status(500).send({ error: 'Could not store events' })
    }
  }
}
