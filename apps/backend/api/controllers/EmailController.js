/* global bookshelf */
import { handleEmailEvent, isValidEventBatch } from '../../lib/email/emailEvents'
import { UNSUBSCRIBE_KIND, applyUnsubscribe, governingGroup, hasSingleSwitch } from '../../lib/email/unsubscribeKinds'
import { readUnsubscribeToken, unsubscribePageUrl } from '../../lib/email/unsubscribeToken'
import sentry from '../../lib/sentry'

// The same answer for a bad token and for a deactivated or deleted account
const invalidLink = res => res.status(400).json({ error: 'invalid-link' })

const readActiveToken = async req => {
  const unsubscribe = readUnsubscribeToken(req.param('token'))
  if (!unsubscribe) return null
  const user = await bookshelf.knex('users').where({ id: unsubscribe.userId, active: true }).first('id')
  return user ? unsubscribe : null
}

module.exports = {
  // Mail scanners open links, so a GET only leads to the page that asks first
  unsubscribePage: function (req, res) {
    return res.redirect(unsubscribePageUrl(req.param('token') || ''))
  },

  // What the page's Unsubscribe button would stop. Changes nothing
  describeUnsubscribe: async function (req, res) {
    const unsubscribe = await readActiveToken(req)
    if (!unsubscribe) return invalidLink(res)
    const { userId, kind, groupId, frequency } = unsubscribe
    const group = groupId && await governingGroup(userId, groupId)
    return res.json({
      kind: hasSingleSwitch(unsubscribe) ? kind : UNSUBSCRIBE_KIND.OTHER,
      frequency: frequency || null,
      groupName: group ? group.name : null
    })
  },

  // Called by the page's button and by mail apps (RFC 8058)
  unsubscribe: async function (req, res) {
    const unsubscribe = await readActiveToken(req)
    if (!unsubscribe) return invalidLink(res)
    await applyUnsubscribe(unsubscribe.userId, unsubscribe)
    return res.json({ success: true })
  },

  // SendGrid's event webhook: bounces, drops and spam complaints
  events: async function (req, res) {
    if (!isValidEventBatch(req.headers, req.body)) return res.status(403).json({ error: 'Invalid signature' })

    let events
    try {
      events = JSON.parse(req.body.toString('utf8'))
    } catch (err) {
      return res.status(400).json({ error: 'Invalid JSON' })
    }
    if (!Array.isArray(events)) return res.status(400).json({ error: 'Expected a list of events' })

    let failed = 0
    for (const event of events) {
      try {
        await handleEmailEvent(event)
      } catch (err) {
        failed++
        // Database errors quote the query's values, which include the address
        sentry.error(new Error('Email event could not be applied'), null, { event: event.event, code: err.code })
      }
    }
    // SendGrid sends the batch again, and the events already applied are skipped
    return failed ? res.status(500).json({ error: 'Try again' }) : res.json({ success: true })
  }
}
