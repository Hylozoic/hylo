import { cn } from 'util/index'
import { Check, Flag, Pencil, Trash2, X } from 'lucide-react'
import React, { useCallback } from 'react'
import { Link, useParams } from 'react-router-dom'
import { filter, isFunction, isEmpty } from 'lodash/fp'
import { useTranslation } from 'react-i18next'
import { TextHelpers, DateTimeHelpers } from '@hylo/shared'
import { personUrl } from '@hylo/navigation'
import scrollIntoView from 'scroll-into-view-if-needed'
import Avatar from 'components/Avatar'
import ClickCatcher from 'components/ClickCatcher'
import CardFileAttachments from 'components/CardFileAttachments'
import CardImageAttachments from 'components/CardImageAttachments'
import CommentForm from '../CommentForm'
import EmojiRow from 'components/EmojiRow'
import FlagGroupContent from 'components/FlagGroupContent'
import HyloEditor from 'components/HyloEditor'
import HyloHTML from 'components/HyloHTML/HyloHTML'
import Icon from 'components/Icon'
import ShowMore from '../ShowMore'
import Tooltip from 'components/Tooltip'
import styles from './Comment.module.scss'
import { useDispatch, useSelector } from 'react-redux'
import { useEffectiveGroupSlug } from 'contexts/SpaceGroupContext'
import getGroupForSlug from 'store/selectors/getGroupForSlug'
import createComment from 'store/actions/createComment'
import updateComment from 'store/actions/updateComment'
import deleteComment from 'store/actions/deleteComment'
import fetchChildComments from 'store/actions/fetchChildComments'
import { getHasMoreChildComments, getTotalChildComments } from 'store/selectors/getChildComments'
import getMe from 'store/selectors/getMe'
import getResponsibilitiesForGroup from 'store/selectors/getResponsibilitiesForGroup'
import { RESP_MANAGE_CONTENT } from 'store/constants'
import { INITIAL_SUBCOMMENTS_DISPLAYED } from 'util/constants'
import { getLocaleFromLocalStorage } from 'util/locale'

// A comment report goes to the group being viewed if the post is in it (or in one of its spaces),
// else to the post's first group. Null when the post is in no group.
export function getReportGroup (viewedGroup, postGroups = []) {
  const isViewedGroup = g => [g.id, g.parentId].some(id => id && String(id) === String(viewedGroup?.id))
  return postGroups.some(isViewedGroup) ? viewedGroup : postGroups[0] || null
}

// Enter and Space activate the comment actions like a button
function activateOnKey (event) {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  event.currentTarget.click()
}

function Comment ({
  comment,
  onReplyComment,
  selectedCommentId,
  slug,
  post,
  onEditingChange
}) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const routeParams = useParams()
  const commentRef = React.useRef()
  const editor = React.useRef()
  // Prevent re-scrolling to the same comment when the component re-renders (e.g. due to a
  // comments refetch or parent state change) while selectedCommentId hasn't actually changed.
  const hasScrolledToComment = React.useRef(false)
  const [edited, setEdited] = React.useState(false)
  const [editing, setEditing] = React.useState(false)
  const [showActions, setShowActions] = React.useState(false)
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = React.useState(false)
  const [reporting, setReporting] = React.useState(false)

  const currentUser = useSelector(state => getMe(state))
  const group = useSelector(state => getGroupForSlug(state, routeParams.groupSlug))
  const viewedGroupSlug = useEffectiveGroupSlug()
  const viewedGroup = useSelector(state => getGroupForSlug(state, viewedGroupSlug))
  const reportGroup = getReportGroup(viewedGroup, post?.groups)
  const groupIds = React.useMemo(() => post?.groups?.map(g => g.id).filter(Boolean), [post?.groups])
  const responsibilities = useSelector(state =>
    getResponsibilitiesForGroup(state, { person: currentUser, groupId: group?.id })
  ).map(r => r.title)
  const canModerate = currentUser && responsibilities && responsibilities.includes(RESP_MANAGE_CONTENT)

  React.useEffect(() => {
    if (selectedCommentId === comment.id && !hasScrolledToComment.current) {
      hasScrolledToComment.current = true
      setTimeout(handleScrollToComment, 500)
    }
  }, [selectedCommentId, comment.id])

  React.useEffect(() => {
    if (!onEditingChange || !editing) return
    onEditingChange(true)
    return () => onEditingChange(false)
  }, [editing, onEditingChange])

  const deleteCommentWithConfirm = useCallback((commentId, text) => {
    return window.confirm(text) && dispatch(deleteComment(commentId))
  }, [])

  const handleEditComment = useCallback(() => {
    setShowActions(false)
    setEditing(true)
  }, [])

  const discardEdit = useCallback(() => {
    setEditing(false)
    editor.current?.setContent(comment.text)
  }, [comment.text])

  const handleEditCancel = useCallback(() => {
    discardEdit()
    return true
  }, [discardEdit])

  const handleEditCancelClick = useCallback((event) => {
    event.stopPropagation()
    if (window.confirm(t('Do you want to discard your edit?'))) {
      discardEdit()
    }
  }, [discardEdit, t])

  const handleEditSave = useCallback(contentHTML => {
    if (editor?.current && editor.current.isEmpty()) {
      return true
    }
    dispatch(updateComment(comment.id, contentHTML))
    setEditing(false)
    setEdited(true)
    return true
  }, [comment.id, dispatch])

  const handleEditSaveClick = useCallback((event) => {
    event.stopPropagation()
    if (editor?.current) {
      handleEditSave(editor.current.getHTML())
    }
  }, [handleEditSave])

  const handleScrollToComment = useCallback(() => {
    if (commentRef.current) {
      const { bottom, top } = commentRef.current.getBoundingClientRect()
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight

      if (bottom < 0 || bottom > viewportHeight || top < 0) {
        scrollIntoView(commentRef.current, { block: 'center' })
      }
    }
  }, [])

  const handleEmojiPickerOpen = useCallback((isOpen) => {
    setIsEmojiPickerOpen(isOpen)
    setShowActions(isOpen)
  }, [])

  const handleDropdownItemClick = useCallback((onClick) => () => {
    onClick()
  }, [])

  const { id, creator, createdAt, editedAt, text, attachments } = comment
  const timestamp = DateTimeHelpers.humanDate(createdAt)
  const editedTimestamp = (editedAt || edited) ? t('edited') + ' ' + DateTimeHelpers.humanDate(editedAt) : false
  const isCreator = currentUser && (comment.creator.id === currentUser.id)
  const profileUrl = personUrl(creator.id, slug)
  const dropdownItems = filter(item => isFunction(item.onClick), [
    {},
    { icon: <Flag className='w-5 h-5 text-foreground' />, id: 'Report', label: t('Report comment'), onClick: !isCreator && reportGroup ? () => setReporting(true) : null },
    { icon: <Pencil className='w-5 h-5 text-foreground' />, id: 'Edit', label: t('Edit'), onClick: isCreator && handleEditComment },
    { icon: <Trash2 className='w-5 h-5 text-destructive' />, id: 'Delete', label: t('Delete'), onClick: isCreator ? () => deleteCommentWithConfirm(comment.id, t('Are you sure you want to delete this comment')) : null, red: true },
    { icon: <Trash2 className='w-5 h-5 text-destructive' />, id: 'Remove', label: t('Remove'), onClick: !isCreator && canModerate ? () => deleteCommentWithConfirm(comment.id, t('Are you sure you want to remove this comment?')) : null, red: true }
  ])

  return (
    <div
      ref={commentRef}
      // px collapses on phones so the avatar sits on the post's own left edge —
      // the extra indent doubled up with the column's padding on a narrow screen
      className={cn('CommentContainer px-4 max-sm:px-0 py-1 mb-1', { [styles.selectedComment]: selectedCommentId === comment.id })}
      onMouseEnter={() => { if (!editing) setShowActions(true) }}
      onMouseLeave={() => { if (!isEmojiPickerOpen) { setShowActions(false) } }}
    >
      <div className='flex flex-row items-center justify-between w-full'>
        <div className='flex flex-row items-center'>
          <Avatar avatarUrl={creator.avatarUrl} personId={creator.id} url={profileUrl} medium />
          <Link to={profileUrl} className='text-sm font-bold ml-2 text-foreground'>{creator.name}</Link>
        </div>
        <div>
          <span className='text-xs text-foreground-muted pl-2' data-tooltip-id={`dateTip-${comment.id}`} data-tooltip-content={DateTimeHelpers.toDateTime(createdAt, { locale: getLocaleFromLocalStorage() }).toFormat('D t ZZZZ')}>
            {timestamp}
          </span>
          {(editedTimestamp) && (
            <span className={styles.timestamp} data-tooltip-id={`dateTip-${comment.id}`} data-tooltip-content={DateTimeHelpers.toDateTime(editedAt, { locale: getLocaleFromLocalStorage() }).toFormat('D t ZZZZ')}>
              ({editedTimestamp})
            </span>
          )}
        </div>
        <div className={styles.upperRight}>
          {currentUser && !editing && (
            <div className={cn(styles.commentActions, { [styles.showActions]: showActions })}>
              <div className={cn(styles.commentAction)} onClick={onReplyComment} onKeyDown={activateOnKey} role='button' tabIndex={0} aria-label={t('Reply')} data-tooltip-content={t('Reply')} data-tooltip-id={`reply-tip-${id}`}>
                <Icon name='Replies' />
              </div>
              {dropdownItems.map(item => (
                <div key={item.id} className={styles.commentAction} onClick={handleDropdownItemClick(item.onClick)} onKeyDown={activateOnKey} role='button' tabIndex={0} aria-label={item.label}>
                  {React.isValidElement(item.icon)
                    ? React.cloneElement(item.icon, { 'data-testid': item.id })
                    : <Icon name={item.icon} dataTestId={item.id} />}
                </div>
              ))}
              <EmojiRow
                alignLeft
                className={cn(styles.emojis, styles.hiddenReactions)}
                comment={comment}
                currentUser={currentUser}
                post={post}
                onOpenChange={handleEmojiPickerOpen}
              />
            </div>
          )}
        </div>
      </div>
      {reporting && (
        <FlagGroupContent
          type='comment'
          linkData={{ id: post.id, commentId: id, slug: reportGroup.slug, type: 'comment' }}
          groupNames={post.groups.map(g => g.name)}
          onClose={() => setReporting(false)}
        />
      )}
      {attachments &&
        <div>
          <CardImageAttachments attachments={attachments} linked className={styles.images} />
          <CardFileAttachments attachments={attachments} className={styles.files} />
        </div>}
      {editing && (
        <div className={styles.editingContainer}>
          <HyloEditor
            className={styles.editing}
            contentHTML={text}
            groupIds={groupIds}
            onEscape={handleEditCancel}
            onEnter={handleEditSave}
            blurOnScroll={false}
            ref={editor}
          />
          <div className={styles.editActions}>
            <Check
              className={styles.editActionIcon}
              onClick={handleEditSaveClick}
              data-testid='Save'
            />
            <X
              className={styles.editActionIcon}
              onClick={handleEditCancelClick}
              data-testid='Cancel'
            />
          </div>
        </div>
      )}
      {!editing && (
        <>
          <ClickCatcher groupSlug={slug}>
            <HyloHTML className={cn('ml-[40px]', styles.text)} html={text} />
          </ClickCatcher>
          <EmojiRow
            className={cn(styles.emojis, { [styles.noEmojis]: !comment.commentReactions || comment.commentReactions.length === 0 })}
            pillClassName='m-0 mr-1 mb-0 py-0.5 px-2 h-[26px] rounded-full text-xs items-center'
            comment={comment}
            currentUser={currentUser}
            post={post}
          />
        </>
      )}
    </div>
  )
}

export default function CommentWithReplies (props) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const { comment, post, onReplyThread } = props
  const groupIds = React.useMemo(() => post?.groups?.map(g => g.id).filter(Boolean), [post?.groups])
  const childCommentsTotal = useSelector(state => getTotalChildComments(state, { id: comment.id }))
  const hasMoreChildComments = useSelector(state => getHasMoreChildComments(state, { id: comment.id }))

  const [replying, setReplying] = React.useState(false)
  const [triggerReplyAction, setTriggerReplyAction] = React.useState(false)
  const [prefillEditor, setPrefillEditor] = React.useState(null)
  const [showLatestOnly, setShowLatestOnly] = React.useState(true)
  const [newCommentsAdded, setNewCommentsAdded] = React.useState(0)

  const replyBox = React.useRef()

  const onReplyComment = (e, toMember) => {
    setReplying(true)
    setTriggerReplyAction(true)
    setPrefillEditor(toMember
      ? `<p>${TextHelpers.mentionHTML(toMember)}&nbsp;</p>`
      : '')
  }

  React.useEffect(() => {
    if (onReplyThread && triggerReplyAction && replyBox.current) {
      onReplyThread(replyBox.current)
      setTriggerReplyAction(false)
    }
  }, [triggerReplyAction])

  const cursor = !isEmpty(comment.childComments) && comment.childComments[0].id
  const fetchChildCommentsHandler = useCallback(() => {
    setShowLatestOnly(false)
    dispatch(fetchChildComments(comment.id, { cursor }))
  }, [comment.id, cursor, dispatch])

  const createCommentHandler = React.useCallback((commentParams) => {
    return dispatch(createComment({
      post,
      parentCommentId: comment.id,
      ...commentParams
    })).then(() => {
      setNewCommentsAdded(prev => prev + 1)
    })
  }, [comment.id, post, dispatch])

  let childComments = comment.childComments

  if (showLatestOnly) {
    childComments = childComments.slice(-1 * (INITIAL_SUBCOMMENTS_DISPLAYED + newCommentsAdded))
  }

  return (
    <div className='CommentOuterContainer px-4 pb-1'>
      <Comment {...props} onReplyComment={onReplyComment} />
      {childComments && (
        <div className='ml-6'>
          <div className={styles.moreWrap}>
            <ShowMore
              commentsLength={childComments.length}
              total={childCommentsTotal + newCommentsAdded}
              hasMore={hasMoreChildComments}
              fetchComments={fetchChildCommentsHandler}
            />
          </div>
          {childComments.map(c => (
            <Comment
              key={c.id}
              {...props}
              comment={c}
              onReplyComment={(e) => onReplyComment(e, c.creator)}
              onEditingChange={props.onEditingChange}
            />
          ))}
        </div>
      )}
      {replying && (
        <div className={styles.replybox} ref={replyBox}>
          <CommentForm
            createComment={createCommentHandler}
            placeholder={`${t('Reply to')} ${comment.creator.name}`}
            editorContent={prefillEditor}
            groupIds={groupIds}
            postId={post?.id}
            focusOnRender
          />
        </div>
      )}
      <Tooltip id={`reply-tip-${comment.id}`} />
      <Tooltip
        delay={550}
        id={`dateTip-${comment.id}`}
        position='left'
      />
    </div>
  )
}
