import mixpanel from 'mixpanel-browser'
import { WebViewMessageTypes } from '@hylo/shared'
import React, { useState, useEffect, useCallback } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { connectSocket } from 'client/websockets'
import config, { debugCheckLogin, isProduction, isTest } from 'config/index'
import Loading from 'components/Loading'
import BootstrapShell from 'components/Skeleton/BootstrapShell'
import NavigateWithParams from 'components/NavigateWithParams'
import AuthLayoutRouter from 'routes/AuthLayoutRouter'
import JoinGroup from 'routes/JoinGroup'
import NonAuthLayoutRouter from 'routes/NonAuthLayoutRouter'
import OAuthLayoutRouter from 'routes/OAuth/OAuthLayoutRouter'
import PublicLayoutRouter from 'routes/PublicLayoutRouter'
import PublicGroupDetail from 'routes/PublicLayoutRouter/PublicGroupDetail'
import PublicMemberProfile from 'routes/PublicLayoutRouter/PublicMemberProfile'
import PublicPostDetail from 'routes/PublicLayoutRouter/PublicPostDetail'
import OfferingDetails from 'routes/OfferingDetails/OfferingDetails'
import checkLogin from 'store/actions/checkLogin'
import checkLoginAndBootstrap from 'store/actions/checkLoginAndBootstrap'
import { getAuthorized } from 'store/selectors/getSignupState'
import { getAuthSessionCheckedAt, getAuthSessionUnknown } from 'store/selectors/getAuthSession'
import { hasBootstrapCache, getBootstrapRehydrated } from 'store/selectors/getBootstrap'
import {
  clearMobileWebViewUserLogout,
  isMobileWebViewUserLogoutInProgress,
  sendMessageToWebView
} from 'util/webView'
import { mobileAuthBreadcrumb, mobileAuthReport, mobileAuthStuck, scheduleMobileAuthStuckReports } from 'util/mobileAuthTrace'
import { isSandboxMode } from 'sandbox/isSandbox'

if (!isTest && config.mixpanel.token && !isSandboxMode()) {
  mixpanel.init(config.mixpanel.token, { debug: !isProduction })
}

// In the v2 mobile WebView, a failed auth check is almost always a transient cookie
// desync (e.g. social-login resume), NOT a real logout. Ask native to re-establish
// the session from its token and reload us, retrying a bounded number of times before
// concluding the native session is genuinely gone.
const MOBILE_REAUTH_ATTEMPTS_KEY = 'hyloMobileReauthAttempts'
const MOBILE_RECOVERING_KEY = 'hyloMobileRecovering'
const MAX_MOBILE_REAUTH_ATTEMPTS = 3

function readMobileRecovering () {
  try {
    return window.localStorage?.getItem(MOBILE_RECOVERING_KEY) === '1'
  } catch (e) {
    return false
  }
}

function writeMobileRecovering (recovering) {
  try {
    if (recovering) window.localStorage?.setItem(MOBILE_RECOVERING_KEY, '1')
    else window.localStorage?.removeItem(MOBILE_RECOVERING_KEY)
  } catch (e) { /* storage unavailable */ }
}

function readMobileReauthAttempts () {
  try {
    return parseInt(window.localStorage?.getItem(MOBILE_REAUTH_ATTEMPTS_KEY) || '0', 10) || 0
  } catch (e) {
    return 0
  }
}

function writeMobileReauthAttempts (n) {
  try {
    if (n === 0) window.localStorage?.removeItem(MOBILE_REAUTH_ATTEMPTS_KEY)
    else window.localStorage?.setItem(MOBILE_REAUTH_ATTEMPTS_KEY, String(n))
  } catch (e) { /* storage unavailable — re-auth simply won't be bounded */ }
}

/**
 * During `checkLogin`, avoid BootstrapShell (logged-in nav + feed-shaped skeleton) for URLs
 * that render login, signup, or other non-auth layouts so the flash matches those pages.
 */
export function isNeutralRootSessionLoadingPath (pathname) {
  if (pathname === '/' || pathname === '/login' || pathname === '/reset-password' || pathname === '/notifications') {
    return true
  }
  if (pathname.startsWith('/signup')) return true
  if (pathname === '/public' || pathname.startsWith('/public/')) return true
  if (pathname.startsWith('/post/')) return true
  if (pathname.startsWith('/oauth/')) return true
  if (pathname === '/h/use-invitation' || pathname === '/h/invitation') return true
  if (pathname.includes('/join/') || pathname.startsWith('/invite/') || pathname.startsWith('/view/')) return true
  // Single-segment paths that are not obvious “main app” entry slugs resolve to non-auth (e.g. → /login); avoid auth-shaped skeleton while checkLogin runs
  const oneSeg = pathname.match(/^\/([^/]+)$/)
  if (oneSeg) {
    const slug = oneSeg[1]
    const mainAppRootSlugs = new Set(['groups', 'all', 'my', 'members', 'post', 'public', 'oauth', 'h'])
    if (!mainAppRootSlugs.has(slug)) return true
  }
  return false
}

export default function RootRouter () {
  const dispatch = useDispatch()
  const isAuthorized = useSelector(getAuthorized)
  const isAuthSessionUnknown = useSelector(getAuthSessionUnknown)
  const bootstrapCache = useSelector(hasBootstrapCache)
  const bootstrapRehydrated = useSelector(getBootstrapRehydrated)
  const authCheckedAt = useSelector(getAuthSessionCheckedAt)
  const [mobileRecovering, setMobileRecovering] = useState(
    () => typeof window !== 'undefined' && window.HyloMobileV2 && readMobileRecovering()
  )
  const navigate = useNavigate()
  const { pathname } = useLocation()

  // This should be the only place we check for a session from the API on cold boot.
  // WebView SESSION_READY retries use light checkLogin only (no full MeQuery).
  const runCheckLogin = useCallback(async ({ combinedBootstrap = false } = {}) => {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    mobileAuthBreadcrumb('checkLogin start', { pathname: typeof window !== 'undefined' ? window.location.pathname : '', combinedBootstrap })
    try {
      const action = await dispatch(combinedBootstrap ? checkLoginAndBootstrap() : checkLogin())
      const me = action?.payload?.data?.me
      const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
      mobileAuthBreadcrumb('checkLogin done', { ms, hasMe: !!me, error: !!action?.error })
      if (window.HyloMobileV2 && !me && !action?.error) {
        mobileAuthReport('WebView auth: checkLogin returned no me', {
          ms,
          pathname: typeof window !== 'undefined' ? window.location.pathname : ''
        })
      }
      if (debugCheckLogin) {
        console.info('[Hylo checkLogin]', `${ms}ms`, {
          hasMe: !!me,
          pathname: typeof window !== 'undefined' ? window.location.pathname : ''
        })
      }
    } catch (err) {
      const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
      mobileAuthBreadcrumb('checkLogin threw', { ms, message: err?.message || String(err) })
      if (debugCheckLogin) {
        console.info('[Hylo checkLogin]', `${ms}ms`, 'error', err?.message || err, {
          pathname: typeof window !== 'undefined' ? window.location.pathname : ''
        })
      }
    }
  }, [dispatch])

  useEffect(() => {
    runCheckLogin({ combinedBootstrap: true })

    // For navigation to work from notifactions in the electron app
    if (window.electron && window.electron.onNavigateTo) {
      window.electron.onNavigateTo((url) => {
        // Optionally, strip the host if present
        // For example, if url is '/groups/123', just navigate(url)
        // If url is 'https://hylo.com/groups/123', extract the path
        let path = url
        try {
          const u = new URL(url)
          path = u.pathname + u.search + u.hash
        } catch (e) {
          // url is likely already a path
        }
        navigate(path)
      })
    }
    // Mount-only: `navigate` is intentionally omitted. In the non-data router this app
    // uses, `useNavigate()` returns a new identity on every route change, so including it
    // here would re-run `checkLogin` on every in-app navigation — flashing the root spinner
    // and remounting AuthLayoutRouter (its bootstrap skeleton) on each transition.
  }, [runCheckLogin])

  // Native re-minted the session cookie — re-run checkLogin without a full page reload.
  useEffect(() => {
    if (!window.HyloMobileV2) return

    const handleNativeMessage = (event) => {
      try {
        const payload = JSON.parse(event.data)
        if (payload?.type !== WebViewMessageTypes.SESSION_READY) return
        mobileAuthBreadcrumb('SESSION_READY from native')
        mobileAuthReport('WebView auth: SESSION_READY from native')
        runCheckLogin()
      } catch (e) { /* non-JSON postMessage */ }
    }

    window.addEventListener('message', handleNativeMessage, true)
    return () => window.removeEventListener('message', handleNativeMessage, true)
  }, [runCheckLogin])

  // Mobile WebView re-auth handshake. Once checkLogin has resolved:
  // - authorized → reset counters and open the socket.
  // - unauthorized → ask native to re-mint the session (VERIFY_AUTH). Native syncs
  //   cookies and posts SESSION_READY so we can retry in place. After MAX failures,
  //   send LOGOUT so native shows its login UI.
  // Keyed on authCheckedAt so it re-runs after every checkLogin, including a retry that
  // comes back anonymous again: isAuthSessionUnknown/isAuthorized don't change then, and
  // Android's WebView doesn't reload on SESSION_READY (same URL), so without it the
  // retry was never counted and the app sat on the spinner forever (#1711).
  useEffect(() => {
    if (isAuthSessionUnknown) return
    if (!window.HyloMobileV2) return
    if (isMobileWebViewUserLogoutInProgress()) return

    if (isAuthorized) {
      clearMobileWebViewUserLogout()
      writeMobileReauthAttempts(0)
      writeMobileRecovering(false)
      setMobileRecovering(false)
      mobileAuthBreadcrumb('authorized — AUTH_SUCCESS to native')
      sendMessageToWebView(WebViewMessageTypes.AUTH_SUCCESS)
      connectSocket()
      return
    }

    writeMobileRecovering(true)
    setMobileRecovering(true)
    const attempts = readMobileReauthAttempts()
    if (attempts >= MAX_MOBILE_REAUTH_ATTEMPTS) {
      mobileAuthStuck('WebView auth: max VERIFY_AUTH attempts', { attempts })
      writeMobileReauthAttempts(0)
      writeMobileRecovering(false)
      setMobileRecovering(false)
      sendMessageToWebView(WebViewMessageTypes.LOGOUT)
      return
    }
    writeMobileReauthAttempts(attempts + 1)
    mobileAuthBreadcrumb('unauthorized — VERIFY_AUTH to native', { attempt: attempts + 1 })
    mobileAuthReport('WebView auth: VERIFY_AUTH sent to native', { attempt: attempts + 1 })
    sendMessageToWebView(WebViewMessageTypes.VERIFY_AUTH)
  }, [isAuthSessionUnknown, isAuthorized, authCheckedAt])

  // Periodic Sentry reports while auth is stuck (breadcrumbs only ship with an event).
  useEffect(() => {
    if (!window.HyloMobileV2) return

    const isStuck = () =>
      isAuthSessionUnknown || mobileRecovering || !isAuthorized

    const report = () => {
      if (!isStuck()) return
      mobileAuthReport('WebView auth still loading (RootRouter)', {
        isAuthSessionUnknown,
        mobileRecovering,
        isAuthorized,
        bootstrapCache,
        bootstrapRehydrated,
        showOptimisticAuthShell:
          isAuthSessionUnknown && bootstrapCache && bootstrapRehydrated && !mobileRecovering,
        pathname,
        reauthAttempts: readMobileReauthAttempts()
      })
    }

    return scheduleMobileAuthStuckReports(isStuck, report)
  }, [
    isAuthSessionUnknown,
    isAuthorized,
    mobileRecovering,
    bootstrapCache,
    bootstrapRehydrated,
    pathname
  ])

  const showOptimisticAuthShell =
    isAuthSessionUnknown &&
    bootstrapCache &&
    bootstrapRehydrated &&
    !mobileRecovering

  // Boot loading screen milestones (the loader lives in index.html so it can
  // start before React mounts): React has mounted, then the session is known —
  // at which point the view below starts rendering and the loader fades out.
  useEffect(() => {
    window.HyloBootLoader?.milestone?.('react')
  }, [])

  const bootDone = !isAuthSessionUnknown && !mobileRecovering
  useEffect(() => {
    if (bootDone) window.HyloBootLoader?.ready()
  }, [bootDone])

  if (isMobileWebViewUserLogoutInProgress()) {
    return <Loading type='fullscreen' />
  }

  if (showOptimisticAuthShell) {
    return (
      <Routes>
        <Route path='/oauth/*' element={<OAuthLayoutRouter />} />
        <Route path='*' element={<AuthLayoutRouter />} />
      </Routes>
    )
  }

  if (isAuthSessionUnknown || mobileRecovering) {
    if (window.HyloMobileV2 || isNeutralRootSessionLoadingPath(pathname)) {
      return <Loading type='fullscreen' />
    }
    return <BootstrapShell />
  }

  if (isAuthorized || isSandboxMode()) {
    return (
      <Routes>
        {/* If authenticated we still need to do oauth stuff when requested */}
        <Route path='/oauth/*' element={<OAuthLayoutRouter />} />
        <Route path='*' element={<AuthLayoutRouter />} />
      </Routes>
    )
  }
  // In the v2 mobile WebView, native owns auth (token-based) and is the source of truth.
  // Stay on a single fullscreen spinner during cookie recovery instead of flashing the page.
  if (!isAuthorized && window.HyloMobileV2) {
    return <Loading type='fullscreen' />
  }

  if (!isAuthorized) {
    return (
      <>
        <Routes>
          <Route path='/' element={<Navigate to='/login' replace />} />

          <Route
            path='/public/*'
            element={<PublicLayoutRouter />}
          />

          <Route path='/oauth/*' element={<OAuthLayoutRouter />} />

          <Route path='/post/:postId/*' element={<PublicPostDetail />} />

          {/* Redirect all other post routes to /post/:postId */}
          <Route path='/all/topics/:topicName/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/all/members/:personId/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/all/:view/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/all/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/public/topics/:topicName/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/public/:view/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/public/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/my/:view/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/members/:personId/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/groups/:groupSlug/custom/:customViewId/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/groups/:groupSlug/members/:personId/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/groups/:groupSlug/topics/:topicName/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/groups/:groupSlug/:view/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/groups/:groupSlug/chat/:topicName/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />
          <Route path='/groups/:groupSlug/post/:postId' element={<NavigateWithParams to={params => `/post/${params.postId}`} replace />} />

          <Route path='/members/:personId/*' element={<PublicMemberProfile />} />
          <Route path='/all/members/:personId/*' element={<PublicMemberProfile />} />

          {/* XXX: sending join page directly to JoinGroup, before all other group pages go to the public group detail */}
          <Route path='/groups/:groupSlug/join/:accessCode/*' element={<JoinGroup />} />
          <Route path='/invite/:accessCode/*' element={<JoinGroup />} />
          <Route path='/view/:accessCode/*' element={<JoinGroup />} />
          {/* Must be before `/groups/:groupSlug/*` → PublicGroupDetail so offering URLs resolve here */}
          <Route path='/groups/:groupSlug/offerings/:offeringId' element={<OfferingDetails />} />
          <Route path='/groups/:groupSlug/*' element={<PublicGroupDetail />} />

          <Route path='*' element={<NonAuthLayoutRouter />} />
        </Routes>
      </>
    )
  }
}
