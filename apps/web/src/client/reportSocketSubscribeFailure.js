import { isEqual } from 'lodash'
import errorReporter from 'client/errorReporter'

// sails.io.js answers every in-flight request with this error when the socket
// drops. Subscribers re-subscribe on 'connect', so there is nothing to report.
const DISCONNECT_MESSAGE = 'The socket disconnected before the request completed.'

export function isSocketDisconnect (body) {
  return body instanceof Error && body.message === DISCONNECT_MESSAGE
}

/** Subscribe endpoints answer `{}` on success */
export function shouldReportSubscribeFailure (body) {
  return !isEqual(body, {}) && !isSocketDisconnect(body)
}

/**
 * Callback for a socket subscribe request: reports unexpected failures,
 * including the response status so empty-bodied failures can be diagnosed
 */
export default function reportSocketSubscribeFailure (label, body, jwr) {
  if (!shouldReportSubscribeFailure(body)) return
  const statusCode = jwr?.statusCode
  const detail = body instanceof Error
    ? body.message
    : typeof body === 'string' ? body : JSON.stringify(body)
  errorReporter.error(`Failed to connect ${label}: ${detail} (status ${statusCode})`, { statusCode, body })
}
