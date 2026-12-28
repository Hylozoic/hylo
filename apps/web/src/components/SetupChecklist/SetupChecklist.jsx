import { CalendarPlus, Check, PenLine, UserPlus, X } from 'lucide-react'
import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { useLocation, useNavigate } from 'react-router-dom'
import { createPostModalUrl } from '@hylo/navigation'
import InviteMembersDialog from 'components/InviteMembersDialog/InviteMembersDialog'
import { toggleNavMenu } from 'routes/AuthLayoutRouter/AuthLayoutRouter.store'
import { CREATE_INVITATIONS } from 'routes/GroupSettings/InviteSettingsTab/InviteSettingsTab.store'
import { updateMembershipSettings } from 'routes/UserSettings/UserSettings.store'
import fetchGroupSetupChecklist from 'store/actions/fetchGroupSetupChecklist'
import { RESP_ADD_MEMBERS, RESP_ADMINISTRATION } from 'store/constants'
import getMyGroupMembership from 'store/selectors/getMyGroupMembership'
import hasResponsibilityForGroup from 'store/selectors/hasResponsibilityForGroup'
import { cn } from 'util/index'
import { inviteAccessFor } from 'util/inviteAccess'
import { setupChecklistItems, setupChecklistPossible } from './setupChecklistState'

const ICONS = {
  invite: UserPlus,
  'welcome-post': PenLine,
  'first-event': CalendarPlus
}

function ChecklistItem ({ item, label, onClick }) {
  const { t } = useTranslation()
  const Icon = item.done ? Check : ICONS[item.id]
  return (
    <button
      type='button'
      onClick={onClick}
      className='w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-foreground hover:bg-foreground/10 transition-colors'
      data-testid={`setup-checklist-${item.id}`}
    >
      <span
        className={cn(
          'w-6 h-6 shrink-0 rounded-full grid place-items-center border-2',
          item.done ? 'bg-selected border-selected text-white' : 'border-foreground/30 text-foreground/60'
        )}
      >
        <Icon className='w-3.5 h-3.5' aria-hidden />
      </span>
      <span className={cn('flex-1 min-w-0', item.done && 'text-foreground/60 line-through')}>{label}</span>
      {item.done && <span className='sr-only'>{t('Done')}</span>}
    </button>
  )
}

/**
 * Card in the group menus that helps the founder of a new group get it going. It goes away once
 * someone else joins or posts, or when the founder closes it; finishing the items doesn't close it.
 */
export default function SetupChecklist ({ group, className }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const location = useLocation()
  const groupId = group?.id
  const membership = useSelector(state => getMyGroupMembership(state, group?.slug))
  const canAdminister = useSelector(state => hasResponsibilityForGroup(state, { responsibility: RESP_ADMINISTRATION, groupId }))
  const canAddMembers = useSelector(state => hasResponsibilityForGroup(state, { responsibility: RESP_ADD_MEMBERS, groupId }))
  const sendingInvitations = useSelector(state => Boolean(state.pending?.[CREATE_INVITATIONS]))
  const possible = setupChecklistPossible({ group, membership, canAdminister })

  // Loaded again on every page change, which includes the composer closing, and after invitations are sent
  useEffect(() => {
    if (!possible || sendingInvitations) return
    Promise.resolve(dispatch(fetchGroupSetupChecklist(groupId))).catch(() => {})
  }, [dispatch, groupId, possible, sendingInvitations, location.pathname, location.search])

  if (!possible || !group.setupChecklist) return null

  const items = setupChecklistItems({
    checklist: group.setupChecklist,
    membership,
    canInvite: Boolean(inviteAccessFor(group, canAddMembers))
  })
  const openComposer = newPostType => {
    dispatch(toggleNavMenu(false))
    navigate(createPostModalUrl(location, { newPostType }))
  }
  const dismiss = () => dispatch(updateMembershipSettings(groupId, { setupChecklistDismissedAt: new Date().toISOString() }))

  const renderItem = item => {
    switch (item.id) {
      case 'invite':
        return (
          <InviteMembersDialog group={group}>
            <ChecklistItem item={item} label={t('Invite people')} />
          </InviteMembersDialog>
        )
      case 'welcome-post':
        return <ChecklistItem item={item} label={t('Write a welcome post')} onClick={() => openComposer('discussion')} />
      case 'first-event':
        return <ChecklistItem item={item} label={t('Add a first event')} onClick={() => openComposer('event')} />
    }
  }

  return (
    <section
      className={cn('rounded-xl border border-foreground/15 bg-card p-3 shadow-sm', className)}
      aria-labelledby='setup-checklist-title'
      data-testid='setup-checklist'
    >
      <div className='flex items-start justify-between gap-2 mb-1'>
        <div className='min-w-0'>
          <h3 id='setup-checklist-title' className='m-0 text-sm font-bold text-foreground'>{t('Get your group started')}</h3>
          <p className='m-0 mt-0.5 text-xs text-foreground/60'>
            {t('{{done}} of {{total}} done', { done: items.filter(item => item.done).length, total: items.length })}
          </p>
        </div>
        <button
          type='button'
          onClick={dismiss}
          aria-label={t('Dismiss setup checklist')}
          className='shrink-0 p-1 rounded-md text-foreground/60 hover:text-foreground hover:bg-foreground/10'
        >
          <X className='w-4 h-4' aria-hidden />
        </button>
      </div>
      <ul className='m-0 p-0 list-none flex flex-col gap-0.5'>
        {/* The invite dialog wraps its trigger in an inline span: stretch it to the row */}
        {items.map(item => <li key={item.id} className='[&>span]:flex'>{renderItem(item)}</li>)}
      </ul>
    </section>
  )
}
