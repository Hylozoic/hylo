import express from 'express'
import compression from 'compression'
import cookieParser from 'cookie-parser'
import path from 'path'
import { fileURLToPath } from 'url'
import apiProxy from './apiProxy.js'
import appMiddleware from './appMiddleware.js'
import redirectToApp from './redirectToApp.js'
import { handleStaticPages } from './proxy.js'
import { keepOtherHostsOutOfSearch } from './searchIndexing.js'
import { handleSitemaps } from './sitemapRoute.js'
import { setStaticCacheHeaders } from './staticCache.js'

const port = process.env.PORT || 9001

const startTime = new Date().getTime()

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function startServer () {
  console.log('Starting server...')
  const server = express()
  server.disable('x-powered-by')
  // Framing stays allowed so Hylo can be embedded and log in on other sites.
  // A strict Content-Security-Policy would block the inline boot script in index.html.
  server.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)')
    next()
  })
  server.use(keepOtherHostsOutOfSearch)
  server.use(cookieParser())
  server.use(compression())
  server.use(apiProxy)
  server.use(redirectToApp)
  handleSitemaps(server)
  handleStaticPages(server)
  server.use(express.static(path.join(__dirname, '../../dist'), {
    setHeaders: setStaticCacheHeaders
  }))
  server.use(appMiddleware)

  const listener = server.listen(port, err => {
    if (err) throw err
    const elapsed = new Date().getTime() - startTime
    console.log(`listening on port ${port} after ${elapsed}ms (pid ${process.pid})`)
  })

  function shutdown () {
    const waitForClose = process.env.NODE_ENV === 'production'
      ? listener.close.bind(listener)
      : fn => fn()
    waitForClose(() => {
      console.log(`shutting down (pid ${process.pid})`)
      process.exit()
    })
  }
  process.once('SIGINT', shutdown)
  process.once('SIGUSR2', shutdown) // used by nodemon

  return listener
}

// Call the function to start the server
startServer()

// Export for testing/importing if needed
export { startServer }
