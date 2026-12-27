import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Calendar, Check, MessageCircle, UserPlus } from 'lucide-react'
import RoundImageRow from 'components/RoundImageRow'
import TaskAssignPicker from 'components/TaskAssignPicker'
import { Tooltip, TooltipContent, TooltipTrigger } from 'components/ui/tooltip'
import useTouchLongPress from 'hooks/useTouchLongPress'
import { cn } from 'util/index'
import { dueInfo } from './boardState'

/** Due chip colours (literal class names so Tailwind's scanner picks them up). */
const DUE_TONE = {
  late: 'bg-destructive/15 text-destructive',
  soon: 'bg-accent/15 text-accent',
  normal: 'bg-foreground/10 text-foreground/70'
}

/** How long the "Assign" label stays up after a long press on a touch screen. */
const ASSIGN_TIP_MS = 1500

/**
 * Who is on the task, at the foot of a card: the person-plus on a card nobody is on yet, or the
 * avatars of those on it. Either opens the Assign list (you first, then anyone in the group),
 * without opening the task. The plus's label, "Assign", shows on hover, and on a touch screen on a
 * long press (which doesn't open the list); the avatars' tooltip is the names of those on it.
 */
function CardAssignees ({ task, assignees, assign }) {
  const { t } = useTranslation()
  const [tipOpen, setTipOpen] = useState(false)
  const hideTimer = useRef(null)
  useEffect(() => () => clearTimeout(hideTimer.current), [])

  const { handlers, consumeLongPress } = useTouchLongPress(() => {
    setTipOpen(true)
    clearTimeout(hideTimer.current)
    hideTimer.current = setTimeout(() => setTipOpen(false), ASSIGN_TIP_MS)
  })

  const names = assignees.map(a => a.name).join(', ')
  const pressProps = {
    type: 'button',
    onClick: e => {
      e.stopPropagation()
      // A long press only shows the label: preventDefault keeps the list closed
      if (consumeLongPress()) e.preventDefault()
    },
    ...handlers
  }

  const trigger = assignees.length > 0
    ? (
      <button
        {...pressProps}
        data-testid='task-card-assignees'
        aria-label={t('Who’s on it')}
        className='p-0 border-none bg-transparent rounded-full cursor-pointer'
      >
        <RoundImageRow imageUrls={assignees.map(a => a.avatarUrl)} cap={3} tiny />
      </button>
      )
    : (
      <button
        {...pressProps}
        data-testid='task-card-take'
        aria-label={t('Assign')}
        className='w-5 h-5 shrink-0 rounded-full grid place-items-center p-0 border border-dashed border-foreground/40 bg-transparent text-foreground/60 cursor-pointer hover:border-selected hover:text-selected'
      >
        <UserPlus className='w-3 h-3' strokeWidth={2.5} />
      </button>
      )

  return (
    <Tooltip open={tipOpen} onOpenChange={setTipOpen}>
      <TooltipTrigger asChild>
        <span
          className='ml-auto inline-flex'
          // Not a drag handle: pressing here never picks the card up
          onMouseDown={e => e.stopPropagation()}
          onPointerDown={e => e.stopPropagation()}
          onTouchStart={e => e.stopPropagation()}
        >
          <TaskAssignPicker
            groupIds={assign.groupIds}
            members={assignees}
            currentUser={assign.currentUser}
            onAssign={person => assign.onAssign(task, person)}
            onUnassign={person => assign.onUnassign(task, person)}
            trigger={trigger}
          />
        </span>
      </TooltipTrigger>
      <TooltipContent side='top'>{assignees.length > 0 ? names : t('Assign')}</TooltipContent>
    </Tooltip>
  )
}

/** The card's face, shared by the sortable card and the copy shown under the pointer while dragging. */
export function TaskCardFace ({ task, isDone, onToggleDone, assign, onOpen, className, dragging }) {
  const { t, i18n } = useTranslation()
  const due = dueInfo(task.endTime, { done: isDone, locale: i18n?.language })
  const assignees = task.members?.items || []
  // Signed in, the people on a task can be changed from its card; a done task gets no plus
  const canAssign = !!assign && !dragging
  const showPlus = canAssign && assignees.length === 0 && !isDone
  const hasFooter = due || task.commentsTotal > 0 || assignees.length > 0 || showPlus

  return (
    <div
      data-testid='task-card'
      data-task-title={task.title}
      onClick={onOpen}
      className={cn(
        // No long-press callout on touch screens: pressing and holding a card starts a drag
        'rounded-lg bg-card border border-foreground/10 p-2.5 shadow-sm cursor-grab select-none [-webkit-touch-callout:none] transition-shadow hover:border-foreground/30 hover:shadow-md',
        dragging && 'shadow-xl cursor-grabbing',
        className
      )}
    >
      <div className='flex items-start gap-2'>
        <button
          type='button'
          data-testid='task-card-done-toggle'
          aria-label={isDone ? t('Mark not done') : t('Mark complete')}
          title={isDone ? t('Mark not done') : t('Mark complete')}
          onClick={e => { e.stopPropagation(); onToggleDone && onToggleDone() }}
          onPointerDown={e => e.stopPropagation()}
          className={cn(
            'mt-0.5 w-4 h-4 shrink-0 rounded-full grid place-items-center p-0 cursor-pointer',
            isDone ? 'bg-selected border-none text-white' : 'bg-transparent border border-foreground/40 text-transparent hover:border-selected'
          )}
        >
          <Check className='w-2.5 h-2.5' strokeWidth={3} />
        </button>
        <div className={cn('flex-1 min-w-0 text-sm font-bold leading-snug break-words', isDone ? 'text-foreground/60' : 'text-foreground')}>
          {task.title}
        </div>
      </div>
      {hasFooter && (
        <div className='flex items-center gap-2 mt-2 pl-6'>
          {due && (
            <span className={cn('inline-flex items-center gap-1 h-5 px-1.5 rounded text-[11px] font-bold whitespace-nowrap', DUE_TONE[due.tone])}>
              <Calendar className='w-3 h-3' />
              {due.days === 0 && !isDone ? t('Today') : due.label}
            </span>
          )}
          {task.commentsTotal > 0 && (
            <span className='inline-flex items-center gap-1 text-[11px] font-bold text-foreground/60'>
              <MessageCircle className='w-3 h-3' />{task.commentsTotal}
            </span>
          )}
          {(assignees.length > 0 || showPlus) && (canAssign
            ? <CardAssignees task={task} assignees={assignees} assign={assign} />
            : (
              <span className='ml-auto' title={assignees.map(a => a.name).join(', ')}>
                <RoundImageRow imageUrls={assignees.map(a => a.avatarUrl)} cap={3} tiny />
              </span>
              ))}
        </div>
      )}
    </div>
  )
}

/** A draggable task card in a column. */
export default function TaskCard ({ task, isDone, onToggleDone, assign, onOpen, disabled }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, disabled })
  const style = { transform: CSS.Transform.toString(transform), transition }

  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners} className={cn(isDragging && 'opacity-40')}>
      <TaskCardFace task={task} isDone={isDone} onToggleDone={onToggleDone} assign={assign} onOpen={onOpen} />
    </div>
  )
}
