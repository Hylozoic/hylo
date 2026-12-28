import React, { useState } from 'react'
import { Ban, Flag, LogOut, MoreHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useStore } from 'react-redux'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { messageThreadUrl, newMessageUrl } from '@hylo/navigation'
import FlagContent from 'components/FlagContent/FlagContent'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from 'components/ui/dropdown-menu'
import blockUser from 'store/actions/blockUser'
import fetchThreads from 'store/actions/fetchThreads'
import { AXOLOTL_ID } from 'store/models/Person'
import { cn } from 'util/index'
import { getMostRecentThreadId, leaveMessageThread, moduleSelector, updateMessageText } from './Messages.store'

/**
 * What a person can do about a conversation they are in: block someone in it,
 * report it to Hylo staff, or leave it.
 */
export default function ConversationOptionsMenu ({ threadId, otherParticipants = [], className }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const store = useStore()
  const navigate = useNavigate()
  const [reporting, setReporting] = useState(false)

  const blockable = otherParticipants.filter(person => String(person.id) !== AXOLOTL_ID)

  // The viewer stays in the conversation: leaving it is a separate choice
  const handleBlock = async person => {
    if (!window.confirm(t('blockConfirmMessage'))) return
    const unsentText = moduleSelector(store.getState())?.[threadId]
    try {
      await dispatch(blockUser(person.id))
    } catch {
      toast.error(t('Something went wrong. Please try again.'))
      return
    }
    // Blocking empties the store, including what was typed here
    if (unsentText) dispatch(updateMessageText(threadId, unsentText))
  }

  const goToNextThread = async () => {
    let nextThreadId = getMostRecentThreadId(store.getState(), { excludeId: threadId })
    if (!nextThreadId) {
      // The inbox may not be loaded (on a phone it's in the nav drawer) or be narrowed by a search
      const response = await dispatch(fetchThreads(20, 0)).catch(() => null)
      nextThreadId = response?.payload?.data?.me?.messageThreads?.items?.[0]?.id
    }
    navigate(nextThreadId ? messageThreadUrl(nextThreadId) : newMessageUrl(), { replace: true })
  }

  const handleLeave = async () => {
    if (!window.confirm(t("Leave this conversation? It will be removed from your messages, you won't see anything new in it, and you can't rejoin it."))) return
    try {
      await dispatch(leaveMessageThread(threadId))
    } catch {
      toast.error(t('Something went wrong. Please try again.'))
      return
    }
    await goToNextThread()
  }

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            type='button'
            aria-label={t('Conversation options')}
            title={t('Conversation options')}
            className={cn(
              'flex items-center justify-center w-7 h-7 rounded-lg transition-all scale-100 hover:scale-105',
              'bg-darkening/20 hover:bg-selected/80 text-foreground-muted hover:text-foreground',
              className
            )}
          >
            <MoreHorizontal className='w-4 h-4' />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end' className='min-w-[200px] max-w-[min(320px,calc(100vw-1rem))]'>
          {blockable.map(person => (
            <DropdownMenuItem key={person.id} onSelect={() => handleBlock(person)} className='cursor-pointer'>
              <Ban />
              <span className='min-w-0 break-words'>{t('Block {{name}}', { name: person.name })}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onSelect={() => setReporting(true)} className='cursor-pointer'>
            <Flag />
            {t('Report to Hylo')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={handleLeave} className='cursor-pointer'>
            <LogOut />
            {t('Leave conversation')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {reporting && (
        <FlagContent
          mode='staff'
          staffReport={{ messageThreadId: threadId }}
          staffNote={t('They will also see who is or was in this conversation, but never the messages.')}
          onClose={() => setReporting(false)}
        />
      )}
    </>
  )
}
