import React from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { newMessageUrl } from '@hylo/navigation'

/**
 * True when no one but the viewer is left in a loaded conversation: everyone else
 * left it, or is blocked (the server leaves blocked people out of the participants).
 * The server refuses new messages then.
 */
export function isConversationEnded (messageThread, currentUser) {
  const participants = messageThread?.participants || []
  if (!currentUser || participants.length === 0) return false
  return participants.every(person => String(person.id) === String(currentUser.id))
}

/**
 * Shown in place of the composer when no one else is left in the conversation.
 * The text doesn't say why, so it doesn't reveal that someone blocked the viewer.
 */
export default function ConversationEndedNotice () {
  const { t } = useTranslation()

  return (
    <div
      className='mx-auto max-w-[750px] mt-2 rounded-lg border border-foreground/15 bg-darkening/20 px-3 py-2 text-sm text-foreground/80 flex flex-wrap items-center justify-between gap-2'
      data-testid='conversation-ended-notice'
    >
      <span>{t('No one in this conversation can receive your messages anymore.')}</span>
      <Link to={newMessageUrl()} className='font-medium text-foreground !underline'>
        {t('Start a new message')}
      </Link>
    </div>
  )
}
