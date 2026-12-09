import { spawn, spawnSync } from 'child_process'
import dotenv from 'dotenv'
import net from 'net'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const webRoot = path.resolve(__dirname, '..')
dotenv.config({ path: path.resolve(webRoot, '.env') })
const repoRoot = path.resolve(webRoot, '..', '..')
const backendRoot = path.resolve(repoRoot, 'apps', 'backend')
// OIDC_KEYS etc. for print-e2e-notification-jwt.js (dotenv does not override existing vars)
dotenv.config({ path: path.resolve(backendRoot, '.env') })
const schemaPath = path.resolve(backendRoot, 'migrations', 'schema.sql')

const DEFAULT_E2E_DB = 'hylo_e2e_test'

/**
 * One logical DB name for dropdb/createdb/psql/backend. URL path wins when E2E_DATABASE_URL is set.
 */
function resolveE2eDatabase () {
  const rawUrl = process.env.E2E_DATABASE_URL
  const envDbName = process.env.E2E_DB_NAME

  if (rawUrl) {
    const withScheme =
      rawUrl.startsWith('postgres://') || rawUrl.startsWith('postgresql://')
        ? rawUrl.trim()
        : `postgresql://${rawUrl.trim()}`
    const u = new URL(withScheme)
    const segment = (u.pathname || '/').replace(/^\//, '').split('/')[0] || ''
    let nameFromUrl = segment ? decodeURIComponent(segment) : ''
    if (!nameFromUrl) {
      nameFromUrl = envDbName || DEFAULT_E2E_DB
    }
    if (envDbName && envDbName !== nameFromUrl) {
      throw new Error(
        `[isolated-e2e] E2E_DB_NAME (${envDbName}) must match database in E2E_DATABASE_URL (${nameFromUrl})`
      )
    }
    u.pathname = `/${nameFromUrl}`
    return { e2eDbUrl: u.toString(), e2eDbName: nameFromUrl }
  }

  const e2eDbName = envDbName || DEFAULT_E2E_DB
  const e2eDbUrl = `postgresql://postgres@127.0.0.1:5432/${e2eDbName}`
  return { e2eDbUrl, e2eDbName }
}

const { e2eDbUrl, e2eDbName } = resolveE2eDatabase()

// This runner drops, recreates and seeds the DB, so it must never touch a dev/staging/prod DB.
// No override: any database used by tests must have "test" in its name.
if (!/test/i.test(e2eDbName)) {
  throw new Error(
    `[isolated-e2e] Refusing to use database "${e2eDbName}" for E2E (drop/create/seed): ` +
      `the name must contain "test". Point E2E_DATABASE_URL at a dedicated DB (e.g. .../${DEFAULT_E2E_DB}).`
  )
}

/**
 * dropdb/createdb/psql use PG* env vars, not DATABASE_URL. Derive them so Docker TCP works.
 */
function pgCliEnvFromDatabaseUrl (databaseUrl) {
  const raw = databaseUrl.trim()
  const withScheme =
    raw.startsWith('postgres://') || raw.startsWith('postgresql://')
      ? raw
      : `postgresql://${raw}`
  const u = new URL(withScheme)
  const user = decodeURIComponent(u.username || 'postgres')
  const password = u.password != null && u.password !== ''
    ? decodeURIComponent(u.password)
    : undefined
  const host = u.hostname || '127.0.0.1'
  const port = u.port || '5432'
  const env = {
    PGHOST: host,
    PGPORT: port,
    PGUSER: user,
    // Docker Postgres typically has no TLS; 'prefer' makes libpq try SSL and can confuse tooling
    PGSSLMODE: process.env.PGSSLMODE || 'disable'
  }
  if (password !== undefined) {
    env.PGPASSWORD = password
  }
  return env
}

const pgCliEnv = pgCliEnvFromDatabaseUrl(e2eDbUrl)
/** Default off :3000 so a normal `yarn dev` can stay up while E2E runs */
const e2eWebPort = process.env.E2E_WEB_PORT || '3330'
const e2eSeedProfile = process.env.E2E_SEED_PROFILE || 'e2e'
const keepDb = process.env.E2E_KEEP_DB === '1'
/** Preloaded into the backend and Playwright we start: they exit if this runner dies (even on SIGKILL). */
const watchdogPath = path.resolve(__dirname, 'e2e-runner-watchdog.cjs')

/**
 * Test-only hooks (scripts/__tests__/run-isolated-e2e.test.js): run a fake backend / Playwright
 * script and skip the DB steps, so the process lifecycle can be tested without Postgres or a browser.
 */
const backendScript = process.env.E2E_RUNNER_BACKEND_SCRIPT || 'app.js'
const playwrightScript = process.env.E2E_RUNNER_PLAYWRIGHT_SCRIPT
const skipDb = process.env.E2E_RUNNER_SKIP_DB === '1'

/** Shell-style exit code for a signal name (SIGINT -> 130). */
const signalExitCode = (signal) => 128 + (os.constants.signals[signal] || 0)
/** Set when a signal triggered teardown; that exit code wins over Playwright's. */
let signalCode = null

/**
 * Returns true if something already accepts HTTP on this port (e.g. stale Sails on 3101).
 * A listen-only probe on 127.0.0.1 can miss listeners bound other ways (IPv6 / 0.0.0.0).
 */
async function portAcceptsHttp (port) {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), 800)
  try {
    const r = await fetch(`http://127.0.0.1:${port}/noo/graphql`, {
      method: 'GET',
      signal: ac.signal
    })
    return r.status >= 100 && r.status < 600
  } catch {
    return false
  } finally {
    clearTimeout(t)
  }
}

/**
 * When E2E_BACKEND_PORT is unset, pick the first free port in a range so a leftover
 * Sails process on 3101 does not block the run (EADDRINUSE).
 */
function listenProbePort (port) {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    const onErr = (err) => {
      s.removeAllListeners()
      reject(err)
    }
    s.once('error', onErr)
    s.listen(Number(port), '127.0.0.1', () => {
      s.removeListener('error', onErr)
      s.close(() => resolve())
    })
  })
}

async function resolveBackendPort () {
  const pinned = process.env.E2E_BACKEND_PORT
  if (pinned) {
    const p = Number(pinned)
    if (await portAcceptsHttp(p)) {
      throw new Error(
        `[isolated-e2e] E2E_BACKEND_PORT=${pinned} already responds at /noo/graphql. ` +
          'Stop the other API or unset E2E_BACKEND_PORT to auto-pick a port.'
      )
    }
    return pinned
  }
  const lo = Number(process.env.E2E_BACKEND_PORT_RANGE_LO || '3101')
  const hi = Number(process.env.E2E_BACKEND_PORT_RANGE_HI || '3199')
  for (let p = lo; p <= hi; p++) {
    if (await portAcceptsHttp(p)) {
      console.warn(
        `[isolated-e2e] Port ${p} already responds at /noo/graphql; skipping (foreign or stale API)`
      )
      continue
    }
    try {
      await listenProbePort(p)
      console.log(`[isolated-e2e] Using free API port ${p} (set E2E_BACKEND_PORT to pin)`)
      return String(p)
    } catch {
      // EADDRINUSE or similar — try next
    }
  }
  throw new Error(
    `[isolated-e2e] No free TCP port for API between ${lo} and ${hi}. Free a port or set E2E_BACKEND_PORT.`
  )
}

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    cwd: options.cwd || webRoot,
    env: options.env || process.env
  })

  if (result.status !== 0) {
    process.exit(result.status || 1)
  }
}

const runCapture = (command, args, options = {}) => {
  const result = spawnSync(command, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    cwd: options.cwd || webRoot,
    env: options.env || process.env
  })

  if (result.status !== 0) {
    const stderr = result.stderr ? result.stderr.trim() : ''
    throw new Error(stderr || `${command} ${args.join(' ')} failed`)
  }

  return result.stdout.trim()
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * URL to the `postgres` maintenance DB on the same server as `anyDbUrl` (for admin SQL).
 */
function postgresAdminUrl (anyDbUrl) {
  const raw = anyDbUrl.trim()
  const withScheme =
    raw.startsWith('postgres://') || raw.startsWith('postgresql://')
      ? raw
      : `postgresql://${raw}`
  const u = new URL(withScheme)
  u.pathname = '/postgres'
  return u.toString()
}

/**
 * Disconnect all backends using this database so DROP DATABASE / dropdb can succeed.
 * Needed when a prior Sails run, GUI client, or interrupted E2E left sessions open.
 */
function terminateSessionsToDatabase (dbName, anyDbUrl, pgEnv) {
  const adminUrl = postgresAdminUrl(anyDbUrl)
  const safe = dbName.replace(/'/g, "''")
  const sql = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${safe}' AND pid <> pg_backend_pid();`
  const result = spawnSync('psql', [adminUrl, '-c', sql], {
    cwd: backendRoot,
    env: { ...process.env, ...pgEnv },
    encoding: 'utf8'
  })
  if (result.status !== 0 && result.stderr) {
    console.warn(`[isolated-e2e] pg_terminate_backend (non-fatal): ${result.stderr.trim()}`)
  }
}

/**
 * Polls until `url` returns a non-5xx status, or throws on timeout / optional abort (e.g. child exited).
 */
const waitForBackend = async (url, timeoutMs = 120000, shouldAbort = () => null) => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const abortMsg = shouldAbort()
    if (abortMsg) {
      throw new Error(abortMsg)
    }
    try {
      const response = await fetch(url)
      if (response.status < 500) return
    } catch (e) {
      // keep waiting until timeout
    }
    await sleep(1000)
  }
  throw new Error(`Backend did not become ready: ${url}`)
}

/**
 * Isolated API heap. Playwright fans out many GraphQL requests at one Sails process;
 * without a cap Node dies around the default ~2–4GB and Vite logs ECONNRESET.
 * If NODE_OPTIONS already sets max-old-space-size, leave it alone.
 * @param {string} [existing]
 */
function withBackendHeapLimit (existing) {
  const current = existing || ''
  if (/\bmax-old-space-size\b/.test(current)) return current
  return `${current} --max-old-space-size=8192`.trim()
}

const setupDatabase = (backendEnv) => {
  console.log(`\n[isolated-e2e] Recreating DB ${e2eDbName}`)
  terminateSessionsToDatabase(e2eDbName, e2eDbUrl, pgCliEnv)
  run('dropdb', ['--if-exists', e2eDbName], { cwd: backendRoot, env: backendEnv })
  run('createdb', [e2eDbName], { cwd: backendRoot, env: backendEnv })
  run('psql', [e2eDbUrl, '-f', schemaPath], { cwd: backendRoot, env: backendEnv })

  if (e2eSeedProfile === 'none') {
    console.log('[isolated-e2e] Skipping seed step (E2E_SEED_PROFILE=none)')
  } else if (e2eSeedProfile === 'e2e') {
    console.log('[isolated-e2e] Seeding E2E baseline (single pg connection)')
    run('node', ['scripts/seed-e2e-baseline.js'], { cwd: backendRoot, env: backendEnv })
  } else {
    console.log(`[isolated-e2e] Seeding DB with Knex profile: ${e2eSeedProfile}`)
    const seedEnv = {
      ...backendEnv,
      NODE_ENV: e2eSeedProfile
    }
    run('yarn', ['knex', 'seed:run'], { cwd: backendRoot, env: seedEnv })
  }
}

const runE2E = async () => {
  const e2eBackendPort = await resolveBackendPort()

  const backendEnv = {
    ...process.env,
    ...pgCliEnv,
    DATABASE_URL: e2eDbUrl,
    PORT: e2eBackendPort,
    NODE_ENV: 'development',
    NODE_OPTIONS: withBackendHeapLimit(process.env.NODE_OPTIONS),
    PROTOCOL: 'http',
    DOMAIN: `localhost:${e2eWebPort}`,
    /** Lets decodeHyloJWT accept tokens minted when DOMAIN briefly differs (e.g. :3000 vs E2E web :3330) */
    HYLO_JWT_EXTRA_ISSUERS: ['http://localhost:3000', `http://localhost:${e2eWebPort}`].join(','),
    COOKIE_NAME: process.env.E2E_COOKIE_NAME || `hylo-e2e-${e2eBackendPort}`,
    /** Sails cluster in development can fork workers that fight for the same port (EADDRINUSE). */
    WEB_CONCURRENCY: '1',
    HEROKU_AVAILABLE_PARALLELISM: '1',
    /** Skip Segment (api/services/Analytics.js); isolated API has no SEGMENT_KEY. */
    DISABLE_SEGMENT: '1',
    /**
     * Never send email (#1722): a sendwithus test key in the local .env delivers to the account owner.
     * Email.js skips sending under DISABLE_EMAIL_SENDING; the blank key (dotenv never overrides a set var) is a backstop.
     */
    DISABLE_EMAIL_SENDING: '1',
    SENDWITHUS_KEY: '',
    STRIPE_WEBHOOK_BYPASS_SIGNATURE: 'true',
    /**
     * StripeService loads Stripe at require time; CI has no repo secret by default.
     * Same placeholders as `apps/backend/test/setup/index.js` — E2E does not call live Stripe.
     */
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || 'sk_test_fake_key_for_testing_purposes',
    STRIPE_API_KEY: process.env.STRIPE_API_KEY || 'sk_test_fake_api_key_for_testing_purposes',
    /** authenticated.invite-policy.spec.js needs it on even when a local .env names another environment */
    FEATURE_FLAG_MEMBER_INVITES: process.env.FEATURE_FLAG_MEMBER_INVITES || 'on'
  }

  if (skipDb) {
    console.log('[isolated-e2e] Skipping DB setup (E2E_RUNNER_SKIP_DB=1)')
  } else {
    setupDatabase(backendEnv)
  }

  let e2eNotificationJwt = ''
  if (e2eSeedProfile !== 'none' && !skipDb) {
    try {
      e2eNotificationJwt = runCapture('node', ['scripts/print-e2e-notification-jwt.js'], {
        cwd: backendRoot,
        env: backendEnv
      }).trim()
    } catch (e) {
      console.warn(
        '[isolated-e2e] No notification JWT for E2E (set OIDC_KEYS in env like local backend).',
        e.message
      )
    }
  }

  const playwrightEnv = {
    ...process.env,
    /** Playwright must spawn its own Vite so `/noo` proxy target matches the isolated API port */
    E2E_ISOLATED: '1',
    E2E_WEB_PORT: e2eWebPort,
    E2E_BACKEND_PORT: e2eBackendPort,
    VITE_API_HOST: `http://localhost:${e2eBackendPort}`,
    /** The browser's socket must reach the isolated API too (.env points it at :3001), or no live update ever arrives */
    VITE_SOCKET_HOST: `http://localhost:${e2eBackendPort}`,
    PORT: e2eWebPort,
    /** Pipe `[Hylo GraphQL]` / `[Hylo checkLogin]` from the browser to the test runner terminal */
    E2E_FORWARD_BROWSER_LOGS: process.env.E2E_FORWARD_BROWSER_LOGS || '',
    /** Vite reads VITE_* from the environment; matches the backend's member invites flag */
    VITE_FEATURE_FLAG_MEMBER_INVITES: process.env.VITE_FEATURE_FLAG_MEMBER_INVITES || 'on',
    ...(e2eNotificationJwt ? { E2E_NOTIFICATION_PAGE_JWT: e2eNotificationJwt } : {})
  }

  console.log(
    `[isolated-e2e] Starting backend on port ${e2eBackendPort} (DOMAIN=${backendEnv.DOMAIN}, PROTOCOL=${backendEnv.PROTOCOL})`
  )
  const backend = spawn('node', ['-r', watchdogPath, backendScript], {
    cwd: backendRoot,
    env: { ...backendEnv, E2E_RUNNER_PID: String(process.pid) },
    stdio: 'inherit'
  })
  console.log(`[isolated-e2e] Backend pid ${backend.pid}`)

  let backendClosed = false
  /** @type {number | null | undefined} */
  let backendExitCode
  backend.on('exit', (code, signal) => {
    backendClosed = true
    backendExitCode = code
    if (code !== 0 && code != null) {
      console.error(`[isolated-e2e] Backend exited with code ${code}${signal ? ` (${signal})` : ''}`)
    }
  })

  /** @type {import('child_process').ChildProcess | null} */
  let playwright = null
  let playwrightClosed = false
  let cleanupPromise = null

  /** Idempotent: a signal during Playwright and the normal `finally` share one teardown. */
  const cleanupAsync = () => {
    cleanupPromise = cleanupPromise || teardown()
    return cleanupPromise
  }

  const teardown = async () => {
    if (playwright && !playwrightClosed) {
      // SIGINT, not SIGTERM: Playwright only stops its Vite web server on SIGINT. (A terminal Ctrl-C
      // already reached it via the process group; `kill -TERM/-HUP <runner>` did not.)
      playwright.kill('SIGINT')
      for (let i = 0; i < 100; i++) {
        if (playwrightClosed) break
        await sleep(100)
      }
      if (!playwrightClosed) {
        console.warn('[isolated-e2e] Playwright did not exit after SIGINT; sending SIGKILL')
        playwright.kill('SIGKILL')
      }
    }

    if (!backendClosed) {
      console.log(`[isolated-e2e] Stopping backend (pid ${backend.pid})`)
      backend.kill('SIGTERM')
      for (let i = 0; i < 60; i++) {
        if (backendClosed) break
        await sleep(100)
      }
      if (!backendClosed) {
        console.warn('[isolated-e2e] Isolated API did not exit after SIGTERM; sending SIGKILL')
        backend.kill('SIGKILL')
        await sleep(400)
      }
    }

    if (skipDb) {
      console.log('[isolated-e2e] Skipping DB drop (E2E_RUNNER_SKIP_DB=1)')
    } else if (!keepDb) {
      try {
        console.log(`[isolated-e2e] Dropping DB ${e2eDbName}`)
        terminateSessionsToDatabase(e2eDbName, e2eDbUrl, pgCliEnv)
        runCapture('dropdb', ['--if-exists', e2eDbName], { cwd: backendRoot, env: backendEnv })
      } catch (e) {
        console.warn(`[isolated-e2e] Failed to drop DB ${e2eDbName}: ${e.message}`)
        terminateSessionsToDatabase(e2eDbName, e2eDbUrl, pgCliEnv)
        try {
          runCapture('dropdb', ['--if-exists', e2eDbName], { cwd: backendRoot, env: backendEnv })
        } catch (e2) {
          console.warn(`[isolated-e2e] dropdb retry failed: ${e2.message}`)
        }
      }
    }
  }

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, async () => {
      if (signalCode != null) return
      signalCode = signalExitCode(signal)
      console.log(`[isolated-e2e] Received ${signal}; tearing down`)
      await cleanupAsync()
      process.exit(signalCode)
    })
  }

  try {
    await waitForBackend(
      `http://localhost:${e2eBackendPort}/noo/graphql`,
      240000,
      () => {
        if (!backendClosed) return null
        if (backendExitCode === 0) {
          return 'Backend exited before becoming ready (exit 0). Check logs above.'
        }
        if (backendExitCode != null) {
          return (
            `Backend failed to start (exit ${backendExitCode}). ` +
            'If you saw EADDRINUSE, free the API port or unset E2E_BACKEND_PORT to scan.'
          )
        }
        return 'Backend process ended before becoming ready.'
      }
    )

    console.log(
      `[isolated-e2e] Running Playwright (web http://localhost:${e2eWebPort}, API http://localhost:${e2eBackendPort})`
    )
    const cliArgs = process.argv.slice(2)
    // Async spawn (not spawnSync) so the signal handlers above can run while tests are running.
    // Plain `node` (not `yarn node`) so Playwright is our direct child and the watchdog applies.
    const playwrightArgs = playwrightScript
      ? [playwrightScript, ...cliArgs]
      : ['node_modules/@playwright/test/cli.js', 'test', ...cliArgs]
    playwright = spawn('node', ['-r', watchdogPath, ...playwrightArgs], {
      cwd: webRoot,
      env: { ...playwrightEnv, E2E_RUNNER_PID: String(process.pid), E2E_WATCHDOG_SIGNAL: 'SIGINT' },
      stdio: 'inherit'
    })
    const playwrightExit = await new Promise((resolve) => {
      playwright.on('exit', (code, signal) => {
        playwrightClosed = true
        resolve(code != null ? code : signalExitCode(signal))
      })
      playwright.on('error', (err) => {
        console.error(`[isolated-e2e] Could not start Playwright: ${err.message}`)
        playwrightClosed = true
        resolve(1)
      })
    })
    return playwrightExit
  } finally {
    await cleanupAsync()
  }
}

runE2E()
  .then(code => process.exit(signalCode != null ? signalCode : code))
  .catch(error => {
    console.error(`[isolated-e2e] ${error.message}`)
    process.exit(signalCode != null ? signalCode : 1)
  })
