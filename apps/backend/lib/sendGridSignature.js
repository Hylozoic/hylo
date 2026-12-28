import crypto from 'crypto'

/** Checks a SendGrid webhook signature: ECDSA over the timestamp header followed by the raw body. */
export function hasValidSendGridSignature (headers, rawBody, publicKey) {
  const signature = headers['x-twilio-email-event-webhook-signature']
  const timestamp = headers['x-twilio-email-event-webhook-timestamp']
  if (!signature || !timestamp) return false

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
