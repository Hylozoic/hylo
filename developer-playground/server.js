import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import session from 'express-session'

const root = path.dirname(fileURLToPath(import.meta.url))
const SCOPE = 'openid profile email offline_access'

loadEnv(path.join(root, '.env'))

const port = Number(process.env.PORT) || 4000

/**
 * Reads KEY=VALUE lines from a local env file without overriding existing variables.
 */
function loadEnv (file) {
  if (!fs.existsSync(file)) return
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const separator = trimmed.indexOf('=')
    if (separator === -1) continue
    const key = trimmed.slice(0, separator).trim()
    const value = trimmed.slice(separator + 1).trim().replace(/^['"]|['"]$/g, '')
    if (key && process.env[key] == null) process.env[key] = value
  }
}

/**
 * Turns a pasted API key into the hylo_pat_ value. Drops a Bearer prefix, quotes, and line breaks.
 */
function normalizeApiKey (raw) {
  let token = String(raw || '').trim().replace(/^(?:bearer\s+)+/i, '')
  token = token.replace(/^['"]+|['"]+$/g, '').replace(/\s+/g, '')
  if (token.startsWith('hylo_pat_')) token = token.replace(/\\+$/g, '')
  return token
}

/**
 * Hylo origin that serves /noo/oauth and /noo/graphql, with no trailing slash.
 */
function hyloOrigin () {
  return (process.env.HYLO_ORIGIN || 'http://localhost:3001').replace(/\/$/, '')
}

/**
 * Redirect URL that must be registered on the OAuth app.
 */
function redirectUri () {
  return `http://localhost:${port}/api/oauth/callback`
}

/**
 * Returns the playground session object, creating it on first use.
 */
function playground (req) {
  if (!req.session.playground) {
    req.session.playground = {
      clientId: '',
      clientSecret: '',
      accessToken: '',
      refreshToken: '',
      expiresAt: 0,
      scope: '',
      apiKey: '',
      mode: null,
      pending: null
    }
  }
  return req.session.playground
}

/**
 * Public session view. Never includes the client secret, API key, or tokens.
 */
function publicStatus (req) {
  const current = playground(req)
  return {
    hyloOrigin: hyloOrigin(),
    redirectUri: redirectUri(),
    mode: current.mode,
    oauth: {
      configured: Boolean(current.clientId && current.clientSecret),
      clientId: current.clientId || '',
      signedIn: Boolean(current.accessToken),
      expiresAt: current.expiresAt || null,
      scope: current.scope || '',
      hasRefreshToken: Boolean(current.refreshToken)
    },
    apiKey: {
      set: Boolean(current.apiKey),
      lastFour: current.apiKey ? current.apiKey.slice(-4) : ''
    }
  }
}

/**
 * Sends a JSON error and stops the request.
 */
function sendError (res, status, message) {
  res.status(status).json({ error: message })
}

/**
 * Persists the session before redirecting, so the PKCE verifier survives the round trip.
 */
function saveAndRedirect (req, res, url) {
  req.session.save(() => res.redirect(url))
}

/**
 * Sends the browser back to the app with an error message in the query string.
 */
function redirectError (req, res, message) {
  saveAndRedirect(req, res, `/?error=${encodeURIComponent(message)}`)
}

/**
 * Builds a PKCE verifier, its S256 challenge, and a state value.
 */
function createPkce () {
  const verifier = crypto.randomBytes(32).toString('base64url')
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
  const state = crypto.randomBytes(16).toString('base64url')
  return { verifier, challenge, state }
}

/**
 * Posts a grant to Hylo's token endpoint. The client secret stays in this process.
 */
async function requestToken (params) {
  let response
  try {
    response = await fetch(new URL('/noo/oauth/token', hyloOrigin()), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: new URLSearchParams(params)
    })
  } catch (error) {
    const wrapped = new Error(`Could not reach Hylo at ${hyloOrigin()}`)
    wrapped.status = 502
    throw wrapped
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const wrapped = new Error(data.error_description || data.error || `Token request failed (${response.status})`)
    wrapped.status = response.status
    throw wrapped
  }
  return data
}

/**
 * Stores an access token from the authorization-code or refresh grant.
 */
function storeTokens (current, data) {
  current.accessToken = data.access_token || ''
  if (data.refresh_token) current.refreshToken = data.refresh_token
  current.expiresAt = Date.now() + (Number(data.expires_in) || 3600) * 1000
  current.scope = data.scope || current.scope || ''
  current.pending = null
}

/**
 * Clears the OAuth login and leaves the saved client id and secret in place.
 */
function clearOauthLogin (current) {
  current.accessToken = ''
  current.refreshToken = ''
  current.expiresAt = 0
  current.scope = ''
  current.pending = null
  if (current.mode === 'oauth') current.mode = current.apiKey ? 'apiKey' : null
}

/**
 * Exchanges the refresh token for a new access token.
 */
async function refreshTokens (req) {
  const current = playground(req)
  if (!current.refreshToken || !current.clientId || !current.clientSecret) {
    const error = new Error('Sign in with Hylo first')
    error.status = 401
    throw error
  }
  try {
    const data = await requestToken({
      grant_type: 'refresh_token',
      refresh_token: current.refreshToken,
      client_id: current.clientId,
      client_secret: current.clientSecret
    })
    storeTokens(current, data)
  } catch (error) {
    clearOauthLogin(current)
    await saveSession(req)
    throw error
  }
  await saveSession(req)
}

/**
 * Refreshes the access token when it is missing or about to expire.
 */
async function ensureFresh (req) {
  const current = playground(req)
  if (!current.accessToken || !current.refreshToken) return
  if (current.expiresAt && current.expiresAt > Date.now() + 30000) return
  await refreshTokens(req)
}

/**
 * Writes the session and resolves when Express has stored it.
 */
function saveSession (req) {
  return new Promise((resolve, reject) => {
    req.session.save(error => error ? reject(error) : resolve())
  })
}

/**
 * Returns the bearer token for the active mode.
 */
async function bearerForGraphql (req) {
  const current = playground(req)
  if (current.mode === 'apiKey') {
    if (!current.apiKey) {
      const error = new Error('Save an API key first')
      error.status = 401
      throw error
    }
    return normalizeApiKey(current.apiKey)
  }
  if (current.mode !== 'oauth') {
    const error = new Error('Sign in with Hylo or save an API key first')
    error.status = 401
    throw error
  }
  await ensureFresh(req)
  if (!playground(req).accessToken) {
    const error = new Error('Sign in with Hylo first')
    error.status = 401
    throw error
  }
  return playground(req).accessToken
}

/**
 * Reads an upstream body as JSON when it can, otherwise as text.
 */
async function readBody (response) {
  const text = await response.text()
  try {
    return JSON.parse(text)
  } catch {
    return { error: text }
  }
}

/**
 * Starts the playground server and, in development, the Vite middleware.
 */
async function main () {
  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '1mb' }))
  app.use(express.urlencoded({ extended: false }))
  app.use(session({
    name: 'playground.sid',
    secret: process.env.SESSION_SECRET || 'developer-playground',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 12 * 60 * 60 * 1000
    }
  }))

  app.get('/api/status', (req, res) => {
    res.json(publicStatus(req))
  })

  app.post('/api/oauth/app', async (req, res) => {
    const current = playground(req)
    const clientId = String(req.body?.clientId || '').trim()
    const clientSecret = String(req.body?.clientSecret || '').trim()
    if (!clientId) return sendError(res, 400, 'Enter a client id')
    const sameApp = clientId === current.clientId && current.clientSecret
    if (!clientSecret && !sameApp) return sendError(res, 400, 'Enter the client secret')
    if (clientId !== current.clientId) clearOauthLogin(current)
    current.clientId = clientId
    if (clientSecret) current.clientSecret = clientSecret
    await saveSession(req)
    res.json(publicStatus(req))
  })

  app.get('/api/oauth/start', (req, res) => {
    const current = playground(req)
    if (!current.clientId || !current.clientSecret) {
      return redirectError(req, res, 'Save a client id and client secret first')
    }
    const pkce = createPkce()
    current.pending = { state: pkce.state, verifier: pkce.verifier }
    const url = new URL('/noo/oauth/auth', hyloOrigin())
    url.searchParams.set('client_id', current.clientId)
    url.searchParams.set('redirect_uri', redirectUri())
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('scope', SCOPE)
    url.searchParams.set('state', pkce.state)
    url.searchParams.set('code_challenge', pkce.challenge)
    url.searchParams.set('code_challenge_method', 'S256')
    saveAndRedirect(req, res, url.toString())
  })

  app.get('/api/oauth/callback', async (req, res) => {
    const current = playground(req)
    const pending = current.pending
    const state = typeof req.query.state === 'string' ? req.query.state : ''
    if (!pending || !state || state !== pending.state) {
      current.pending = null
      return redirectError(req, res, 'Sign-in state did not match. Try again.')
    }
    if (req.query.error) {
      current.pending = null
      const message = String(req.query.error_description || req.query.error)
      return redirectError(req, res, message)
    }
    const code = typeof req.query.code === 'string' ? req.query.code : ''
    if (!code) {
      current.pending = null
      return redirectError(req, res, 'Hylo did not return an authorization code')
    }
    try {
      const data = await requestToken({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri(),
        client_id: current.clientId,
        client_secret: current.clientSecret,
        code_verifier: pending.verifier
      })
      storeTokens(current, data)
      current.mode = 'oauth'
      await saveSession(req)
      res.redirect('/')
    } catch (error) {
      current.pending = null
      redirectError(req, res, error.message || 'Token exchange failed')
    }
  })

  app.post('/api/oauth/refresh', async (req, res) => {
    try {
      await refreshTokens(req)
      res.json(publicStatus(req))
    } catch (error) {
      await saveSession(req)
      sendError(res, error.status || 502, error.message || 'Refresh failed')
    }
  })

  app.post('/api/oauth/sign-out', async (req, res) => {
    clearOauthLogin(playground(req))
    await saveSession(req)
    res.json(publicStatus(req))
  })

  app.get('/api/userinfo', async (req, res) => {
    try {
      await ensureFresh(req)
      const current = playground(req)
      if (!current.accessToken) return sendError(res, 401, 'Sign in with Hylo first')
      const response = await fetch(new URL('/noo/oauth/me', hyloOrigin()), {
        headers: { Authorization: `Bearer ${current.accessToken}`, Accept: 'application/json' }
      })
      res.status(response.status).json(await readBody(response))
    } catch (error) {
      sendError(res, error.status || 502, error.message || 'Userinfo failed')
    }
  })

  app.post('/api/api-key', async (req, res) => {
  const apiKey = normalizeApiKey(req.body?.apiKey)
  if (!apiKey.startsWith('hylo_pat_')) return sendError(res, 400, 'Paste the full key. It starts with hylo_pat_.')
    const current = playground(req)
    current.apiKey = apiKey
    current.mode = 'apiKey'
    await saveSession(req)
    res.json(publicStatus(req))
  })

  app.post('/api/api-key/clear', async (req, res) => {
    const current = playground(req)
    current.apiKey = ''
    if (current.mode === 'apiKey') current.mode = current.accessToken ? 'oauth' : null
    await saveSession(req)
    res.json(publicStatus(req))
  })

  app.post('/api/mode', async (req, res) => {
    const current = playground(req)
    const mode = req.body?.mode
    if (mode === 'oauth') {
      if (!current.accessToken) return sendError(res, 400, 'Sign in with Hylo first')
      current.mode = 'oauth'
    } else if (mode === 'apiKey') {
      if (!current.apiKey) return sendError(res, 400, 'Save an API key first')
      current.mode = 'apiKey'
    } else {
      return sendError(res, 400, 'Choose oauth or apiKey')
    }
    await saveSession(req)
    res.json(publicStatus(req))
  })

  app.post('/api/graphql', async (req, res) => {
    const query = req.body?.query
    if (!query || typeof query !== 'string') return sendError(res, 400, 'Enter a GraphQL query')
    try {
      const token = await bearerForGraphql(req)
      let response
      try {
        response = await fetch(new URL('/noo/graphql', hyloOrigin()), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            query,
            variables: req.body.variables || undefined
          })
        })
      } catch (error) {
        return sendError(res, 502, `Could not reach Hylo at ${hyloOrigin()}`)
      }
      res.status(response.status).json(await readBody(response))
    } catch (error) {
      sendError(res, error.status || 502, error.message || 'GraphQL request failed')
    }
  })

  if (process.env.NODE_ENV === 'production') {
    const dist = path.join(root, 'dist')
    app.use(express.static(dist))
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) return next()
      res.sendFile(path.join(dist, 'index.html'))
    })
  } else {
    const { createServer } = await import('vite')
    const vite = await createServer({
      root,
      server: { middlewareMode: true },
      appType: 'spa'
    })
    app.use(vite.middlewares)
  }

  app.listen(port, () => {
    console.log(`Developer playground at http://localhost:${port}`)
    console.log(`Register this redirect URL: ${redirectUri()}`)
    console.log(`Hylo origin: ${hyloOrigin()}`)
  })
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
