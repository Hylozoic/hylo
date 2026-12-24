import { createSelector } from 'reselect'
import { debounce, filter, isFunction } from 'lodash'
import { Check, Play, CircleDashed, Video, BookmarkCheck, Bookmark, Bell, BellOff, Pencil, Link2, Flag, Copy, Pin, PinOff, Trash2, Library, LibraryBig } from 'lucide-react'
import { DateTime } from 'luxon'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import ReactDOM from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { push } from 'redux-first-history'
import { Link, useLocation } from 'react-router-dom'
import { AnalyticsEvents, MAX_PINNED_POSTS_PER_VIEW, TextHelpers } from '@hylo/shared'
import { formatUserDatePair } from 'util/dateFormat'
import Avatar from 'components/Avatar'
import Dropdown from 'components/Dropdown'
import Highlight from 'components/Highlight'
import FlagContent from 'components/FlagContent'
import FlagGroupContent from 'components/FlagGroupContent'
import FlagBadge from 'components/FlagBadge'
import Icon from 'components/Icon'
import Tooltip from 'components/Tooltip'
import PostCompletion from '../PostCompletion'
import TaskStatusChip from 'components/TaskStatusChip'
import ConvertProjectPill from 'components/ConvertProjectPill'
import { getPostTypeIcon, PROPOSAL_STATUS_CASUAL, PROPOSAL_STATUS_COMPLETED } from 'store/models/Post'
import { RESP_ADMINISTRATION, RESP_MANAGE_CONTENT } from 'store/constants'
import { removePostFromUrl, editPostUrl, duplicatePostUrl, postUrl as buildPostUrl, groupUrl, personUrl, tagSearchUrl, spaceUrl } from '@hylo/navigation'
import getMe from 'store/selectors/getMe'
import deletePostAction from 'store/actions/deletePost'
import removePostAction from 'store/actions/removePost'
import { addPostToView, fetchViewPosts, removePostFromView } from 'store/actions/groupViews'
import { getResponsibilityTitlesForGroup } from 'store/selectors/getResponsibilitiesForGroup'
import { getGroupViewById } from 'store/selectors/getGroupViews'
import getRolesForGroup from 'store/selectors/getRolesForGroup'
import useGroupViews from 'hooks/useGroupViews'
import useCurrentPinnableView from 'hooks/useCurrentPinnableView'
import { displayNameForView } from '@hylo/presenters/GroupViewPresenter'
import { useEffectiveGroupSlug, useGroupRouteOpts } from 'contexts/SpaceGroupContext'
import pinPostAction from 'store/actions/pinPost'
import { fetchTaskPlacements } from 'store/actions/taskActions'
import { showTaskDoneToast, undoTaskDoneChange } from 'components/TaskBoard/taskDoneToast'
import { followPost as followPostAction, unfollowPost as unfollowPostAction } from 'store/actions/followPost'
import trackAnalyticsEvent from 'store/actions/trackAnalyticsEvent'
import { cn } from 'util/index'
import {
  unfulfillPost as unfulfillPostAction,
  fulfillPost as fulfillPostAction,
  savePost as savePostAction,
  unsavePost as unsavePostAction,
  getGroup,
  updateProposalOutcome as updateProposalOutcomeAction
} from './PostHeader.store'

const selectGroup = (state, props) => getGroup(state, props)
const selectPostId = (_, props) => props.post?.id
const selectRouteParams = (_, props) => props.routeParams

const selectPostHeaderStateProps = createSelector(
  [
    selectGroup,
    getMe,
    (state, props) => getResponsibilityTitlesForGroup(state, { groupId: getGroup(state, props)?.id }),
    (state, props) => {
      const group = getGroup(state, props)
      const creatorId = props.post?.creator?.id
      if (!group?.id || !creatorId) return undefined
      return getRolesForGroup(state, { groupId: group.id, person: creatorId })
    },
    (_, props) => props.routeParams?.context,
    selectPostId,
    selectRouteParams
  ],
  (group, currentUser, responsibilities, roles, context, postId, routeParams) => ({
    context,
    currentUser,
    group,
    moderationActionsGroupUrl: group && groupUrl(group.slug, 'moderation'),
    postUrl: buildPostUrl(postId, routeParams),
    responsibilities,
    roles
  })
)

function PostHeader (props) {
  const {
    chat,
    childGroupLabel,
    routeParams = {},
    post,
    expanded,
    isCurrentAction,
    actionDescriptor,
    isFlagged,
    close,
    className,
    constrained,
    highlightProps,
    onRemovePost,
    editPost: editPostProp,
    duplicatePost: duplicatePostProp,
    deletePost: deletePostProp,
    fulfillPost: fulfillPostProp,
    unfulfillPost: unfulfillPostProp,
    savePost: savePostProp,
    unsavePost: unsavePostProp
  } = props

  const {
    announcement,
    creator,
    createdTimestamp,
    exactCreatedTimestamp,
    proposalOutcome,
    proposalStatus,
    type,
    title,
    id,
    endTime,
    startTime,
    timezone,
    fulfilledAt,
    savedAt,
    isFollowing,
    canEdit: canEditFromServer,
    groups: postGroups = []
  } = post

  const { t } = useTranslation()
  const dispatch = useDispatch()
  const location = useLocation()
  const [flaggingVisible, setFlaggingVisible] = useState(false)
  const effectiveGroupSlug = useEffectiveGroupSlug()
  const groupSlug = effectiveGroupSlug || routeParams.groupSlug
  const { parentGroupSlug, spaceSlug } = useGroupRouteOpts()

  const {
    currentUser,
    group,
    moderationActionsGroupUrl: groupModerationUrl = '',
    postUrl,
    responsibilities
  } = useSelector(state => selectPostHeaderStateProps(state, { ...props, groupSlug, routeParams }))

  const moderationActionsGroupUrl = spaceSlug && parentGroupSlug
    ? spaceUrl(parentGroupSlug, spaceSlug, '/moderation')
    : groupModerationUrl
  const isCreator = currentUser && creator && currentUser.id === creator.id
  // Other group admins can edit too when the creator allowed it (#1727); the server decides
  const canEdit = isCreator || !!canEditFromServer
  const canFlag = !isCreator
  // A legacy project post can become a project space. Only its creator is offered this, and
  // only in a group where they are allowed to create spaces.
  const canConvertToSpace = type === 'project' && isCreator && !!group?.id && group.type !== 'space' &&
    responsibilities.includes(RESP_ADMINISTRATION)
  const canModerate = !isCreator && responsibilities.includes(RESP_MANAGE_CONTENT)
  const pinnableView = useCurrentPinnableView()
  const belongsToCurrentGroup = (postGroups || []).length === 0 ||
    (postGroups || []).some(g => String(g.id) === String(group?.id) || g.slug === group?.slug)
  const pinnedPostIds = (pinnableView?.pinnedPostIds || []).map(pid => String(pid))
  const pinned = pinnedPostIds.includes(String(id))
  const atPinCap = pinnedPostIds.length >= MAX_PINNED_POSTS_PER_VIEW && !pinned
  const canShowPin = !!group?.id &&
    !!pinnableView?.id &&
    responsibilities.includes(RESP_MANAGE_CONTENT)
  const fromChildView = (postGroups || []).length > 0 && !belongsToCurrentGroup
  const fromChildSpace = fromChildView && (postGroups || []).some(g => g.type === 'space')
  const pinDisabled = canShowPin && !pinned && (fromChildView || atPinCap)
  const pinTooltip = fromChildView
    ? (fromChildSpace
        ? t('You cannot pin a post from a space to this view')
        : t('You cannot pin a post from a child group to this view'))
    : (atPinCap ? t('You can only pin 3 posts') : undefined)
  const canPin = canShowPin && !pinDisabled
  const handlePinPost = useCallback(() => {
    if (!pinnableView?.id || !group?.id) return
    dispatch(pinPostAction(id, pinnableView.id, group.id, post))
  }, [dispatch, id, pinnableView?.id, group?.id, post])
  const canCurateCollections = responsibilities.includes(RESP_ADMINISTRATION) ||
    responsibilities.includes(RESP_MANAGE_CONTENT)

  const hasModeratorResponsibilitiesInAnyPostGroup = useSelector(state =>
    postGroups.some(g => {
      const groupResponsibilities = getResponsibilityTitlesForGroup(state, { groupId: g.id })
      return groupResponsibilities.includes(RESP_ADMINISTRATION) ||
        groupResponsibilities.includes(RESP_MANAGE_CONTENT)
    })
  )
  const canCompleteAsModerator = !isCreator && hasModeratorResponsibilitiesInAnyPostGroup
  const canCompletePost = isCreator || canCompleteAsModerator

  const groupViews = useGroupViews(group)
  const collectionViews = useMemo(
    () => (groupViews || []).filter(view => view.type === 'collection'),
    [groupViews]
  )
  const currentCollectionView = useSelector(state => {
    const viewId = routeParams?.customViewId
    if (!viewId || !group) return null
    const view = getGroupViewById(state, group, viewId)
    return view?.type === 'collection' ? view : null
  })
  const isChatPost = type === 'chat'

  const closeUrl = useMemo(
    () => removePostFromUrl(`${location.pathname}${location.search}`),
    [location.pathname, location.search]
  )

  const editPost = useCallback(() => {
    if (!canEdit) return
    if (editPostProp) {
      editPostProp(id)
    } else {
      dispatch(push(editPostUrl(id, routeParams)))
    }
  }, [canEdit, editPostProp, id, routeParams, dispatch])

  const duplicatePost = useCallback(() => {
    if (duplicatePostProp) {
      duplicatePostProp(id)
    } else {
      dispatch(push(duplicatePostUrl(id, routeParams)))
    }
  }, [duplicatePostProp, id, routeParams, dispatch])

  const deletePost = useCallback((text) => {
    if (!isCreator || !window.confirm(text)) return
    if (deletePostProp) {
      deletePostProp(id)
    } else {
      dispatch(deletePostAction(id, group ? group.id : null))
      dispatch(push(closeUrl))
      onRemovePost?.(id)
    }
  }, [isCreator, deletePostProp, id, group, dispatch, closeUrl, onRemovePost])

  const removePost = useCallback((text) => {
    if (!canModerate || !window.confirm(text)) return
    dispatch(removePostAction(id, groupSlug))
    dispatch(push(closeUrl))
    onRemovePost?.(id)
  }, [canModerate, id, groupSlug, dispatch, closeUrl, onRemovePost])

  // A task is completed by anyone who can work on it, as on its board. Completing or reopening
  // it moves it to a done (or not done) column, so its status is reloaded afterwards.
  const isTask = type === 'task'
  const canFulfill = isTask ? canEdit && !!currentUser : canCompletePost
  const refreshTask = useCallback(() => {
    if (isTask) dispatch(fetchTaskPlacements(id))
  }, [isTask, id, dispatch])

  // Completing or reopening a task says so, with an Undo that reverses it and puts the task back
  // in the column and place it had on each of its boards
  const announceTaskDone = useCallback((done) => {
    if (!isTask) return
    showTaskDoneToast({
      t,
      task: post,
      done,
      onUndo: async () => {
        await undoTaskDoneChange({ dispatch, t, postId: id })
        refreshTask()
      }
    })
  }, [isTask, post, id, dispatch, refreshTask, t])

  const fulfillPost = useCallback(async () => {
    if (!canFulfill) return
    if (fulfillPostProp) {
      fulfillPostProp(id)
    } else {
      await dispatch(fulfillPostAction(id))
      refreshTask()
      announceTaskDone(true)
    }
  }, [canFulfill, fulfillPostProp, id, dispatch, refreshTask, announceTaskDone])

  const unfulfillPost = useCallback(async () => {
    if (!canFulfill) return
    if (unfulfillPostProp) {
      unfulfillPostProp(id)
    } else {
      await dispatch(unfulfillPostAction(id))
      refreshTask()
      announceTaskDone(false)
    }
  }, [canFulfill, unfulfillPostProp, id, dispatch, refreshTask, announceTaskDone])

  const savePost = useCallback(() => {
    if (savePostProp) {
      savePostProp(id)
    } else {
      dispatch(savePostAction(id))
    }
  }, [savePostProp, id, dispatch])

  const unsavePost = useCallback(() => {
    if (unsavePostProp) {
      unsavePostProp(id)
    } else {
      dispatch(unsavePostAction(id))
    }
  }, [unsavePostProp, id, dispatch])

  // Typed locally and saved once typing pauses (or the field loses focus)
  const [proposalOutcomeInput, setProposalOutcomeInput] = useState(proposalOutcome || '')
  useEffect(() => {
    setProposalOutcomeInput(proposalOutcome || '')
  }, [proposalOutcome])
  const saveProposalOutcome = useMemo(() => debounce((outcome) => {
    if (!canEdit) return
    dispatch(updateProposalOutcomeAction(id, outcome))
  }, 600), [canEdit, id, dispatch])
  useEffect(() => () => saveProposalOutcome.flush(), [saveProposalOutcome])
  const handleProposalOutcomeChange = useCallback((event) => {
    setProposalOutcomeInput(event.target.value)
    saveProposalOutcome(event.target.value)
  }, [saveProposalOutcome])

  const followPost = useCallback(() => {
    dispatch(followPostAction(id))
  }, [id, dispatch])

  const unfollowPost = useCallback(() => {
    dispatch(unfollowPostAction(id))
  }, [id, dispatch])

  const flagPostFunc = () =>
    canFlag ? () => { setFlaggingVisible(true) } : undefined

  const handleOpenCollectionsSubmenu = useCallback(() => {
    if (!group?.id) return
    dispatch(fetchViewPosts(group.id, collectionViews[0]?.id))
  }, [collectionViews, dispatch, group?.id])

  const handleAddToCollection = useCallback((collectionView) => {
    if (!group?.id || !collectionView?.id || !id) return
    const alreadyIn = (collectionView.collectionPosts || []).some(p => String(p.id) === String(id))
    if (alreadyIn) return
    dispatch(addPostToView({
      groupId: group.id,
      viewId: collectionView.id,
      postId: id,
      post
    }))
  }, [dispatch, group?.id, id, post])

  const handleRemoveFromCollection = useCallback(() => {
    if (!group?.id || !currentCollectionView?.id || !id) return
    if (!window.confirm(t('Remove this post from the collection?'))) return
    dispatch(removePostFromView({
      groupId: group.id,
      viewId: currentCollectionView.id,
      postId: id
    }))
  }, [currentCollectionView?.id, dispatch, group?.id, id, t])

  if (type === 'action') {
    return <ActionHeader post={post} isCurrentAction={isCurrentAction} actionDescriptor={actionDescriptor} />
  }

  if (!creator) return null

  const copyLink = () => {
    // A link copied while the post is open over search is /search/post/:id.
    // Opening that later shows the post on a blank search page, and leaving
    // the post returns to it. Share the standalone post URL instead.
    const sharePath = routeParams.context === 'search' ? buildPostUrl(id, { context: '' }) : postUrl
    navigator.clipboard.writeText(`${window.location.protocol}//${window.location.host}${sharePath}`)
    dispatch(trackAnalyticsEvent(AnalyticsEvents.POST_SHARED, { postId: id, type, source: 'copy_link' }))
  }

  const creatorUrl = personUrl(creator.id, routeParams.groupSlug)
  const flagPostData = {
    slug: groupSlug,
    id,
    type: 'post'
  }

  const addToCollectionItem = canCurateCollections && !isChatPost && collectionViews.length > 0
    ? {
        icon: <Library className='w-4 h-4 text-foreground' />,
        label: t('Add to Collection'),
        onOpen: handleOpenCollectionsSubmenu,
        items: collectionViews.map(collectionView => {
          const alreadyIn = (collectionView.collectionPosts || []).some(p => String(p.id) === String(id))
          return {
            key: collectionView.id,
            label: alreadyIn
              ? t('{{name}} (already added)', { name: displayNameForView(collectionView, t) })
              : displayNameForView(collectionView, t),
            disabled: alreadyIn,
            onClick: () => handleAddToCollection(collectionView)
          }
        })
      }
    : null

  const removeFromCollectionItem = canCurateCollections && currentCollectionView
    ? {
        icon: <LibraryBig className='w-4 h-4 text-foreground' />,
        label: t('Remove from Collection'),
        onClick: handleRemoveFromCollection
      }
    : null

  const copyLinkItem = { icon: <Link2 className='w-4 h-4 text-foreground' />, label: t('Copy Link'), onClick: copyLink }

  // Logged-out viewers only get a shareable link; auth-only actions stay hidden
  const dropdownItems = !currentUser
    ? [copyLinkItem]
    : filter([
      { icon: <Pencil className='w-4 h-4 text-foreground' />, label: t('Edit'), onClick: canEdit ? editPost : undefined },
      copyLinkItem,
      { icon: pinned ? <PinOff className='w-4 h-4 text-foreground' /> : <Pin className={cn('w-4 h-4', pinDisabled ? 'text-foreground/40' : 'text-foreground')} />, label: pinned ? t('Unpin from View') : t('Pin to View'), onClick: canPin ? handlePinPost : undefined, disabled: pinDisabled, tooltip: pinTooltip },
      { icon: savedAt ? <BookmarkCheck className='w-4 h-4 text-foreground' /> : <Bookmark className='w-4 h-4 text-foreground' />, label: savedAt ? t('Unsave Post') : t('Save Post'), onClick: savedAt ? unsavePost : savePost },
      { icon: isFollowing ? <BellOff className='w-4 h-4 text-foreground' /> : <Bell className='w-4 h-4 text-foreground' />, label: isFollowing ? t('Unfollow Post') : t('Follow Post'), onClick: isFollowing ? unfollowPost : followPost },
      { icon: <Flag className='w-4 h-4 text-foreground' />, label: t('Flag'), onClick: flagPostFunc() },
      { icon: <Copy className='w-4 h-4 text-foreground' />, label: t('Duplicate'), onClick: duplicatePost },
      addToCollectionItem,
      removeFromCollectionItem,
      { icon: <Trash2 className='w-4 h-4 text-destructive' />, label: t('Delete'), onClick: isCreator ? () => deletePost(t('Are you sure you want to delete this post? You cannot undo this.')) : undefined, red: true },
      { icon: <Trash2 className='w-4 h-4 text-destructive' />, label: t('Remove From Group'), onClick: canModerate ? () => removePost(t('Are you sure you want to remove this post? You cannot undo this.')) : undefined, red: true }
    ], item => item && (isFunction(item.onClick) || item.disabled || item.items?.length))

  const typesWithTimes = ['action', 'offer', 'request', 'resource', 'project', 'task', 'proposal']
  const canHaveTimes = typesWithTimes.includes(type)

  // A task can also be completed by moving it to a done column (see TaskStatusChip)
  const typesWithCompletion = ['offer', 'request', 'resource', 'project', 'proposal', 'task']
  const canBeCompleted = typesWithCompletion.includes(type) && (type !== 'proposal' || (proposalStatus === PROPOSAL_STATUS_COMPLETED || proposalStatus === PROPOSAL_STATUS_CASUAL))
  const actualEndTime = fulfilledAt && fulfilledAt < endTime ? fulfilledAt : endTime

  const { from, to } = formatUserDatePair({
    start: startTime,
    end: actualEndTime,
    timezone,
    returnAsObj: true
  })

  const startString = fulfilledAt
    ? false
    : TextHelpers.isDateInTheFuture(startTime)
      ? t('Starts: {{from}}', { from })
      : TextHelpers.isDateInTheFuture(endTime)
        ? t('Started: {{from}}', { from })
        : false

  // When no start string is shown, `to` may be time-only (same-day range), so format the end with its full date
  const endDisplay = !startString && actualEndTime
    ? formatUserDatePair({ start: actualEndTime, timezone, returnAsObj: true }).from
    : to

  let endString = false
  if (fulfilledAt && fulfilledAt <= endTime) {
    endString = t('Completed: {{endTime}}', { endTime: endDisplay })
  } else {
    endString = type === 'task' && endTime
      ? t('Due: {{endTime}}', { endTime: endDisplay })
      : TextHelpers.isDateInTheFuture(endTime) ? t('Ends: {{endTime}}', { endTime: endDisplay }) : actualEndTime ? t('Ended: {{endTime}}', { endTime: endDisplay }) : false
  }

  let timeWindow = ''

  if (startString && endString) {
    timeWindow = `${startString} / ${endString}`
  } else if (endString) {
    timeWindow = endString
  } else if (startString) {
    timeWindow = startString
  }

  if (chat) {
    return null
  }

  // A live room is known by its name, so that leads, with whoever made it as its host underneath
  const isLiveRoomPost = type === 'live_room' && !!title

  return (
    <div className={cn('PostHeader relative !bg-transparent', { 'mb-0 px-2': constrained }, className)}>
      <div className='w-full rounded-t-lg'>
        <div className='flex justify-start items-center p-2'>
          {isLiveRoomPost
            ? (
              <span className={cn('grid place-items-center w-10 h-10 rounded-lg bg-selected/20 text-selected shrink-0 mr-3', { 'mr-2': constrained })} aria-hidden='true'>
                <Video className='w-5 h-5' />
              </span>
              )
            : <Avatar avatarUrl={creator.avatarUrl} personId={creator.id} url={creatorUrl} className={cn('mr-3', { 'mr-2': constrained })} medium />}
          <div className='flex flex-wrap justify-between flex-1 text-foreground truncate xs:truncate-none overflow-hidden xs:overflow-visible mr-2 xs:max-w-auto'>
            <Highlight {...highlightProps}>
              <div className='flex flex-col min-w-0'>
                {isLiveRoomPost
                  ? (
                    <>
                      <span className={cn('text-card-foreground font-bold text-lg leading-tight truncate', { 'text-base': constrained })} data-testid='live-room-post-title'>
                        {title}
                      </span>
                      <span className='flex items-center gap-1.5 mt-0.5 text-xs text-foreground-muted min-w-0' data-testid='live-room-hosted-by'>
                        <span className='shrink-0'>{t('Hosted by')}</span>
                        {/* flex, so the picture sits in the middle of the line instead of at its top */}
                        <Avatar avatarUrl={creator.avatarUrl} personId={creator.id} url={creatorUrl} className='shrink-0 flex' tiny />
                        <Link to={creatorUrl} className='truncate font-semibold text-foreground hover:text-foreground' data-tooltip-content={creator.tagline} data-tooltip-id={`announcement-tt-${id}`}>
                          {creator.name}
                        </Link>
                      </span>
                    </>
                    )
                  : (
                    <Link to={creatorUrl} className={cn('flex whitespace-nowrap items-center text-card-foreground font-bold font-md text-base leading-tight', { 'text-sm': constrained })} data-tooltip-content={creator.tagline} data-tooltip-id={`announcement-tt-${id}`}>
                      {creator.name}
                    </Link>
                    )}
                {/* Where a child post lives, under the author — replaces the tab that floated above the card */}
                {childGroupLabel && (
                  <span className='text-xs text-foreground-muted truncate leading-tight'>{childGroupLabel}</span>
                )}
              </div>
            </Highlight>
            {/* Wraps rather than clips: on phones the badge drops to the next
                line instead of getting cropped by the header's overflow-hidden */}
            <div className='flex items-center flex-wrap gap-y-1 ml-2'>
              <span className='text-foreground-muted text-2xs whitespace-nowrap mr-3' data-tooltip-id={`dateTip-${id}`} data-tooltip-content={exactCreatedTimestamp}>
                {createdTimestamp}
              </span>
              {/* Phones keep just the gold pin square; the label returns at xs */}
              {pinned && (
                <span title={t('Pinned')} className='inline-flex items-center shrink-0 gap-1 h-7 px-1.5 xs:px-2 mr-2 rounded-md text-[9.5px] font-bold uppercase tracking-wider bg-[hsl(45_45%_90%)] dark:bg-[hsl(45_45%_18%)] border border-[hsl(45_45%_60%)] dark:border-[hsl(45_45%_34%)] text-[hsl(45_60%_35%)] dark:text-[hsl(45_65%_72%)]'>
                  <Pin className='w-3.5 h-3.5' strokeWidth={2.5} aria-hidden='true' />
                  <span className='hidden xs:inline'>{t('Pinned')}</span>
                </span>
              )}
              {type !== 'submission' && (
                // h-7 (and rounded-md) so the pill and the three-dot toggle read as one control family.
                // The old py1 was a dead class — the pill never actually had vertical padding.
                <div className='flex items-center gap-1 border-2 border-foreground/20 rounded-md text-xs capitalize px-1.5 h-7 text-foreground/70'>
                  <Icon name={getPostTypeIcon(type)} className='text-sm' dataTestId={'post-type-' + type.charAt(0).toUpperCase() + type.slice(1)} />
                  {t(type)}
                </div>)}

              {announcement && (
                <span className='mt-[-2px]'>
                  <span className='text-2xs mx-3 relative top-[-6px]'>•</span>
                  <span data-tooltip-content='Announcement' data-tooltip-id={`announcement-tt-${id}`}>
                    <Icon name='Announcement' className='top-[1px] mr-[-3px] ml-[-4px] text-lg text-accent' dataTestId='post-header-announcement-icon' />
                  </span>
                </span>
              )}
            </div>
          </div>

          <div className={cn('flex items-center justify-end ml-auto', { hidden: constrained })}>
            {isFlagged && <FlagBadge to={moderationActionsGroupUrl} post={post} tooltipId='post-header-flag-tt' className='mr-3' />}
            <Tooltip
              delay={250}
              id='post-header-flag-tt'
            />
            {/* !top-0 on the More icon: the global .icon-More style nudges the glyph down
                1px for optical centering in inline contexts — here the icon IS the bordered
                box, so the nudge shifted the whole button 1px below the pill beside it */}
            {dropdownItems.length > 0 &&
              <Dropdown id='post-header-more-dropdown' toggleChildren={<Icon name='More' dataTestId='post-header-more-icon' className='cursor-pointer border-2 border-foreground/30 rounded-md h-7 w-7 flex items-center justify-center !top-0' />} items={dropdownItems} alignRight noOverflow portal />}
            {close &&
              <a className='flex items-center justify-center cursor-pointer h-7 px-3 text-xl' data-testid='post-detail-close' onClick={close}>
                <Icon name='Ex' className='leading-none !top-0' />
              </a>}
          </div>
        </div>
      </div>

      <div className={cn('flex flex-col xs:flex-row justify-between')}>
        {type === 'task' && (
          <div className={cn('ml-2 mb-1', { hidden: constrained })}>
            <TaskStatusChip post={post} groupId={group?.id} canEdit={canEdit && !!currentUser} />
          </div>
        )}
        {canConvertToSpace && (
          <div className={cn('ml-2 mb-1', { hidden: constrained })}>
            <ConvertProjectPill postId={id} group={group} />
          </div>
        )}
        {canHaveTimes && timeWindow.length > 0 && (
          <div className={cn('ml-2 mb-1 bg-selected/10 p-1 rounded-lg text-selected text-xs font-bold flex items-center justify-center inline-block px-2', { hidden: constrained })}>
            {timeWindow}
          </div>
        )}
      </div>
      {canBeCompleted && canFulfill && expanded && (
        <PostCompletion
          type={type}
          startTime={startTime}
          endTime={endTime}
          isFulfilled={!!fulfilledAt}
          isModerator={!isTask && canCompleteAsModerator}
          fulfillPost={fulfillPost}
          unfulfillPost={unfulfillPost}
        />
      )}
      {
        canEdit && expanded && type === 'proposal' && (fulfilledAt || proposalStatus === PROPOSAL_STATUS_COMPLETED) && (
          <div className='bg-muted text-muted-foreground text-sm flex flex-col gap-2 justify-between m-2 p-2 border border-dashed rounded'>
            <input
              type='text'
              className='pl-3 h-9 w-full outline-none border-none rounded disabled:text-muted-foreground placeholder:text-muted-foreground/60'
              placeholder={t('Summarize the outcome')}
              aria-label={t('Summarize the outcome')}
              value={proposalOutcomeInput}
              onChange={handleProposalOutcomeChange}
              onBlur={() => saveProposalOutcome.flush()}
            />
          </div>
        )
      }

      {flaggingVisible && !group &&
        ReactDOM.createPortal(
          <FlagContent
            type='post'
            linkData={flagPostData}
            groupNames={(postGroups || []).map(postGroup => postGroup.name)}
            onClose={() => setFlaggingVisible(false)}
          />,
          document.body
        )}

      {flaggingVisible && group &&
        ReactDOM.createPortal(
          <FlagGroupContent
            type='post'
            linkData={flagPostData}
            groupNames={(postGroups || []).map(postGroup => postGroup.name)}
            onClose={() => setFlaggingVisible(false)}
          />,
          document.body
        )}

      <Tooltip
        className='bg-background'
        delayShow={0}
        id={`announcement-tt-${id}`}
        position='top'
      />
      <Tooltip
        delay={550}
        id={`dateTip-${id}`}
        position='left'
      />
    </div>
  )
}

export function TopicsLine ({ topics, slug, newLine }) {
  return (
    <div className={cn('text-xs flex overflow-hidden truncate whitespace-nowrap w-full pb-0 xs:pb-2;', { 'overflow-visible text-clip ml-2.5 mt-2.5 w-[450px]': newLine })}>
      {topics.slice(0, 3).map(t =>
        <Link
          className='py:2 px-3 xs:px-2 flex items-center border rounded-md mt-2 ml-2 bg-card text-xs mr-3'
          to={tagSearchUrl(t.name, { groupSlug: slug })}
          key={t.name}
        >
          #{t.name}
        </Link>)}
    </div>
  )
}

function ActionHeader ({ post, isCurrentAction, actionDescriptor }) {
  const { t } = useTranslation()
  const actionTerm = actionDescriptor || 'Action'

  return (
    <div className='flex p-2 mb-2 items-center'>
      <div className='flex-1'>
        {post.completedAt
          ? <span className='border-2 border-secondary rounded-md px-2 py-1 inline-flex flex-row items-center gap-2 flex-1 text-sm'><Check className='w-4 h-4 inline' /> {t('Completed')}</span>
          : isCurrentAction
            ? <span className='border-2 border-accent rounded-md px-2 py-1 inline-flex flex-row items-center gap-2 flex-1 text-sm'><Play className='w-4 h-4 inline' /> {t('Next {{actionDescriptor}}', { actionDescriptor: actionTerm })}</span>
            : <span className='border-2 border-foreground/20 text-foreground/70 rounded-md px-2 py-1 inline-flex flex-row items-center gap-2 flex-1 text-sm'><CircleDashed className='w-4 h-4 inline' /> {t('Not Completed')}</span>}
      </div>

      {post.completedAt && <span className='text-xs text-selected/70'>{t('Completed {{date}}', { date: DateTime.fromISO(post.completedAt).toFormat('DD') })}</span>}
    </div>
  )
}

export default PostHeader
