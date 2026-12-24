import { TextHelpers } from '@hylo/shared'
import { CircleCheckBig, Pin } from 'lucide-react'
import React from 'react'
import { useTranslation } from 'react-i18next'

import EventTimeDisplay from 'components/EventTimeDisplay/EventTimeDisplay'
import Icon from 'components/Icon'
import useCurrentPinnableView from 'hooks/useCurrentPinnableView'
import useViewPostDetails from 'hooks/useViewPostDetails'
import childGroupLabel from 'util/childGroupLabel'
import { cn } from 'util/index'

/**
 * Translated label for a post type. Literal t() calls keep the keys visible to i18next-extract.
 * @param {Function} t
 * @param {string} type
 * @returns {string}
 */
export function postTypeLabel (t, type) {
  const labels = {
    action: t('Action'),
    chat: t('Chat'),
    discussion: t('Discussion'),
    event: t('Event'),
    offer: t('Offer'),
    project: t('Project'),
    proposal: t('Proposal'),
    request: t('Request'),
    resource: t('Resource'),
    submission: t('Submission'),
    task: t('Task')
  }
  return labels[type] || (type.charAt(0).toUpperCase() + type.slice(1))
}

/**
 * Gmail-style post list row. The layout follows the row's own width (a container query, `cq-wide:`),
 * not the window's, since the stream column can be narrow on a wide window with the sidebars open.
 * Wide row (26rem and up), 3 columns:
 *   Column 1: Creator name + post type
 *   Column 2: Title + comments pill, then truncated details
 *   Column 3: Timestamp
 * Narrow row (phones), stacked so the title gets the full width:
 *   Row 1: Title (up to 2 lines) + timestamp
 *   Row 2: Creator name, post type and comment count, in small muted text
 *   Row 3: Details
 */
const PostListRow = (props) => {
  const {
    childPost,
    currentGroupId,
    post,
    expanded
  } = props

  const {
    title,
    details,
    creator,
    createdTimestamp,
    commentsTotal
  } = post

  const { t } = useTranslation()
  const viewPostDetails = useViewPostDetails()
  const pinnableView = useCurrentPinnableView()
  const pinnedInView = (pinnableView?.pinnedPostIds || []).map(pid => String(pid)).includes(String(post.id))

  if (!creator) {
    return null
  }

  const typeLowercase = post.type.toLowerCase()
  const typeName = post.type.charAt(0).toUpperCase() + typeLowercase.slice(1)
  const typeLabel = postTypeLabel(t, typeLowercase)
  const commentsLabel = commentsTotal > 0
    ? `${commentsTotal} ${commentsTotal === 1 ? t('comment') : t('comments')}`
    : null
  const groupLabel = childPost ? childGroupLabel(post, t) : null
  const unread = false
  const isFlagged = post.flaggedGroups && post.flaggedGroups.some(id => String(id) === String(currentGroupId))

  let subtitle = null
  if (post.type === 'event' && post.startTime) {
    subtitle = (
      <EventTimeDisplay
        startTime={post.startTime}
        endTime={post.endTime}
        timezone={post.timezone}
        showTooltip
        tooltipId={`list-event-time-${post.id}`}
        className='text-xs text-foreground/70 col-span-2 row-start-3 cq-wide:col-span-1 cq-wide:col-start-2 cq-wide:row-start-2 min-w-0'
      />
    )
  } else if (post.type !== 'event') {
    subtitle = (
      <span className='text-xs text-foreground-muted line-clamp-1 col-span-2 row-start-3 cq-wide:col-span-1 cq-wide:col-start-2 cq-wide:row-start-2 min-w-0'>
        {TextHelpers.presentHTMLToText(details, { truncate: 150 })}
      </span>
    )
  }

  return (
    <div
      className={cn(
        '[container-type:inline-size]',
        'bg-card hover:scale-102 transition-all shadow-sm hover:shadow-lg hover:shadow-foreground/10 border-2 border-transparent hover:border-foreground/50 rounded-md',
        'px-4 py-3 border-b-2 border-b-background cursor-pointer',
        {
          'bg-card font-semibold': unread,
          'opacity-60': (isFlagged && !post.clickthrough) || post.fulfilledAt
        },
        expanded && 'bg-card'
      )}
      onClick={() => viewPostDetails(post)}
      data-testid='post-list-row'
    >
      <div className='grid grid-cols-[minmax(0,1fr)_auto] cq-wide:grid-cols-[160px_minmax(0,1fr)_auto] gap-x-3 items-start' data-testid='post-list-row-grid'>
        {/* Creator name + post type: column 1 in a wide row, the secondary line below the title in a narrow one */}
        <div className='col-span-2 row-start-2 cq-wide:col-span-1 cq-wide:col-start-1 cq-wide:row-start-1 cq-wide:row-span-2 flex flex-row cq-wide:flex-col items-center cq-wide:items-stretch gap-x-1.5 min-w-0 text-xs cq-wide:text-base text-foreground-muted'>
          <span className={cn('truncate shrink-0 max-w-[50%] cq-wide:max-w-none cq-wide:text-foreground cq-wide:font-bold', { 'font-bold': unread })} data-testid='post-list-row-creator'>
            {creator.name}
          </span>
          <div className='flex items-center gap-1 text-xs text-foreground-muted min-w-0'>
            <span className='cq-wide:hidden' aria-hidden='true'>·</span>
            <Icon name={typeName} className='w-3 h-3 shrink-0' />
            <span className='shrink-0'>{typeLabel}</span>
            {groupLabel && (
              <span className='truncate'>{groupLabel}</span>
            )}
            {commentsLabel && (
              <span className='cq-wide:hidden truncate'>· {commentsLabel}</span>
            )}
          </div>
        </div>

        {/* Title (+ comments pill in a wide row) */}
        <div className='col-start-1 row-start-1 cq-wide:col-start-2 flex items-start cq-wide:items-center gap-2 min-w-0 cq-wide:overflow-hidden'>
          {isFlagged && <Icon name='Flag' className='w-3 h-3 mt-1 cq-wide:mt-0 text-destructive shrink-0' />}
          {pinnedInView && <Pin className='w-3.5 h-3.5 mt-1 cq-wide:mt-0 shrink-0 text-[hsl(45_65%_45%)] dark:text-[hsl(45_65%_62%)]' strokeWidth={2.5} aria-hidden='true' />}
          {post.fulfilledAt && <CircleCheckBig className='w-4 h-4 mt-0.5 cq-wide:mt-0 shrink-0 text-green-500' />}
          <span className={cn('min-w-0 cq-wide:min-w-24 text-base text-foreground font-bold font-display break-words line-clamp-2 cq-wide:line-clamp-1 cq-wide:break-all', { 'font-bold': unread })} data-testid='post-list-row-title'>
            {title}
          </span>
          {commentsLabel && (
            // The title keeps at least min-w-24, so in a very narrow row the pill is clipped instead of the title
            <span className='hidden cq-wide:inline-block shrink-0 whitespace-nowrap text-[10px] bg-foreground/10 text-foreground/70 px-1.5 py-0.5 rounded-full'>
              {commentsLabel}
            </span>
          )}
        </div>

        {subtitle}

        {/* Timestamp */}
        <div className='col-start-2 row-start-1 cq-wide:col-start-3 cq-wide:row-span-2 self-start cq-wide:self-stretch text-xs text-foreground-muted whitespace-nowrap flex items-center h-6 cq-wide:h-auto'>
          {createdTimestamp}
        </div>
      </div>
    </div>
  )
}

export default PostListRow
