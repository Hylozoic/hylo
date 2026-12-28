import React from 'react'
import { useTranslation } from 'react-i18next'
import AxlAvatar from './AxlAvatar'

/** Axl writing an answer: shown in the thread until the answer is in. */
export default function AxlTyping () {
  const { t } = useTranslation()
  return (
    <div className='flex gap-3 items-center py-2.5' role='status' aria-label={t('Axl is thinking')} data-testid='assistant-typing'>
      <AxlAvatar size={34} />
      <span className='flex gap-1 px-3 py-2.5 rounded-xl bg-card'>
        {[0, 1, 2].map(index => <span key={index} className='w-1.5 h-1.5 rounded-full bg-accent animate-pulse' style={{ animationDelay: `${index * 150}ms` }} />)}
      </span>
    </div>
  )
}
