import React, { useEffect, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Link, useLocation } from 'react-router-dom'
import { Helmet } from 'react-helmet'
import { useTranslation } from 'react-i18next'
import Button from 'components/ui/button'
import useAppearance from 'hooks/useAppearance'
import LocaleDropdown from 'routes/AuthLayoutRouter/components/GlobalNav/LocaleDropdown/LocaleDropdown'
import { describeEmailUnsubscribe, emailUnsubscribe } from 'store/actions/emailUnsubscribe'
import { getAuthorized } from 'store/selectors/getSignupState'
import { getLocaleFromLocalStorage, localeToFlagEmoji } from 'util/locale'

const SETTINGS_PATH = '/my/notifications'
const LOGIN_TO_SETTINGS_PATH = '/login?returnToUrl=' + encodeURIComponent(SETTINGS_PATH)

// What will stop, matching the kinds in the backend's lib/email/unsubscribeKinds.js
function whatStops ({ kind, frequency, groupName }, t) {
  switch (kind) {
    case 'group_digest':
      return groupName && t('You will stop getting email digests and chat emails from {{groupName}}.', { groupName })
    case 'combined_digest':
      return frequency === 'weekly'
        ? t('You will stop getting the weekly digest. This sets every group you get it for to Never.')
        : t('You will stop getting the daily digest. This sets every group you get it for to Never.')
    case 'group_email':
      return groupName && t('You will stop getting emails from {{groupName}}.', { groupName })
    case 'comment_digest':
      return t('You will stop getting emails about comments on posts you follow.')
    case 'message_digest':
      return t('You will stop getting emails about direct messages.')
  }
}

/**
 * Opened from the unsubscribe link in an email, signed in or not. Mail scanners open links too,
 * so nothing changes until the button is pressed.
 */
export default function EmailUnsubscribe () {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const { hash } = useLocation()
  const token = new URLSearchParams(hash.slice(1)).get('token')
  const isAuthorized = useSelector(getAuthorized)
  const { effectiveColorScheme } = useAppearance()
  const locale = getLocaleFromLocalStorage()

  // 'loading' | 'ask' | 'saving' | 'done' | 'noSwitch' | 'invalid' | 'failed'
  const [status, setStatus] = useState(token ? 'loading' : 'invalid')
  const [email, setEmail] = useState({})

  const handleError = error => setStatus(error?.response?.status === 400 ? 'invalid' : 'failed')

  useEffect(() => {
    if (!token) return
    let current = true
    dispatch(describeEmailUnsubscribe(token))
      .then(action => {
        if (action.error) throw action.payload
        if (!current) return
        setEmail(action.payload)
        setStatus(action.payload.kind === 'other' ? 'noSwitch' : 'ask')
      })
      .catch(error => current && handleError(error))
    return () => { current = false }
  }, [token])

  const unsubscribe = () => {
    setStatus('saving')
    dispatch(emailUnsubscribe(token))
      .then(action => {
        if (action.error) throw action.payload
        setStatus('done')
      })
      .catch(handleError)
  }

  const content = {
    loading: { text: t('Loading...') },
    ask: { title: t('Unsubscribe from these emails?'), text: whatStops(email, t) },
    done: { title: t('You are unsubscribed'), text: t('You can turn these emails back on in your notification settings.') },
    noSwitch: { title: t('Choose which emails you get'), text: t('You can turn this kind of email off in your notification settings.') },
    invalid: { title: t('This link has expired or is no longer valid.'), text: t('You can choose which emails you get in your notification settings.') },
    failed: { title: t('Something went wrong. Please try again.') }
  }[status === 'saving' ? 'ask' : status]

  return (
    <div className='flex min-h-screen w-full flex-col bg-midground'>
      <Helmet>
        <title>{t('Unsubscribe')} | Hylo</title>
        <meta name='robots' content='noindex' />
      </Helmet>
      <header className='flex w-full items-center justify-between px-4 py-2'>
        <a href='/' className='flex'>
          {/* my-0: a global stylesheet gives imgs vertical margins */}
          <img
            className='h-10 my-0'
            src={effectiveColorScheme === 'dark' ? '/hylo-logo-light-horizontal.svg' : '/hylo-logo-dark-horizontal.svg'}
            alt={t('Hylo logo')}
          />
        </a>
        <LocaleDropdown renderToggleChildren={<span className='text-foreground'>{t('Locale')}: {locale} {localeToFlagEmoji(locale)}</span>} />
      </header>
      <main className='m-auto w-full max-w-md p-4'>
        <div className='rounded-xl bg-card p-6 text-foreground shadow-lg' data-testid={`email-unsubscribe-${status}`}>
          <div role='status'>
            {content.title && <h1 className='mt-0 mb-2 px-0 text-xl font-bold'>{content.title}</h1>}
            {content.text && <p className='mb-0 break-words'>{content.text}</p>}
          </div>
          {(status === 'ask' || status === 'saving') && (
            <Button variant='secondary' className='mt-4 w-full' onClick={unsubscribe} disabled={status === 'saving'}>
              {t('Unsubscribe')}
            </Button>
          )}
          {status === 'failed' && (
            <Button variant='secondary' className='mt-4 w-full' onClick={() => window.location.reload()}>
              {t('Try Again')}
            </Button>
          )}
          {status !== 'loading' && (
            // !underline: a global rule removes it on touch screens
            <Link to={isAuthorized ? SETTINGS_PATH : LOGIN_TO_SETTINGS_PATH} className='mt-4 block text-center text-sm text-foreground !underline'>
              {isAuthorized ? t('Notification Settings') : t('Log in to change your notification settings')}
            </Link>
          )}
        </div>
      </main>
    </div>
  )
}
