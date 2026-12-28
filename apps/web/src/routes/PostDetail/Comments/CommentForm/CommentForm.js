import isMobile from 'ismobilejs'
import React, { useRef, useCallback, useEffect, useState, useImperativeHandle, forwardRef } from 'react'
import { throttle, isEmpty } from 'lodash/fp'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import { CaseSensitive, SendHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { sendIsTyping } from 'client/websockets'
import AttachmentDropZone from 'components/AttachmentDropZone'
import AttachmentManager from 'components/AttachmentManager'
import { addAttachment, getAttachments, clearAttachments, setAttachments } from 'components/AttachmentManager/AttachmentManager.store'
import Button from 'components/ui/button'
import HyloEditor from 'components/HyloEditor'
import Icon from 'components/Icon'
import Loading from 'components/Loading'
import RoundImage from 'components/RoundImage'
import UploadAttachmentButton from 'components/UploadAttachmentButton'
import getMe from 'store/selectors/getMe'
import { cn, inIframe } from 'util/index'
import { STARTED_TYPING_INTERVAL } from 'util/constants'
import { useSelector, useDispatch } from 'react-redux'
import useDraft, { hasDraftContent, keepAsDraftUnlessPresent } from 'hooks/useDraft'
import useEventCallback from 'hooks/useEventCallback'
import { isMobileDevice } from 'util/mobile'

import classes from './CommentForm.module.scss'

const CommentForm = forwardRef(function CommentForm ({
  createComment,
  className,
  placeholder,
  editorContent,
  groupIds,
  postId
}, ref) {
  const { t } = useTranslation()
  const editor = useRef()
  const dispatch = useDispatch()
  const location = useLocation()
  const { pathname } = location

  const { loadedData, isLoaded, saveDraft, flushSaveDraft, clearDraft } = useDraft({
    type: 'comment',
    postId,
    navigateTo: pathname,
    debounceMs: 1000,
    skip: !postId
  })

  const draftRef = useRef(editorContent || '')

  /**
   * HyloEditor resets the whole document whenever `contentHTML` changes. `loadedData` updates
   * after each debounced save (often with normalized HTML), which was wiping trailing spaces /
   * the last few characters while the user kept typing. Cache the first resolved HTML per post
   * and only use that for the prop — not live `loadedData` after saves.
   */
  const commentEditorInitialHtmlRef = useRef({ postId: null, html: null })

  const [isFocused, setIsFocused] = useState(false)
  const [showToolbar, setShowToolbar] = useState(false)
  const [hasText, setHasText] = useState(hasDraftContent(editorContent))
  const hasUserInteracted = useRef(false)
  const mountTime = useRef(Date.now())
  /** True after the editor has had visible text this visit — delete server draft when cleared. */
  const commentComposerHadContentRef = useRef(false)

  const currentUser = useSelector(getMe)
  const attachments = useSelector(
    // Images and files: the upload button and drag and drop accept both
    state => getAttachments(state, { type: 'comment', id: 'new' }),
    (a, b) => a.length === b.length && a.every((item, index) => item?.url === b[index]?.url)
  )
  const sendIsTypingAction = useCallback((isTyping) => sendIsTyping(postId, isTyping), [postId])
  const addAttachmentAction = useCallback(attachment => dispatch(addAttachment('comment', 'new', attachment)), [dispatch])
  const clearAttachmentsAction = useCallback(() => dispatch(clearAttachments('comment')), [dispatch])

  useEffect(() => {
    commentComposerHadContentRef.current = false
  }, [postId])

  const hyloContentHTML = (() => {
    if (editorContent) return editorContent
    if (!isLoaded) return ''
    if (commentEditorInitialHtmlRef.current.postId !== postId) {
      commentEditorInitialHtmlRef.current = { postId, html: null }
    }
    if (commentEditorInitialHtmlRef.current.html === null) {
      commentEditorInitialHtmlRef.current.html = loadedData || ''
    }
    return commentEditorInitialHtmlRef.current.html
  })()

  useEffect(() => {
    if (!isLoaded) return
    const draft = editorContent ?? commentEditorInitialHtmlRef.current.html ?? ''
    draftRef.current = draft
    setHasText(hasDraftContent(draft))
    if (editor.current) {
      editor.current.setContent(draft)
    }
  }, [editorContent, isLoaded, postId])

  const startTyping = useCallback(throttle(STARTED_TYPING_INTERVAL, () => {
    sendIsTypingAction(true)
  }), [])

  /** True while this form is still open on the post a comment was sent to. */
  const isStillOnPost = useEventCallback(target => !!editor.current && String(target.postId) === String(postId))

  /**
   * Puts a comment that failed to send back into the composer (unless something
   * new has been typed there), re-saves its draft and offers a retry. After the
   * form has moved to another post, or closed, the comment is kept as its own
   * post's draft instead.
   */
  const handleCommentFailed = useEventCallback((text, submittedAttachments, target) => {
    const stillOnPost = isStillOnPost(target)
    const composerIsEmpty = stillOnPost && editor.current.isEmpty()
    if (composerIsEmpty) {
      editor.current.setContent(text)
      draftRef.current = text
      setHasText(hasDraftContent(text))
      commentComposerHadContentRef.current = true
      // Images and files both go back, replacing the (empty) composer's attachments
      dispatch(setAttachments('comment', 'new', null, submittedAttachments))
      // Forced: the send already deleted the server draft, but a failed optimistic
      // comment rolls the local copy back, which would dedupe a plain save away
      flushSaveDraft(text, { force: true })
    } else if (!stillOnPost) {
      keepAsDraftUnlessPresent(dispatch, { type: 'comment', postId: target.postId, navigateTo: target.navigateTo }, text)
    }

    toast.error(t('Your comment couldn\'t be sent'), {
      action: {
        label: t('Try Again'),
        onClick: () => retryComment(text, submittedAttachments, target, composerIsEmpty)
      }
    })
  })

  const retryComment = useEventCallback((text, submittedAttachments, target, restoredToComposer) => {
    if (restoredToComposer && isStillOnPost(target)) {
      handleSubmit(editor.current.getHTML())
    } else {
      sendComment(text, submittedAttachments, target)
    }
  })

  /** Sends through the post's own createComment, since this form may move to another post before it settles. */
  const sendComment = useEventCallback((text, submittedAttachments, target = { postId, createComment, navigateTo: pathname }) => {
    Promise.resolve(target.createComment({ text, attachments: submittedAttachments }))
      .catch(() => handleCommentFailed(text, submittedAttachments, target))
  })

  const handleSubmit = useCallback(contentHTML => {
    if (editor?.current && isEmpty(attachments) && editor.current.isEmpty()) {
      window.alert(t('You need to include text to post a comment'))
      return true
    }

    editor.current.clearContent()
    startTyping.cancel()
    sendIsTypingAction(false)
    sendComment(contentHTML, attachments)
    clearAttachmentsAction()
    draftRef.current = ''
    commentComposerHadContentRef.current = false
    clearDraft()

    return true
  }, [attachments, clearAttachmentsAction, clearDraft, sendComment, sendIsTypingAction, startTyping])

  const handleEditorUpdate = useCallback(async (html) => {
    startTyping()
    setHasText(hasDraftContent(html))
    if (hasDraftContent(html)) {
      commentComposerHadContentRef.current = true
      draftRef.current = html
      saveDraft(html)
      return
    }
    draftRef.current = ''
    // Empty HTML: cancel any pending debounced save (useDraft) then remove server draft if user had content
    saveDraft(html)
    if (commentComposerHadContentRef.current) {
      commentComposerHadContentRef.current = false
      await clearDraft({ deleteOnServer: true })
    }
  }, [saveDraft, clearDraft, startTyping])

  const placeholderText = placeholder || t('Add a comment...')

  // Track user interactions to distinguish between automatic and user-initiated focus
  useEffect(() => {
    const handleUserInteraction = () => {
      hasUserInteracted.current = true
    }

    // Listen for any user interaction
    document.addEventListener('touchstart', handleUserInteraction, { once: true, passive: true })
    document.addEventListener('mousedown', handleUserInteraction, { once: true, passive: true })

    return () => {
      document.removeEventListener('touchstart', handleUserInteraction)
      document.removeEventListener('mousedown', handleUserInteraction)
    }
  }, [])

  const handleFocus = useCallback(() => {
    // On mobile, only prevent automatic focus (within first 500ms after mount or before user interaction)
    // Allow user-initiated focus so they can tap to open the keyboard
    if (isMobileDevice() && editor?.current) {
      const timeSinceMount = Date.now() - mountTime.current
      const isAutomaticFocus = !hasUserInteracted.current && timeSinceMount < 500

      if (isAutomaticFocus) {
        // This is an automatic focus - prevent it
        editor.current.blur()
        return
      }

      // On iOS/iPadOS, the virtual keyboard doesn't shrink the layout viewport,
      // so the comment form can end up hidden behind the keyboard. Scroll it to
      // the bottom of the visual viewport (just above the keyboard) after a
      // delay to let the keyboard finish animating.
      setTimeout(() => {
        const formEl = editor.current?.view?.dom?.closest?.('.CommentForm')
        if (formEl) {
          formEl.scrollIntoView({ behavior: 'smooth', block: 'end' })
        }
      }, 400)
    }
    setIsFocused(true)
  }, [])

  useImperativeHandle(ref, () => ({
    focus: () => {
      editor.current?.focus?.()
    },
    hasUnsavedContent: () => {
      const html = editor.current?.getHTML?.() ?? draftRef.current ?? ''
      if (hasDraftContent(html)) return true
      if (attachments.length > 0) return true
      return false
    },
    flushSaveDraft: async () => {
      const html = editor.current?.getHTML?.() ?? draftRef.current ?? ''
      if (!hasDraftContent(html)) return
      await flushSaveDraft(html, { force: true })
    },
    discardDraft: async () => {
      editor.current?.clearContent?.()
      draftRef.current = ''
      commentComposerHadContentRef.current = false
      await clearDraft()
      clearAttachmentsAction()
    }
  }), [attachments.length, clearAttachmentsAction, clearDraft, flushSaveDraft])

  const focusEditorFromContainerTap = useCallback(event => {
    if (!currentUser) return
    if (event.target.closest('button, a, [data-testid="upload-button"]')) return
    if (event.target.closest('.ProseMirror')) return
    editor?.current?.focus()
  }, [editor, currentUser])

  return (
    <>
      <AttachmentDropZone
        type='comment'
        id='new'
        groupIds={groupIds}
        onAttachment={addAttachmentAction}
        disabled={!currentUser}
        className='w-full'
      >
        <div
          className={cn(
            'CommentForm flex flex-col items-start justify-between bg-input items-center rounded-lg p-2 border-2 border-transparent',
            { 'border-2 border-focus': isFocused },
            className
          )}
        >
          <div
            className={cn('ml-0 mr-0 w-full cursor-text flex items-center overflow-x-hidden', { [classes.disabled]: !currentUser })}
            onMouseDown={focusEditorFromContainerTap}
            onTouchStart={focusEditorFromContainerTap}
          >
            {currentUser
              ? <RoundImage url={currentUser.avatarUrl} small className='w-6 h-6' />
              : <Icon name='Person' className={classes.anonymousImage} dataTestId='icon-Person' />}

            <HyloEditor
              contentHTML={hyloContentHTML}
              onAltEnter={handleSubmit}
              containerClassName='min-w-0'
              className='w-full min-w-0 max-h-[200px] overflow-y-auto cursor-text [&_.ProseMirror]:w-full'
              groupIds={groupIds}
              suggestParentMembers
              readOnly={!currentUser}
              blurOnScroll={false}
              onUpdate={handleEditorUpdate}
              onFocus={handleFocus}
              onBlur={() => setIsFocused(false)}
              placeholder={placeholderText}
              showMenu={showToolbar}
              ref={editor}
            />

            {!currentUser
              ? (
                <Link
                  to={`/login?returnToUrl=${encodeURIComponent(window.location.pathname + window.location.search)}`}
                  target={inIframe() ? '_blank' : ''}
                  className={classes.signupButton}
                >
                  {t('Sign up to reply')}
                </Link>
                )
              : (
                <div className='flex items-center gap-2'>
                  <button
                    type='button'
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setShowToolbar(v => !v)}
                    className={cn(
                      'flex items-center justify-center w-6 h-6 p-0 shrink-0 rounded-md transition-colors',
                      showToolbar
                        ? 'bg-foreground/15 text-foreground'
                        : 'text-foreground-muted hover:text-foreground hover:bg-foreground/5'
                    )}
                    aria-label={t('Toggle formatting toolbar')}
                    aria-pressed={showToolbar}
                    data-testid='comment-toolbar-toggle'
                  >
                    <CaseSensitive className='w-5 h-5' />
                  </button>
                  <UploadAttachmentButton
                    type='comment'
                    id='new'
                    groupIds={groupIds}
                    allowMultiple
                    onSuccess={addAttachmentAction}
                    customRender={renderProps => (
                      <UploadButton {...renderProps} className='flex items-center justify-center w-6 h-6 p-0 hover:bg-focus' />
                    )}
                  />
                  <div>
                    <Button
                      variant='ghost'
                      size='icon'
                      onClick={() => handleSubmit(editor.current.getHTML())}
                      className='bg-selected text-foreground hover:scale-102 focus-visible:outline-none'
                      tooltip={hasText || attachments.length > 0 ? t('Send') : t('You need to include text to post a comment')}
                      aria-label={t('Send')}
                    >
                      <SendHorizontal size={18} color='white' />
                    </Button>
                  </div>
                </div>
                )}
          </div>
          {currentUser && (
            <>
              <AttachmentManager type='comment' id='new' groupIds={groupIds} attachmentType='image' />
              <AttachmentManager type='comment' id='new' groupIds={groupIds} attachmentType='file' />
            </>
          )}
        </div>
      </AttachmentDropZone>
      <p className='text-xs text-foreground-muted text-end'>
        {!isMobile.any && (navigator.platform.includes('Mac') ? t('Press Option-Enter to comment') : t('Press Alt-Enter to comment'))}
      </p>
    </>
  )
})

function UploadButton ({
  onClick,
  loading,
  className
}) {
  return (
    <div onClick={onClick} className={className} data-testid='upload-button'>
      {loading && <Loading type='inline' className={classes.uploadButtonLoading} />}
      {!loading && <Icon name='AddImage' className={classes.uploadButtonIcon} />}
    </div>
  )
}

export default CommentForm
