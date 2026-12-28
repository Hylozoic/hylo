import React from 'react'
import { createRoot } from 'react-dom/client'
import 'client/errorReporter'
import { rootDomId } from './client/util'
import Root from 'router/Root'
import './client/websockets.js'
import './css/global/index.scss'
import './i18n.mjs'
import { isSandboxMode } from 'sandbox/isSandbox'
import { handleVitePreloadError } from 'client/chunkReload'
import { captureAcquisitionSource } from 'util/acquisitionSource'

// The boot loading screen's second milestone: the module graph has loaded
window.HyloBootLoader?.milestone?.('modules')

// Reload when Vite fails to fetch a dynamic import (stale chunks after deploy),
// at most once per cooldown so a file that keeps failing can't loop the page
window.addEventListener('vite:preloadError', handleVitePreloadError)

async function boot () {
  // Before React mounts, because routes redirect and drop the query string
  captureAcquisitionSource()

  // Install before React mounts so escape-hatch fetches never hit the real API.
  if (isSandboxMode()) {
    const { installSandboxFetchGuard } = await import('sandbox/guard')
    installSandboxFetchGuard()
  }

  const container = document.getElementById(rootDomId)
  const root = createRoot(container)
  root.render(<Root />)
}

boot()
