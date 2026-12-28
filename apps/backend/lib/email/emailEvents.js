/* global bookshelf */
import crypto from 'crypto'
import RedisClient from '../../api/services/RedisClient'
import { hasValidSendGridSignature } from '../sendGridSignature'
import { parseEmailTags } from './emailTags'
import { markUndeliverable } from './undeliverable'
import { applyUnsubscribe } from './unsubscribeKinds'

const MAX_SIGNATURE_AGE_SECONDS = 10 * 60

// SendGrid can deliver an event more than once. Remembered for longer than it keeps retrying (24 hours)
const REMEMBER_EVENT_SECONDS = 3 * 24 * 60 * 60

const UNDELIVERABLE_DROPS = {
  'Bounced Address': 'dropped_bounced',
  Invalid: 'dropped_invalid'
}

/** Whether a batch really comes from SendGrid and was signed just now. False for every batch while the key is unset. */
export function isValidEventBatch (headers, rawBody) {
  const publicKey = process.env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY
  if (!publicKey || !Buffer.isBuffer(rawBody)) return false
  const signedAt = Number(headers['x-twilio-email-event-webhook-timestamp'])
  if (!signedAt || Math.abs(Date.now() / 1000 - signedAt) > MAX_SIGNATURE_AGE_SECONDS) return false
  return hasValidSendGridSignature(headers, rawBody, publicKey)
}

async function applyComplaint (event) {
  const user = await bookshelf.knex('users').whereRaw('lower(email) = lower(?)', [event.email]).where({ active: true }).first('id')
  const email = parseEmailTags(event.category)
  // TODO: a complaint about email with no single switch, or of an unknown kind, should become "Everything except
  // direct" once that choice exists (#1884, requirement 8). Until then it changes nothing.
  return user && email.kind ? applyUnsubscribe(user.id, email) : 0
}

function handlerFor (event) {
  switch (event.event) {
    case 'bounce':
      // The other type, 'blocked', is temporary
      return event.type === 'bounce' ? () => markUndeliverable(event.email, 'bounce') : null
    case 'dropped': {
      const reason = Object.hasOwn(UNDELIVERABLE_DROPS, event.reason) && UNDELIVERABLE_DROPS[event.reason]
      return reason ? () => markUndeliverable(event.email, reason) : null
    }
    case 'spamreport':
      return () => applyComplaint(event)
    default:
      return null
  }
}

/**
 * Applies one delivery event, once. Rejects when Redis or the database is down, so that SendGrid sends the batch again.
 */
export async function handleEmailEvent (event) {
  if (typeof event?.email !== 'string') return
  const handle = handlerFor(event)
  if (!handle) return

  const id = crypto.createHash('sha256').update(event.sg_event_id || JSON.stringify(event)).digest('hex')
  const redis = RedisClient.create()
  const key = `email-event:${id}`
  if (!await redis.set(key, '1', 'EX', REMEMBER_EVENT_SECONDS, 'NX')) return
  try {
    await handle()
  } catch (err) {
    await redis.del(key)
    throw err
  }
}
