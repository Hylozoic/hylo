import OIDCAdapter from '../../api/services/oidc/KnexAdapter'
import { API_KEY_PREFIX, normalizeApiToken } from '../../lib/apiTokens'

module.exports = async (req, res, next) => {
  const TOKEN_RE = /^Bearer ([\s\S]+)$/i
  const match = req.headers.authorization && req.headers.authorization.match(TOKEN_RE)
  // AUTH_DEBUG diagnostic: identity the cookie/session middleware resolved BEFORE
  // we (maybe) override it with the Bearer token. Comparing this to the token's
  // accountId reveals stale-cookie hijacking on the GraphQL endpoint.
  const debug = process.env.AUTH_DEBUG
  const cookieUserId = req.session && req.session.userId
  const log = (msg) => debug && sails.log.info(`[auth] ${req.method} ${req.path} ${msg}`)
  if (match) {
    const token = normalizeApiToken(match[1])
    UserSession.keepOutOfCookieSession(req)

    if (token.startsWith(API_KEY_PREFIX)) {
      const apiKey = await ApiKey.findByToken(token)
      const expiresAt = apiKey && new Date(apiKey.get('expires_at'))
      if (!apiKey) {
        log('bearer=apiKey REJECTED unknown')
        return res.status(401).json({ error: 'This API key was not recognized. Copy the full key shown when it was created.' })
      }
      if (apiKey.get('revoked_at')) {
        log(`bearer=apiKey id=${apiKey.id} REVOKED`)
        return res.status(401).json({ error: 'This API key was revoked.' })
      }
      if (!expiresAt || expiresAt <= new Date()) {
        log(`bearer=apiKey id=${apiKey.id} EXPIRED`)
        return res.status(401).json({ error: 'This API key has expired.' })
      }
      if (await ApiKey.consumeRateLimit(apiKey.id)) {
        log(`bearer=apiKey id=${apiKey.id} RATE LIMITED`)
        return res.status(429).json({ error: 'Too many requests' })
      }
      req.session.userId = apiKey.get('user_id')
      req.api_key = { id: apiKey.id, scope: apiKey.get('scope') }
      ApiKey.touchUsage(apiKey, req.ip)
      log(`bearer=apiKey id=${apiKey.id} userId=${apiKey.get('user_id')} cookieUserId=${cookieUserId}`)
      return next()
    }

    // Opaque access token from the Authorization Code flow
    const accessToken = await (new OIDCAdapter('AccessToken')).find(token)
    const expiresAt = accessToken && new Date(accessToken.exp * 1000)

    if (expiresAt && expiresAt > Date.now()) {
      const clientId = accessToken.clientId
      const client = await (new OIDCAdapter('Client')).find(clientId)
      if (!client) {
        log(`bearer=opaque client=${clientId} REJECTED (unknown client)`)
        return res.status(403).json({ error: 'Unauthorized' })
      }

      req.api_client = { id: clientId, name: client.name || client.client_name, scope: accessToken.scope }

      // Log user in using Access Token
      req.session.userId = accessToken.accountId
      log(`bearer=opaque client=${clientId} tokenUserId=${accessToken.accountId} cookieUserId=${cookieUserId}` +
        (cookieUserId && String(cookieUserId) !== String(accessToken.accountId) ? ' ⚠️ TOKEN≠COOKIE (token wins)' : ''))
    } else {
      log(`bearer=opaque INVALID/expired cookieUserId=${cookieUserId} → 401`)
      return res.status(401).json({ error: 'Unauthorized' })
    }
  } else {
    log(`NO bearer; cookieUserId=${cookieUserId} hasCookieHeader=${!!req.headers.cookie}`)
  }

  return next()
}
