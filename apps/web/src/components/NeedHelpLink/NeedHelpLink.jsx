import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from 'util/index'
import { BUILDING_HYLO_ABOUT_PATH } from 'util/support'

/**
 * "Need help?" link for screens without the help menu. A plain anchor, not a
 * router Link: the full page load still works when the app is what broke.
 */
export default function NeedHelpLink ({ className }) {
  const { t } = useTranslation()
  return (
    <p className={cn('m-0 text-center text-sm', className)}>
      <a
        href={BUILDING_HYLO_ABOUT_PATH}
        className='text-foreground/80 underline underline-offset-2 hover:text-foreground'
        data-testid='need-help-link'
      >
        {t('Need help?')}
      </a>
    </p>
  )
}
