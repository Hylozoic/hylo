import React, { useCallback, useEffect, useState } from 'react'
import { useDispatch } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import Button from 'components/ui/button'
import { bgImageStyle } from 'util/index'
import { formatLocalizedDate } from 'util/dateFormat'
import { fetchBlockedMembers, unblockMember } from './Members.store'

/**
 * People blocked from rejoining the group, with a way to remove each block.
 * Render it only for people who can remove members. Nothing shows when nobody is blocked.
 * Change refreshKey to load the list again.
 */
export default function BlockedMembers ({ groupId, refreshKey }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const [blockedMembers, setBlockedMembers] = useState([])
  const [unblockingId, setUnblockingId] = useState(null)

  useEffect(() => {
    let cancelled = false
    dispatch(fetchBlockedMembers(groupId)).then(res => {
      if (!cancelled) setBlockedMembers(res?.payload?.data?.group?.blockedMembers || [])
    }).catch(() => {})
    return () => { cancelled = true }
  }, [dispatch, groupId, refreshKey])

  const handleUnblock = useCallback(async (personId) => {
    setUnblockingId(personId)
    try {
      await dispatch(unblockMember(groupId, personId))
      setBlockedMembers(current => current.filter(({ person }) => person.id !== personId))
    } catch (error) {
      toast.error(t('Something went wrong. Please try again.'))
    } finally {
      setUnblockingId(null)
    }
  }, [dispatch, groupId, t])

  if (blockedMembers.length === 0) return null

  return (
    <details className='rounded-xl bg-card p-3 mb-4' data-testid='blocked-members'>
      <summary className='cursor-pointer text-sm font-bold text-foreground'>
        {t('Blocked ({{count}})', { count: blockedMembers.length })}
      </summary>
      <p className='text-xs text-foreground/70 mt-2 mb-1'>
        {t('These people can\'t join this group. Unblocking someone doesn\'t add them back.')}
      </p>
      <ul className='list-none p-0 m-0'>
        {blockedMembers.map(({ id, person, blockedAt, blockedBy }) => (
          <li key={id} className='flex items-center gap-3 py-2 border-t border-foreground/10 first:border-t-0'>
            <span className='w-8 h-8 rounded-full bg-cover bg-center shrink-0' style={bgImageStyle(person.avatarUrl)} />
            <div className='flex-1 min-w-0'>
              <div className='text-sm font-semibold text-foreground truncate'>{person.name}</div>
              <div className='text-xs text-foreground/70'>
                {blockedBy
                  ? t('Blocked by {{name}} on {{date}}', { name: blockedBy.name, date: formatLocalizedDate(blockedAt) })
                  : t('Blocked on {{date}}', { date: formatLocalizedDate(blockedAt) })}
              </div>
            </div>
            <Button
              variant='outline'
              size='sm'
              disabled={unblockingId === person.id}
              aria-label={t('Unblock {{name}}', { name: person.name })}
              onClick={() => handleUnblock(person.id)}
            >
              {t('Unblock')}
            </Button>
          </li>
        ))}
      </ul>
    </details>
  )
}
