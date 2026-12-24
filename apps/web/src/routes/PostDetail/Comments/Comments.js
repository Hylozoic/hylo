import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { func, object, string } from 'prop-types'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector } from 'react-redux'
import { Link } from 'react-router-dom'
import { useResizeDetector } from 'react-resize-detector'
import scrollIntoView from 'scroll-into-view-if-needed'
import ShowMore from './ShowMore'
import Comment from './Comment'
import CommentForm from './CommentForm'
import PeopleTyping from 'components/PeopleTyping'
import { cn, inIframe } from 'util/index'
import createCommentAction from 'store/actions/createComment'
import fetchCommentsAction from 'store/actions/fetchComments'
import { FETCH_COMMENTS } from 'store/constants'
import {
  getComments,
  getHasMoreComments,
  getTotalComments
} from 'store/selectors/getComments'
import getMe from 'store/selectors/getMe'

import classes from './Comments.module.scss'

/**
 * Renders the post comment thread for logged-in users.
 * Anonymous viewers only see a commenter count and a login CTA — no comments are fetched or shown.
 *
 * `layout='chat'` is the thread as a chat beside a live room: it fills its container, the comment
 * box stays at the bottom, comments sit above it with the newest lowest, and it opens scrolled to
 * the newest and stays there as comments arrive, unless the reader has scrolled up to read.
 */
const Comments = ({
  selectedCommentId,
  post,
  slug,
  commentFormRef,
  scrollToBottom,
  onCommentEditingChange,
  layout
}) => {
  const { t } = useTranslation()
  const dispatch = useDispatch()

  const selectorProps = useMemo(() => ({ post }), [post])

  const comments = useSelector(state => getComments(state, selectorProps))
  const commentsPending = useSelector(state => state.pending[FETCH_COMMENTS])
  const currentUser = useSelector(getMe)
  const hasMore = useSelector(state => getHasMoreComments(state, { id: post.id }))
  const total = useSelector(state => getTotalComments(state, { id: post.id }))
  const groupIds = useMemo(() => post.groups?.map(g => g.id).filter(Boolean), [post.groups])

  const cursor = comments.length > 0 ? comments[0].id : null

  const fetchComments = useCallback(() => (
    dispatch(fetchCommentsAction(post.id, { cursor }))
  ), [dispatch, post.id, cursor])

  const isChat = layout === 'chat'
  // A live room's chat is its post's comments, which the room may close, or open only to its hosts
  const roomChatClosed = post?.liveRoom && post.liveRoom.canChat === false
  const roomChatNotice = roomChatClosed && (
    <p className='m-0 py-2 text-center text-xs font-semibold text-foreground/60' role='status' data-testid='comments-room-chat-closed'>
      {post.liveRoom.chat === 'off' ? t('Chat is off in this room') : t('Only hosts can post here')}
    </p>
  )
  const chatList = useRef(null)
  // Whether the reader is at the newest comment; scrolling up to read turns following off
  const following = useRef(true)
  const toNewest = useCallback(() => {
    if (chatList.current) chatList.current.scrollTop = chatList.current.scrollHeight
  }, [])

  const createComment = useCallback(async commentParams => {
    await dispatch(createCommentAction({ post, ...commentParams }))
    following.current = true
    toNewest()
    scrollToBottom?.()
  }, [dispatch, post, scrollToBottom, toNewest])

  const newestId = comments.length > 0 ? comments[comments.length - 1].id : null
  const replies = comments.reduce((sum, comment) => sum + (comment.childComments?.length || 0), 0)
  useLayoutEffect(() => {
    if (isChat && following.current) toNewest()
  }, [isChat, newestId, comments.length, replies, toNewest])

  useEffect(() => {
    if (!currentUser) return
    if (!selectedCommentId || comments.length === 0 || commentsPending) return
    const allIds = comments.flatMap(c => [c.id, ...c.childComments.map(cc => cc.id)])
    if (!allIds.includes(selectedCommentId.toString())) {
      fetchComments()
    }
  }, [currentUser, selectedCommentId, commentsPending, fetchComments])

  const { ref, width } = useResizeDetector({ handleHeight: false })

  const scrollToReplyInput = (elem) => {
    scrollIntoView(elem, { behavior: 'smooth', scrollMode: 'if-needed' })
  }

  const style = {
    width: width + 'px'
  }

  const loginUrl = `/login?returnToUrl=${encodeURIComponent(window.location.pathname + window.location.search)}`
  const commentersTotal = post.commentersTotal || 0

  // Anonymous: count only + invite login. Do not fetch or render comment bodies.
  if (!currentUser) {
    const countLabel = commentersTotal === 0
      ? t('No comments yet')
      : commentersTotal === 1
        ? t('{{count}} person commented', { count: 1 })
        : t('{{count}} people commented', { count: commentersTotal })

    return (
      <div className={classes.comments} ref={ref} data-testid='comments-login-prompt'>
        <p className='text-center text-foreground/70 text-sm mb-3'>{countLabel}</p>
        <Link
          to={loginUrl}
          target={inIframe() ? '_blank' : ''}
          className={cn(classes.signupButton)}
        >
          {t('Log in to see comments')}
        </Link>
      </div>
    )
  }

  const thread = (
    <>
      <ShowMore
        commentsLength={comments.length}
        total={total}
        hasMore={hasMore}
        fetchComments={fetchComments}
      />

      {comments.map(c => (
        <Comment
          key={c.id}
          comment={c}
          slug={slug}
          selectedCommentId={selectedCommentId}
          post={post}
          onReplyThread={scrollToReplyInput}
          onEditingChange={onCommentEditingChange}
        />
      ))}
    </>
  )

  if (isChat) {
    return (
      <div className='flex flex-col h-full min-h-0' ref={ref} data-testid='comments-chat'>
        <div
          ref={chatList}
          onScroll={event => {
            const list = event.currentTarget
            following.current = list.scrollHeight - list.scrollTop - list.clientHeight < 40
          }}
          className='flex-1 min-h-0 overflow-y-auto'
          data-testid='comments-chat-list'
        >
          <div className='min-h-full flex flex-col justify-end pt-2'>{thread}</div>
        </div>
        <div className='CommentFormWrapper relative shrink-0 w-full px-2 pt-1 pb-1 border-t border-foreground/10'>
          {roomChatNotice || (
            <CommentForm
              ref={commentFormRef}
              currentUser={currentUser}
              createComment={createComment}
              groupIds={groupIds}
              postId={post.id}
            />
          )}
          <PeopleTyping className={cn(classes.peopleTyping)} />
        </div>
      </div>
    )
  }

  return (
    <div className={classes.comments} ref={ref}>
      {thread}
      <div className={cn('CommentFormWrapper bg-transparent relative bottom-0 w-full px-4 pb-0 z-10')} style={style}>
        {roomChatNotice || (
          <CommentForm
            ref={commentFormRef}
            currentUser={currentUser}
            createComment={createComment}
            groupIds={groupIds}
            postId={post.id}
          />
        )}
        <PeopleTyping className={cn(classes.peopleTyping)} />
      </div>
    </div>
  )
}

Comments.propTypes = {
  selectedCommentId: string,
  post: object,
  slug: string,
  commentFormRef: object, // ref object from parent (optional)
  scrollToBottom: func,
  onCommentEditingChange: func,
  layout: string
}

export default Comments
