import crypto from 'crypto'

/**
 * Checks the signature SendGrid puts on its webhooks (Signed Event Webhook, Inbound Parse security policy):
 * ECDSA with SHA-256 over the timestamp header followed by the raw request body.
 * `publicKey` is the base64 key as shown in the SendGrid settings. `rawBody` must be the bytes as received:
 * a re-serialized body would not match.
 */
export function isValidSendgridSignature (publicKey, headers, rawBody) {
  const signature = headers['x-twilio-email-event-webhook-signature']
  const timestamp = headers['x-twilio-email-event-webhook-timestamp']
  if (!publicKey || !signature || !timestamp || !Buffer.isBuffer(rawBody)) return false

  try {
    return crypto.verify(
      'sha256',
      Buffer.concat([Buffer.from(timestamp), rawBody]),
      crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' }),
      Buffer.from(signature, 'base64')
    )
  } catch (err) {
    return false
  }
}
