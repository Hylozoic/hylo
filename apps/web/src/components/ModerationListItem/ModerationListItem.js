import React from 'react'
import { useTranslation } from 'react-i18next'
import { useSelector } from 'react-redux'
import { Link } from 'react-router-dom'

import { agreementsURL, RESP_MANAGE_CONTENT } from 'store/constants'
import getPlatformAgreements from 'store/selectors/getPlatformAgreements'
import getMe from 'store/selectors/getMe'
import hasResponsibilityForGroup from 'store/selectors/hasResponsibilityForGroup'
import useRouteParams from 'hooks/useRouteParams'
import Avatar from 'components/Avatar/Avatar'
import HyloHTML from 'components/HyloHTML/HyloHTML'
import LucideIcon from 'components/LucideIcon/LucideIcon'
import MultiSelect from 'components/MultiSelect/MultiSelect'
import { groupUrl, localSpaceSlug, personUrl, spaceUrl } from '@hylo/navigation'
import Button from 'components/ui/button'
import PostListRow from 'components/PostListRow'
import { cn } from 'util/index'
import { format } from 'date-fns'

/** Renders a report about a post or one of its comments in the moderation queue, including its source space when viewed from a parent group. */
const ModerationListItem = ({
  moderationAction,
  handleClearModerationAction,
  handleConfirmModerationAction,
  navigateToPost,
  group
}) => {
  const { t } = useTranslation()
  const currentUser = useSelector(getMe)
  const routeParams = useRouteParams()
  const actionGroup = moderationAction.group
  const actionGroupId = moderationAction.groupId || actionGroup?.id || group?.id
  const canModerate = useSelector((state) => hasResponsibilityForGroup(state, { groupId: actionGroupId, responsibility: [RESP_MANAGE_CONTENT] }))
  const isFromChildSpace = Boolean(
    actionGroup &&
    group &&
    String(actionGroup.id) !== String(group.id) &&
    (actionGroup.type === 'space' || actionGroup.parentId)
  )
  const spaceModerationUrl = isFromChildSpace
    ? spaceUrl(group.slug, localSpaceSlug(group.slug, actionGroup.slug), '/moderation')
    : null

  const {
    agreements,
    anonymous,
    comment,
    commentId,
    createdAt,
    post,
    reporter,
    status,
    text
  } = moderationAction

  const platformAgreementsIds = moderationAction.platformAgreements.map(agreement => agreement.id)
  const allPlatformAgreements = useSelector(getPlatformAgreements)
  const platformAgreements = allPlatformAgreements.filter(agreement => platformAgreementsIds.includes(agreement.id))
  const reporterUrl = `/user/${reporter.id}`
  const groupAgreementsUrl = group ? groupUrl(group.slug) + `/group/${group.slug}` : ''
  const currentUserIsReporter = reporter.id === currentUser.id

  t('status-active')
  t('status-cleared')

  const statusClasses = {
    active: 'bg-accent/10 text-accent',
    cleared: 'bg-focus/10 text-focus'
  }

  return (
    <div className='rounded-xl p-4 flex flex-col transition-all bg-card/40 border-2 border-card/30 shadow-md hover:shadow-lg mb-4 relative hover:z-[2] hover:scale-[1.02] duration-400'>
      <div className='flex items-center justify-between border-b border-foreground/10 pb-4'>
        <div className='flex items-center gap-2'>
          {anonymous && !canModerate
            ? (<span className='text-foreground-muted'>{t('Anonymous')}</span>)
            : (
              <div className='flex items-center gap-2'>
                <Button variant='link' className='p-0' to={reporterUrl}>
                  <Avatar avatarUrl={reporter.avatarUrl} personId={reporter.id} url={reporterUrl} medium />
                  <span className='over:text-accent/80 font-medium text-foreground'>{reporter.name}</span>
                </Button>
              </div>)}
          <div className='text-foreground-muted text-sm flex flex-row gap-1 items-center flex-wrap'>
            <span>{t('reported this on')}</span>
            <span>{format(new Date(createdAt), 'MMM d, yyyy')}</span>
            {spaceModerationUrl && (
              <Link
                to={spaceModerationUrl}
                className='inline-flex items-center gap-1 text-sm text-foreground/70 hover:text-foreground'
                data-testid='moderation-action-space'
              >
                <LucideIcon name={actionGroup.icon || 'Layers'} className='w-4 h-4' />
                <span>{t('In {{name}}', { name: actionGroup.name })}</span>
              </Link>
            )}
          </div>
        </div>
        <span className={cn('px-3 py-1 rounded-full text-sm font-medium', statusClasses[status])}>
          {t('status-' + status)}
        </span>
      </div>

      <div className='py-4 space-y-6'>
        <div>
          <h3 className='text-foreground-muted text-center text-sm mb-2'>{t('Complaint')}</h3>
          <p className='text-foreground/100'>{text}</p>
        </div>

        {commentId && (
          <div data-testid='reported-comment'>
            <h3 className='text-foreground-muted text-center text-sm mb-2'>{t('Reported comment')}</h3>
            <div className='rounded-lg p-4 bg-card shadow-xl border-2 border-accent/40'>
              {comment
                ? (
                  <>
                    {comment.creator && (
                      <Link to={personUrl(comment.creator.id, group?.slug)} className='inline-flex items-center gap-2 text-foreground hover:text-foreground/80'>
                        <Avatar avatarUrl={comment.creator.avatarUrl} small />
                        <span className='text-sm font-bold'>{comment.creator.name}</span>
                      </Link>
                    )}
                    <HyloHTML className='mt-2 text-foreground break-words' html={comment.text} />
                  </>
                  )
                : <p className='text-foreground-muted'>{t('This comment is no longer available')}</p>}
            </div>
          </div>
        )}

        <div>
          <h3 className='text-foreground-muted text-center text-sm mb-2'>{commentId ? t('Post with the reported comment') : t('Reported content')}</h3>
          <div className='rounded-lg p-0 h-98 overflow-hidden shadow-xl border-2 border-foreground/10 border-b-0'>
            <PostListRow
              post={post}
              currentGroupId={actionGroupId}
              currentUser={currentUser}
              routeParams={routeParams}
            />
          </div>
        </div>

        <div className='space-y-4'>
          {agreements.length > 0 && (
            <div className='space-y-2'>
              <h3 className='text-foreground-muted text-center text-sm mb-2'>{t('Group Agreements broken')}</h3>
              <MultiSelect items={agreements} />
              <a
                href={groupAgreementsUrl}
                target='_blank'
                rel='noopener noreferrer'
                className='text-foreground-muted hover:text-foreground/80 text-sm border-2 border-foreground/10 rounded-lg p-1 px-2 w-fit mx-auto block hover:scale-105 transition-all'
              >
                {t('View group agreements')}
              </a>
            </div>
          )}
          {platformAgreements.length > 0 && (
            <div className='space-y-2 pt-4 border-t border-foreground/10'>
              <h3 className='text-foreground-muted text-center text-sm mb-2'>{t('Platform Agreements broken')}</h3>
              <MultiSelect items={platformAgreements} />
              <a
                href={agreementsURL}
                target='_blank'
                rel='noopener noreferrer'
                className='text-foreground-muted hover:text-foreground/80 text-sm border-2 border-foreground/10 rounded-lg p-1 px-2 w-fit mx-auto block hover:scale-105 transition-all'
              >
                {t('View platform agreements')}
              </a>
            </div>
          )}
        </div>
      </div>

      {(canModerate || currentUserIsReporter) && status !== 'cleared' && (
        <div className='pt-4 border-t border-foreground/10'>
          <Button
            onClick={handleClearModerationAction}
            variant='outline'
          >
            {t('Clear')} <span className='text-xs text-foreground-muted'>{commentId ? t('This will remove the report from the moderation queue.') : t('This will remove the report from the moderation queue, and remove the flag from the post.')}</span>
          </Button>
        </div>
      )}
    </div>
  )
}

export default ModerationListItem
