import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector } from 'react-redux'
import { useLocation } from 'react-router-dom'
import { X } from 'lucide-react'
import { useCookieConsent } from 'contexts/CookieConsentContext'
import { isSandboxMode } from 'sandbox/isSandbox'
import getMyMemberships from 'store/selectors/getMyMemberships'
import { getSignupComplete } from 'store/selectors/getSignupState'
import { GOOGLE_PLAY_APP_URL, androidIntentUrl, isAndroidBrowser } from 'util/appLinks'
import { cn } from 'util/index'
import { isInviteReturnPath } from 'util/returnToPath'
import isWebView from 'util/webView'

// The e2e auth setups save sessions with this key set (dismissAppInstallPrompt in e2e/helpers/sessionAuth.js)
export const DISMISS_STORAGE_KEY = 'hylo:appInstallPrompt:dismissedAt'

const EXCLUDED_PATHS = [
  // Signup, join, welcome and invitation pages: don't pull people away before they finish
  /^\/(signup|welcome|invite|view|h\/(use-)?invitation)(\/|$)/,
  /^\/groups\/[^/]+\/(spaces\/[^/]+\/)?(join|welcome)(\/|$)/,
  // On phones a message thread fills the whole screen, so the card would cover its composer
  /^\/messages(\/|$)/
]

export function isExcludedPage ({ pathname, search }) {
  return EXCLUDED_PATHS.some(path => path.test(pathname)) || isInviteReturnPath(search)
}

function readDismissed () {
  try {
    return !!window.localStorage.getItem(DISMISS_STORAGE_KEY)
  } catch {
    return false
  }
}

function saveDismissed () {
  try {
    window.localStorage.setItem(DISMISS_STORAGE_KEY, new Date().toISOString())
  } catch {
    // Storage refused: the prompt only stays closed for this visit
  }
}

/**
 * Offers the Hylo app to people using Hylo in an Android browser, until they answer once.
 * (iPhones get Safari's own banner, from a tag added in src/server/groupMetaTags.js.)
 *
 * The card takes its own row under the page instead of floating over it, so it never hides a
 * chat box or a Save button. z-[65] is above the map's post column (60) and below the post
 * composer (70), the navigation drawer and dialogs (100 and up).
 */
export default function AppInstallPrompt ({ pageUrl = window.location.href }) {
  const { t } = useTranslation()
  const location = useLocation()
  const signupComplete = useSelector(getSignupComplete)
  const isMember = useSelector(state => getMyMemberships(state).length > 0)
  const { showPreferencesPanel } = useCookieConsent()
  const [dismissed, setDismissed] = useState(readDismissed)

  const visible = !dismissed &&
    isAndroidBrowser(navigator.userAgent) &&
    !isWebView() &&
    !isSandboxMode() &&
    signupComplete &&
    isMember &&
    !showPreferencesPanel &&
    !isExcludedPage(location)
  if (!visible) return null

  const close = () => {
    saveDismissed()
    setDismissed(true)
  }
  const openUrl = androidIntentUrl(pageUrl)
  const linkClass = 'inline-flex items-center min-h-10 px-3 py-1 rounded-md border-2 text-sm font-bold text-foreground'

  return (
    <div className='AppInstallPrompt relative z-[65] shrink-0 p-2' data-testid='app-install-prompt'>
      <section
        aria-labelledby='app-install-prompt-title'
        className='relative mx-auto max-w-md rounded-xl border-2 border-foreground/10 bg-card shadow-lg p-3 flex items-start gap-3'
      >
        <img src='/hylo-merkaba.png' alt='' className='w-10 h-10 m-0 rounded-lg shrink-0' />
        <div className='flex-1 min-w-0'>
          <h2 id='app-install-prompt-title' className='m-0 pr-8 text-base font-bold text-foreground'>{t('Get the Hylo app')}</h2>
          <p className='mt-0.5 mb-2 pr-8 text-sm text-foreground/70'>{t('See your groups and get notifications on your phone.')}</p>
          <div className='flex flex-wrap gap-2'>
            {openUrl && (
              <a href={openUrl} onClick={close} className={cn(linkClass, 'border-selected bg-selected')}>
                {t('Open in app')}
              </a>
            )}
            <a
              href={GOOGLE_PLAY_APP_URL}
              target='_blank'
              rel='noopener noreferrer'
              onClick={close}
              className={cn(linkClass, 'border-foreground/20')}
            >
              {t('Install')}
            </a>
          </div>
        </div>
        <button
          type='button'
          aria-label={t('Dismiss')}
          onClick={close}
          className='absolute top-0 right-0 p-3 text-foreground/70 hover:text-foreground'
        >
          <X className='w-5 h-5' aria-hidden='true' />
        </button>
      </section>
    </div>
  )
}
