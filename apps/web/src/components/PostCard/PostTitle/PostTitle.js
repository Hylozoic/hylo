import React from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheckBig, Video } from 'lucide-react'
import { DateTime } from 'luxon'
import { LocationHelpers } from '@hylo/shared'
import Highlight from 'components/Highlight'
import { cn } from 'util/index'
import Icon from 'components/Icon'
import classes from './PostTitle.module.scss'

export default function PostTitle ({
  constrained,
  highlightProps,
  locationObject,
  location,
  meetingLink,
  onClick,
  title,
  type,
  ...post
}) {
  const { t } = useTranslation()

  // Formatting location to display in stream view
  const generalLocation = LocationHelpers.generalLocationString(locationObject, location || '')
  const trimmedLocation = (generalLocation || '').toString().trim()
  const looksLikeUrl = /^https?:\/\/\S+$/i.test(trimmedLocation) || /^www\./i.test(trimmedLocation)
  const normalizedUrl = looksLikeUrl
    ? (trimmedLocation.startsWith('http') ? trimmedLocation : `https://${trimmedLocation}`)
    : null
  const trimmedMeetingLink = (meetingLink || '').toString().trim()
  const normalizedMeetingUrl = trimmedMeetingLink
    ? (trimmedMeetingLink.startsWith('http') ? trimmedMeetingLink : `https://${trimmedMeetingLink}`)
    : null

  return (
    <Highlight {...highlightProps}>
      <>
        {/* A live room's name already leads its header (PostHeader), above who hosts it */}
        {!(type === 'live_room' && title) && (
          <div onClick={onClick} className={cn('flex items-center text-xl font-bold', { [classes.constrained]: constrained, 'mb-1': type !== 'event' }, 'hdr-headline')}>
            {post.fulfilledAt && <span className='mr-1'><CircleCheckBig className='w-5 text-green-500' /></span>}
            {title}
          </div>
        )}
        {post.fulfilledAt && (
          <div className='flex items-center text-sm italic'>{t('Completed {{timestamp}}', { timestamp: DateTime.fromISO(post.fulfilledAt).toFormat('DD') })}</div>
        )}
        {location && (
          <div className={cn('text-xs text-foreground-muted flex min-w-0 items-start gap-1', { [classes.constrained]: constrained, 'mb-2': type !== 'event' && !meetingLink })}>
            <Icon name='Location' className='mt-px w-4 h-4 shrink-0 text-foreground/50 text-xs' dataTestId='icon-Location' />
            {looksLikeUrl
              ? (
                <a
                  className='min-w-0 break-words'
                  href={normalizedUrl}
                  target='_blank'
                  rel='noopener noreferrer'
                  onClick={(e) => e.stopPropagation()}
                >
                  {generalLocation}
                </a>
                )
              : <span className='min-w-0 break-words'>{generalLocation}</span>}
          </div>
        )}
        {meetingLink && (
          <div className={cn('text-xs text-foreground-muted flex min-w-0 items-start gap-1', { [classes.constrained]: constrained, 'mb-2': type !== 'event' })}>
            <Video className='mt-px w-4 h-4 shrink-0 text-foreground/50' data-testid='icon-Video' />
            <a
              className='min-w-0 break-words'
              href={normalizedMeetingUrl}
              target='_blank'
              rel='noopener noreferrer'
              onClick={(e) => e.stopPropagation()}
            >
              {t('Join online')}
            </a>
          </div>
        )}
      </>
    </Highlight>
  )
}
