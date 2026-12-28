import { ArrowUp } from 'lucide-react'
import React, { useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

// The time that decides whether a post is new, by the stream's sort. Other sorts have no divider.
const TIME_FIELD_BY_SORT = { created: 'createdAt', updated: 'updatedAt' }

/**
 * Index of the first post from before the last visit in a newest-first stream, or null when there
 * is no boundary to show: no last visit, another sort, nothing new, or nothing older loaded yet.
 * What the person wrote themselves since then doesn't count as something new to them.
 */
export function newSinceDividerIndex (posts, { lastVisit, sortBy, currentUserId }) {
  const timeField = TIME_FIELD_BY_SORT[sortBy]
  if (!timeField || !lastVisit) return null

  const isAfterLastVisit = time => new Date(time).getTime() > lastVisit
  const isOwn = post => String(post.creator?.id) === String(currentUserId)
  const isOwnNews = post => post.type === 'chat_activity'
    ? post.noticePosts?.length > 0 && post.noticePosts.every(isOwn)
    : isOwn(post) && isAfterLastVisit(post.createdAt)

  const index = posts.findIndex(post => post[timeField] && !isAfterLastVisit(post[timeField]))
  if (index < 1) return null
  return posts.slice(0, index).some(post => post[timeField] && !isOwnNews(post)) ? index : null
}

/**
 * The divider's index, held above the same post while the stream is on screen: a post edited or
 * bumped while the person reads must not move the line. It is worked out again when `streamKey`
 * changes, or when that post leaves its place below the posts that were new.
 */
export function useNewSinceDividerIndex (posts, { enabled, streamKey, lastVisit, sortBy, currentUserId }) {
  const heldRef = useRef(null)

  return useMemo(() => {
    if (!enabled) return null

    const held = heldRef.current
    if (held?.streamKey === streamKey) {
      const heldIndex = posts.findIndex(post => post.id === held.postId)
      if (posts.slice(0, Math.max(heldIndex, 0)).some(post => held.newPostIds.has(post.id))) return heldIndex
    }

    const index = newSinceDividerIndex(posts, { lastVisit, sortBy, currentUserId })
    heldRef.current = index === null
      ? null
      : { streamKey, postId: posts[index].id, newPostIds: new Set(posts.slice(0, index).map(post => post.id)) }
    return index
  }, [posts, enabled, streamKey, lastVisit, sortBy, currentUserId])
}

/** The line between the posts that are new since the last visit (above) and older ones (below). */
export default function NewSinceDivider () {
  const { t } = useTranslation()
  return (
    <div className='flex items-center gap-3 my-3 px-2 text-xs font-semibold text-foreground/70' role='separator' aria-label={t('New since your last visit')} data-testid='new-since-divider'>
      <span className='h-px flex-1 bg-foreground/20' />
      <span className='inline-flex items-center gap-1'>
        {/* The new posts are above the line, not below it */}
        <ArrowUp className='w-3.5 h-3.5' aria-hidden='true' />
        {t('New since your last visit')}
      </span>
      <span className='h-px flex-1 bg-foreground/20' />
    </div>
  )
}
