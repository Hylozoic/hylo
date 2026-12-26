import { GraphQLError } from 'graphql'
import OIDCAdapter from './oidc/KnexAdapter'
import { randomBase62 } from '../../lib/apiTokens'

const MAX_REDIRECTS = 10
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])

/**
 * True when a URL is https, or http on localhost.
 */
function isAllowedUrl (value, { allowHttpLocal = true } = {}) {
  let url
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.hash) return false
  if (url.protocol === 'https:') return true
  return allowHttpLocal && url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)
}

/**
 * Checks redirect URLs. Throws when any URL is missing, not https, or has a fragment.
 */
function assertRedirectUris (uris) {
  if (!Array.isArray(uris) || uris.length < 1 || uris.length > MAX_REDIRECTS) {
    throw new GraphQLError('Provide between 1 and 10 redirect URLs')
  }
  for (const uri of uris) {
    if (typeof uri !== 'string' || !isAllowedUrl(uri.trim())) {
      throw new GraphQLError('Redirect URLs must be https, or http on localhost')
    }
  }
}

/**
 * Checks an optional https URL. Empty means none.
 */
function optionalUrl (value, label) {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || !isAllowedUrl(value.trim(), { allowHttpLocal: false })) {
    throw new GraphQLError(`${label} must be an https URL`)
  }
  return value.trim()
}

/**
 * Checks an app name.
 */
function assertName (name) {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  if (!trimmed || trimmed.length > 80) {
    throw new GraphQLError('Give the app a name of 80 characters or fewer')
  }
  return trimmed
}

/**
 * Turns a stored OIDC client into the GraphQL shape. The secret is included only when passed in.
 */
export function presentDeveloperApp (payload, clientSecret) {
  return {
    id: payload.client_id,
    name: payload.client_name,
    logoUrl: payload.logo_uri || null,
    homepageUrl: payload.client_uri || null,
    privacyPolicyUrl: payload.policy_uri || null,
    redirectUris: payload.redirect_uris || [],
    createdAt: payload.created_at ? new Date(payload.created_at) : null,
    clientSecret: clientSecret || null
  }
}

/**
 * Loads one client row owned by this user.
 */
async function ownedClient (userId, clientId) {
  const row = await bookshelf.knex('oidc_payloads').where({ id: clientId, type: 'Client' }).first()
  if (!row || String(row.payload.owner_id) !== String(userId)) {
    throw new GraphQLError('OAuth app not found')
  }
  return row
}

const OPTIONAL_CLIENT_URIS = ['logo_uri', 'client_uri', 'policy_uri']

/**
 * Drops empty logo, homepage, and privacy URLs. oidc-provider rejects a present but empty value.
 */
function omitEmptyClientUris (payload) {
  for (const field of OPTIONAL_CLIENT_URIS) {
    if (!payload[field]) delete payload[field]
  }
}

/**
 * Writes a client payload back to oidc_payloads.
 */
function saveClient (payload) {
  omitEmptyClientUris(payload)
  return new OIDCAdapter('Client').upsert(payload.client_id, payload)
}

/**
 * Deletes every grant for a client, and the tokens that belong to those grants.
 */
async function revokeGrantsForClient (clientId, userId) {
  const query = bookshelf.knex('oidc_payloads').where({ type: 'Grant' }).whereRaw("payload->>'clientId' = ?", [clientId])
  if (userId) query.whereRaw("payload->>'accountId' = ?", [String(userId)])
  const grants = await query
  const grantAdapter = new OIDCAdapter('Grant')
  for (const grant of grants) {
    await grantAdapter.revokeByGrantId(grant.id)
    await grantAdapter.destroy(grant.id)
  }
}

/**
 * Lists OAuth apps this user registered.
 */
export async function listDeveloperApps (userId) {
  const rows = await bookshelf.knex('oidc_payloads')
    .where({ type: 'Client' })
    .whereRaw("payload->>'owner_id' = ?", [String(userId)])
    .orderByRaw("payload->>'created_at' desc")
  return rows.map(row => presentDeveloperApp(row.payload))
}

/**
 * Registers an OAuth app and returns it with the client secret, which is shown only this once.
 */
export async function createDeveloperApp (userId, input) {
  const name = assertName(input.name)
  const redirectUris = (input.redirectUris || []).map(uri => uri.trim())
  assertRedirectUris(redirectUris)
  const secret = randomBase62(32)
  const payload = {
    client_id: randomBase62(16),
    client_secret: secret,
    client_name: name,
    application_type: 'web',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    redirect_uris: redirectUris,
    token_endpoint_auth_method: 'client_secret_post',
    scope: 'openid offline_access address email phone profile',
    owner_id: String(userId),
    created_at: new Date().toISOString(),
    logo_uri: optionalUrl(input.logoUrl, 'Logo URL'),
    client_uri: optionalUrl(input.homepageUrl, 'Homepage'),
    policy_uri: optionalUrl(input.privacyPolicyUrl, 'Privacy policy URL')
  }
  for (const field of ['logo_uri', 'client_uri', 'policy_uri']) {
    if (!payload[field]) delete payload[field]
  }
  await saveClient(payload)
  return presentDeveloperApp(payload, secret)
}

/**
 * Updates an OAuth app the user owns. The client id and secret stay the same.
 */
export async function updateDeveloperApp (userId, id, input) {
  const row = await ownedClient(userId, id)
  const payload = { ...row.payload }
  if (input.name != null) payload.client_name = assertName(input.name)
  if (input.redirectUris != null) {
    const redirectUris = input.redirectUris.map(uri => uri.trim())
    assertRedirectUris(redirectUris)
    payload.redirect_uris = redirectUris
  }
  if (input.logoUrl !== undefined) payload.logo_uri = optionalUrl(input.logoUrl, 'Logo URL')
  if (input.homepageUrl !== undefined) payload.client_uri = optionalUrl(input.homepageUrl, 'Homepage')
  if (input.privacyPolicyUrl !== undefined) payload.policy_uri = optionalUrl(input.privacyPolicyUrl, 'Privacy policy URL')
  await saveClient(payload)
  return presentDeveloperApp(payload)
}

/**
 * Replaces the client secret and returns the new one once.
 */
export async function rotateDeveloperAppSecret (userId, id) {
  const row = await ownedClient(userId, id)
  const secret = randomBase62(32)
  const payload = { ...row.payload, client_secret: secret }
  await saveClient(payload)
  return presentDeveloperApp(payload, secret)
}

/**
 * Deletes an OAuth app and the grants users have given it.
 */
export async function deleteDeveloperApp (userId, id) {
  await ownedClient(userId, id)
  await revokeGrantsForClient(id)
  await new OIDCAdapter('Client').destroy(id)
  return { success: true }
}

/**
 * Lists apps the user has granted access to, one row per client.
 */
export async function listAuthorizedApps (userId) {
  const grants = await bookshelf.knex('oidc_payloads')
    .where({ type: 'Grant' })
    .whereRaw("payload->>'accountId' = ?", [String(userId)])
  const byClient = new Map()
  for (const grant of grants) {
    const payload = grant.payload || {}
    const clientId = payload.clientId
    if (!clientId) continue
    const grantedAt = payload.iat ? new Date(payload.iat * 1000) : null
    const existing = byClient.get(clientId)
    if (!existing || (grantedAt && (!existing.grantedAt || grantedAt > existing.grantedAt))) {
      const scope = payload.openid && payload.openid.scope ? payload.openid.scope.split(' ') : []
      byClient.set(clientId, { clientId, grantedAt, scopes: scope })
    }
  }

  const apps = []
  for (const entry of byClient.values()) {
    const client = await bookshelf.knex('oidc_payloads').where({ id: entry.clientId, type: 'Client' }).first()
    if (!client) continue
    apps.push({
      id: entry.clientId,
      name: client.payload.client_name || client.payload.name || entry.clientId,
      logoUrl: client.payload.logo_uri || null,
      scopes: entry.scopes,
      grantedAt: entry.grantedAt
    })
  }
  apps.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
  return apps
}

/**
 * Revokes the current user's grant to one OAuth app, and the tokens from that grant.
 */
export async function revokeAuthorizedApp (userId, clientId) {
  if (!clientId) throw new GraphQLError('OAuth app not found')
  await revokeGrantsForClient(clientId, userId)
  return { success: true }
}
