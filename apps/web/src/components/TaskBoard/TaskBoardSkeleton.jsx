import React from 'react'
import Skeleton from 'components/Skeleton'

/** How many card placeholders each skeleton column shows, so the board doesn't look uniform. */
const CARDS_PER_COLUMN = [3, 2, 1]

/** A card-shaped placeholder: a title line or two, then the assignee and due date row. */
function CardSkeleton ({ wide }) {
  return (
    <div className='flex flex-col gap-2 p-2.5 rounded-lg bg-card border border-foreground/10'>
      <Skeleton className={wide ? 'h-3 w-[85%]' : 'h-3 w-[60%]'} />
      {wide && <Skeleton className='h-3 w-[45%]' />}
      <div className='flex items-center gap-2 pt-1'>
        <Skeleton className='h-2.5 w-14 rounded-full' />
        <div className='flex-1' />
        <Skeleton className='w-5 h-5 rounded-full' />
      </div>
    </div>
  )
}

/** The board's loading state: the progress row and three columns of cards, shaped like the board. */
export default function TaskBoardSkeleton () {
  return (
    <div data-testid='task-board-skeleton' aria-busy='true' className='flex flex-col flex-1 min-h-0 gap-3'>
      <div className='flex items-center gap-3'>
        <Skeleton className='w-28 h-1.5 rounded-full' />
        <Skeleton className='w-16 h-3' />
        <Skeleton className='ml-auto w-36 h-8 rounded-lg' />
      </div>
      <div className='flex flex-row items-start gap-3 overflow-hidden pb-2'>
        {CARDS_PER_COLUMN.map((cards, column) => (
          <div key={column} className='flex flex-col gap-2 w-[272px] shrink-0 p-2 rounded-xl bg-foreground/5 border border-foreground/10'>
            <div className='flex items-center gap-2 px-1 pt-0.5 pb-1'>
              <Skeleton className='w-2 h-2 rounded-full' />
              <Skeleton className='h-3 w-20' />
              <Skeleton className='h-3 w-4' />
            </div>
            {Array.from({ length: cards }, (_, i) => <CardSkeleton key={i} wide={(i + column) % 2 === 0} />)}
          </div>
        ))}
      </div>
    </div>
  )
}
