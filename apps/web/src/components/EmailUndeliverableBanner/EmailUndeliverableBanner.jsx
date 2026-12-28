import { MailWarning, X } from 'lucide-react'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector } from 'react-redux'
import { Link } from 'react-router-dom'
import getMe from 'store/selectors/getMe'

const dismissedKey = userId => `hylo-email-undeliverable-dismissed-${userId}`

function isDismissed (userId) {
  try {
    return window.sessionStorage.getItem(dismissedKey(userId)) === '1'
  } catch (e) {
    return false
  }
}

/** Shown while email to the person's address bounces. Dismissing it lasts for the tab's session. */
export default function EmailUndeliverableBanner () {
  const { t } = useTranslation()
  const currentUser = useSelector(getMe)
  const [dismissed, setDismissed] = useState(false)

  if (!currentUser?.emailUndeliverable || dismissed || isDismissed(currentUser.id)) return null

  const dismiss = () => {
    setDismissed(true)
    try {
      window.sessionStorage.setItem(dismissedKey(currentUser.id), '1')
    } catch (e) { /* storage unavailable: stays dismissed until reload */ }
  }

  return (
    <div role='status' data-testid='email-undeliverable-banner' className='flex shrink-0 items-center gap-2 border-b border-foreground/10 bg-card px-4 py-2 text-sm text-foreground'>
      <MailWarning className='h-5 w-5 shrink-0 text-accent' aria-hidden='true' />
      <p className='my-0 min-w-0 flex-1'>
        {t("We can't deliver email to your address.")}{' '}
        {/* !underline: a global rule removes it on touch screens */}
        <Link to='/my/account' className='text-foreground !underline'>{t('Check it in your account settings')}</Link>
      </p>
      <button type='button' aria-label={t('Dismiss')} onClick={dismiss} className='shrink-0 rounded-full p-1 opacity-60 hover:opacity-100'>
        <X className='h-4 w-4' />
      </button>
    </div>
  )
}
