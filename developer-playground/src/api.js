/**
 * Loads the public session. Secrets and tokens stay on the server.
 */
export async function getStatus () {
  const response = await fetch('/api/status')
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || 'Could not load the session')
  return body
}

/**
 * Posts JSON and returns the status payload, or throws the server error message.
 */
export async function postJson (path, payload) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`)
  return body
}

/**
 * Runs a GraphQL operation through the local server and returns the Hylo body as-is.
 */
export async function runGraphql (query, variables) {
  const response = await fetch('/api/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables })
  })
  const body = await response.json().catch(() => ({}))
  return { status: response.status, body }
}

/**
 * Loads the OpenID userinfo document for the OAuth session.
 */
export async function getUserinfo () {
  const response = await fetch('/api/userinfo')
  const body = await response.json().catch(() => ({}))
  return { status: response.status, body }
}
