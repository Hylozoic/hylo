import React, { useState, useEffect } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { useCookieConsent } from 'contexts/CookieConsentContext'
import Button from 'components/ui/button'
import { Switch } from 'components/ui/switch'
import { cn } from 'util/index'
import { getCookieConsent } from 'util/cookieConsent'

export default function CookiePreferencesPanel () {
  const { t } = useTranslation()
  const { showPreferencesPanel, hidePreferences, updateCookieConsent } = useCookieConsent()
  // Nothing is opted in until the person turns it on
  const [preferences, setPreferences] = useState({
    analytics: false,
    support: false
  })
  // Which explanation is open: 'analytics', 'support' or null
  const [openInfo, setOpenInfo] = useState(null)

  // Sync preferences with cookie when panel is opened
  useEffect(() => {
    if (showPreferencesPanel) {
      const cookie = getCookieConsent()
      if (cookie) {
        setPreferences({
          analytics: cookie.analytics,
          support: cookie.support
        })
      }
    }
  }, [showPreferencesPanel])

  const nothingSelected = !preferences.analytics && !preferences.support

  const toggleInfo = (category) => {
    setOpenInfo(current => current === category ? null : category)
  }

  // With both switches off the main button accepts analytics. Once a switch
  // is turned on it saves exactly what the switches show.
  const handleSave = async () => {
    const settings = nothingSelected
      ? { analytics: true, support: false }
      : preferences
    const success = await updateCookieConsent(settings)
    if (success) {
      hidePreferences()
    }
  }

  const handleRejectNonEssential = async () => {
    const success = await updateCookieConsent({
      analytics: false,
      support: false
    })
    if (success) {
      hidePreferences()
    }
  }

  if (!showPreferencesPanel) {
    return null
  }

  return (
    <div className={cn(
      'fixed z-[1000] bg-background border-foreground/20 shadow-lg',
      'left-0 right-0 bottom-0 w-full rounded-none border-t-2 border-l-0 border-r-0 border-b-0 p-1 pl-2 pr-2',
      'sm:right-6 sm:bottom-6 sm:w-[350px] sm:max-w-full sm:rounded-lg sm:border-2 sm:p-2 sm:left-auto sm:border-t-2 sm:border-l-2 sm:border-r-2 sm:border-b-2'
    )}
    >
      <div className={cn('flex flex-col gap-y-2 w-full')}>
        {/* Header and description */}
        <div className={cn('text-left')}>
          <h2 className={cn('text-sm font-bold mb-1')}>{t('Cookie Preferences')}</h2>
          <p className={cn('text-sm text-muted-foreground')}>{t('The use of the session cookie is essential to Hylo knowing that you are logged in. We also have optional cookies, one for support chat (Intercom) and one for internal analytics (Mixpanel). These optional cookies allow us to more directly help folks on the platform and to also understand where people are getting lost or stuck. Please help us help you by consenting to their use.')}</p>
        </div>

        {/* Switches */}
        <div className={cn('grid grid-cols-2 gap-x-4 pt-0 pb-2 items-center')}>
          {/* Analytics Switch */}
          <div className={cn('flex items-center gap-2')}>
            <Switch
              id='cookie-consent-analytics'
              data-testid='cookie-consent-analytics-switch'
              checked={preferences.analytics}
              onCheckedChange={(checked) => setPreferences(prev => ({ ...prev, analytics: checked }))}
            />
            <label htmlFor='cookie-consent-analytics' className={cn('font-medium text-sm m-0 leading-tight flex-1')}>
              <span>{t('Analytics')}</span>
              <span className={cn('hidden sm:inline')}> ({t('Mixpanel')})</span>
            </label>
            <button
              type='button'
              data-testid='cookie-consent-analytics-info'
              aria-label={t('About analytics cookies')}
              aria-expanded={openInfo === 'analytics'}
              onClick={() => toggleInfo('analytics')}
              className={cn('text-muted-foreground hover:text-foreground transition-colors flex-shrink-0')}
            >
              <InfoIcon />
            </button>
          </div>

          {/* Support Switch */}
          <div className={cn('flex items-center gap-2')}>
            <Switch
              id='cookie-consent-support'
              data-testid='cookie-consent-support-switch'
              checked={preferences.support}
              onCheckedChange={(checked) => setPreferences(prev => ({ ...prev, support: checked }))}
            />
            <label htmlFor='cookie-consent-support' className={cn('font-medium text-sm m-0 leading-tight flex-1')}>
              <span>{t('Support')}</span>
              <span className={cn('hidden sm:inline')}> ({t('Intercom')})</span>
            </label>
            <button
              type='button'
              data-testid='cookie-consent-support-info'
              aria-label={t('About support cookies')}
              aria-expanded={openInfo === 'support'}
              onClick={() => toggleInfo('support')}
              className={cn('text-muted-foreground hover:text-foreground transition-colors flex-shrink-0')}
            >
              <InfoIcon />
            </button>
          </div>
        </div>
        {openInfo === 'analytics' && (
          <p data-testid='cookie-consent-analytics-text' className={cn('text-xs text-muted-foreground')}>
            <Trans i18nKey='cookieConsentAnalyticsInfo'>
              Please help us improve the services we provide to you by opting in to our analytics. <a href='https://hylo.com/privacy' target='_blank' rel='noreferrer' className='underline text-foreground'>Click here</a> to see what data is collected and how it's used.
            </Trans>
          </p>
        )}
        {openInfo === 'support' && (
          <p data-testid='cookie-consent-support-text' className={cn('text-xs text-muted-foreground')}>
            {t('When people on Hylo need help or want to report a bug, they are interacting with a service called Intercom. Intercom stores cookies in your browser to keep track of conversations with us, the development team.')}
          </p>
        )}
        {/* Buttons: both styled the same so neither choice is favored */}
        <div className={cn('flex gap-2 w-full items-center')}>
          <Button
            size='sm'
            data-testid='cookie-consent-reject'
            onClick={handleRejectNonEssential}
            className='w-full max-w-xs mx-auto justify-center'
          >
            {t('Reject Non-Essential')}
          </Button>
          <Button
            size='sm'
            data-testid='cookie-consent-save'
            onClick={handleSave}
            className='w-full max-w-xs mx-auto justify-center'
          >
            {nothingSelected ? t('Accept analytics') : t('Save and Continue')}
          </Button>
        </div>
      </div>
    </div>
  )
}

function InfoIcon () {
  return (
    <svg className={cn('w-4 h-4')} fill='none' stroke='currentColor' viewBox='0 0 24 24' aria-hidden='true'>
      <path strokeLinecap='round' strokeLinejoin='round' strokeWidth={2} d='M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z' />
    </svg>
  )
}
