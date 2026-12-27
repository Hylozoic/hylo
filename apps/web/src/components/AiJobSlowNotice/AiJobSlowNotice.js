import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from 'util/index'

/**
 * Shown while an AI request is taking longer than usual (see useAiJob's
 * `slow`): it is still running, and its answer will appear when it is ready.
 */
export default function AiJobSlowNotice ({ className }) {
  const { t } = useTranslation()
  return (
    <p className={cn('m-0 text-xs text-foreground/60', className)} role='status' data-testid='ai-job-slow-notice'>
      {t('This is taking longer than expected. The answer will appear here when it is ready.')}
    </p>
  )
}
