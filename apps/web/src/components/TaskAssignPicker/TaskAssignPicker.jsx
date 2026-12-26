import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { Check, UserPlus } from 'lucide-react'
import Button from 'components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from 'components/ui/popover'
import RoundImage from 'components/RoundImage'
import { fetchTaskAssignCandidates } from 'store/actions/taskActions'
import { cn } from 'util/index'

const SEARCH_DELAY_MS = 250

/**
 * The Assign button on a task's post: opens a list of the people who can be put on the task
 * (members of its groups), with the current user ("Me") at the top. Choosing someone who isn't
 * on the task assigns them; choosing someone who is takes them off.
 *
 * `trigger` replaces the Assign button (a board card opens it from its own plus or avatars);
 * clicks and presses inside the list then stay inside it, so the card behind doesn't open or drag.
 */
export default function TaskAssignPicker ({ groupIds, members = [], currentUser, onAssign, onUnassign, trigger, align = 'end' }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [candidates, setCandidates] = useState(null)
  const fetchSeq = useRef(0)
  const groupKey = (groupIds || []).join(',')

  useEffect(() => {
    if (!open) return undefined
    const seq = ++fetchSeq.current
    const timer = setTimeout(async () => {
      try {
        const result = await dispatch(fetchTaskAssignCandidates({ groupIds, autocomplete: search.trim() }))
        if (seq === fetchSeq.current) setCandidates(result?.payload?.data?.people?.items || [])
      } catch (e) {
        if (seq === fetchSeq.current) setCandidates([])
      }
    }, search ? SEARCH_DELAY_MS : 0)
    return () => clearTimeout(timer)
  }, [open, search, groupKey, dispatch])

  const assignedIds = useMemo(() => new Set(members.map(m => String(m.id))), [members])

  const people = useMemo(() => {
    const term = search.trim().toLowerCase()
    const me = currentUser && (!term || t('Me').toLowerCase().startsWith(term) || (currentUser.name || '').toLowerCase().includes(term))
      ? [{ id: currentUser.id, name: currentUser.name, avatarUrl: currentUser.avatarUrl, isMe: true }]
      : []
    const others = (candidates || []).filter(p => String(p.id) !== String(currentUser?.id))
    return [...me, ...others]
  }, [candidates, currentUser, search, t])

  const choose = person => {
    setOpen(false)
    setSearch('')
    const isAssigned = assignedIds.has(String(person.id))
    if (isAssigned) onUnassign(person)
    else onAssign(person)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {trigger || (
          <Button data-testid='task-assign-button' variant='outline'>
            <UserPlus className='w-4 h-4' />{t('Assign')}
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align={align}
        arrow={false}
        className='w-72 p-2'
        data-testid='task-assign-picker'
        // React passes events from this portal up to the card it opened from: keep them here
        onClick={trigger ? e => e.stopPropagation() : undefined}
        onMouseDown={trigger ? e => e.stopPropagation() : undefined}
        onPointerDown={trigger ? e => e.stopPropagation() : undefined}
        onTouchStart={trigger ? e => e.stopPropagation() : undefined}
      >
        <input
          autoFocus
          type='text'
          data-testid='task-assign-search'
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={t('Search people...')}
          className='w-full h-9 px-2 mb-1 rounded-md border border-foreground/20 bg-input text-sm text-foreground outline-none focus:border-selected placeholder:text-foreground/50'
        />
        <div className='flex flex-col max-h-72 overflow-y-auto'>
          {people.map(person => {
            const isAssigned = assignedIds.has(String(person.id))
            return (
              <button
                key={person.id}
                type='button'
                data-testid='task-assign-option'
                data-person-id={person.id}
                aria-pressed={isAssigned}
                onClick={() => choose(person)}
                className='flex items-center gap-2 w-full px-2 py-1.5 rounded-md border-none bg-transparent text-left text-sm text-foreground hover:bg-foreground/10 cursor-pointer'
              >
                <RoundImage url={person.avatarUrl} small />
                <span className={cn('flex-1 truncate', person.isMe && 'font-bold')}>
                  {person.isMe ? t('Me') : person.name}
                </span>
                {isAssigned && <Check className='w-4 h-4 text-selected shrink-0' />}
              </button>
            )
          })}
          {candidates === null && <div className='px-2 py-1.5 text-sm text-foreground/60'>{t('Loading...')}</div>}
          {candidates !== null && people.length === 0 && (
            <div className='px-2 py-1.5 text-sm text-foreground/60'>{t('No one found')}</div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
