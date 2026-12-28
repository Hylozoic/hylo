const oidc_payloads = "oidc_payloads"

// oidc-provider rejects these when they are present but null or empty.
const OPTIONAL_CLIENT_URIS = ["logo_uri", "client_uri", "policy_uri", "tos_uri"]

/**
 * Removes empty optional client URLs so an already-saved app can still sign in.
 */
function omitEmptyClientUris (payload) {
  const next = { ...payload }
  for (const field of OPTIONAL_CLIENT_URIS) {
    if (!next[field]) delete next[field]
  }
  return next
}

const types = [
  "Session",
  "AccessToken",
  "AuthorizationCode",
  "RefreshToken",
  "DeviceCode",
  "ClientCredentials",
  "Client",
  "InitialAccessToken",
  "RegistrationAccessToken",
  "Interaction",
  "ReplayDetection",
  "PushedAuthorizationRequest",
  "Grant",
]

class DbAdapter {
  constructor(name) {
    this.name = name
    this.type = name
    // Note: Removed automatic cleanup from constructor to prevent memory leaks
    // Expired payloads should be cleaned up via a scheduled job or startup script
  }

  async upsert(id, payload, expiresIn) {
    const expires_at = expiresIn
      ? new Date(Date.now() + expiresIn * 1000)
      : undefined
    await bookshelf.knex
      .table(oidc_payloads)
      .insert({
        id,
        type: this.type,
        payload,
        grant_id: payload.grantId,
        user_code: payload.userCode,
        uid: payload.uid,
        expires_at,
      })
      .onConflict(["id", "type"])
      .merge()
  }

  get _table() {
    return bookshelf.knex.table(oidc_payloads).where("type", this.type)
  }

  _rows(obj) {
    return this._table.where(obj)
  }

  _result(r) {
    if (!(r.length > 0)) return undefined
    const payload = this.type === "Client"
      ? omitEmptyClientUris(r[0].payload)
      : { ...r[0].payload }
    if (r[0].consumed_at) payload.consumed = true
    return payload
  }

  _findBy(obj) {
    return this._rows(obj).then(rows => this._result(rows))
  }

  find(id) {
    return this._findBy({ id })
  }

  findByUserCode(user_code) {
    return this._findBy({ user_code })
  }

  findByUid(uid) {
    return this._findBy({ uid })
  }

  destroy(id) {
    return this._rows({ id }).delete()
  }

  revokeByGrantId(grant_id) {
    return this._rows({ grant_id }).delete()
  }

  consume(id) {
    return this._rows({ id }).update({ consumed_at: new Date() })
  }

  // Removes every session, grant and token issued for a user, so no app stays signed in as them
  static revokeForAccount (accountId) {
    return bookshelf.knex
      .table(oidc_payloads)
      .whereRaw("payload->>'accountId' = ?", String(accountId))
      .delete()
  }

  // Static method to clean up expired payloads
  // Should be called periodically by a cron job or at startup
  static async cleanupExpired () {
    const deletedCount = await bookshelf.knex
      .table(oidc_payloads)
      .where('expires_at', '<', new Date())
      .delete()
    return deletedCount
  }
}

module.exports = DbAdapter
