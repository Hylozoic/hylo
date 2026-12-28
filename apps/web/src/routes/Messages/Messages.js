import { cn } from 'util/index'
import React, { useState, useEffect, useRef, useCallback } from 'react'
import { Helmet } from 'react-helmet'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams } from 'react-router-dom'
import { useSelector, useDispatch } from 'react-redux'
import { get, isEmpty } from 'lodash/fp'
import { TextHelpers } from '@hylo/shared'
import { getSocket, sendIsTyping } from 'client/websockets'
import { push } from 'redux-first-history'
import { toast } from 'sonner'
import { messageThreadUrl } from '@hylo/navigation'
import changeQuerystringParam from 'store/actions/changeQuerystringParam'
import isPendingFor from 'store/selectors/isPendingFor'
import fetchPeople from 'store/actions/fetchPeople'
import fetchRecentContacts from 'store/actions/fetchRecentContacts'
import getQuerystringParam from 'store/selectors/getQuerystringParam'
import getMe from 'store/selectors/getMe'
import getMyMemberships from 'store/selectors/getMyMemberships'
import useDraft from 'hooks/useDraft'
import useRefreshOnReturn from 'hooks/useRefreshOnReturn'
import PeopleSelector from './PeopleSelector'
import Header from './Header'
import MessageSection from './MessageSection'
import MessageForm from './MessageForm'
import PeopleTyping from 'components/PeopleTyping'
import SocketSubscriber from 'components/SocketSubscriber'
import { useViewHeader } from 'contexts/ViewHeaderContext'
import { isMobileDevice, isPhoneDevice } from 'util/mobile'
import MessagesMobile from './MessagesMobile'
import { canAddThreadParticipant } from './messageThreadLimits'
import MutedThreadNotice from './MutedThreadNotice'
import ConversationEndedNotice, { isConversationEnded } from './ConversationEndedNotice'
import useCurrentUserReloaded from './useCurrentUserReloaded'
import newThreadErrorMessage from './newThreadErrorMessage'
import { addAttachment } from 'components/AttachmentManager/AttachmentManager.store'

import {
  createMessage,
  fetchMessages,
  fetchThread,
  findOrCreateThread,
  updateMessageText,
  updateThreadReadTime,
  setContactsSearch,
  getContactsList,
  getParticipantsFromQuerystring,
  getTextForCurrentMessageThread,
  getMessages,
  getMessagesHasMore,
  getCurrentMessageThread,
  NEW_THREAD_ID
} from './Messages.store'

import classes from './Messages.module.scss'

// Message stream width control, mirroring the chat room's
const DM_STREAM_WIDTH_KEY = 'hylo-dm-stream-width'
const MIN_DM_STREAM_WIDTH = 400
const DEFAULT_DM_STREAM_WIDTH = 750
const DM_RAIL_WIDTH = 14
const DM_RAIL_SLACK = 40

const Messages = () => {
  const dispatch = useDispatch()
  const location = useLocation()
  const routeParams = useParams()
  const { t, i18n } = useTranslation()
  const { messageThreadId } = routeParams

  // State from mapStateToProps
  const contacts = useSelector(state => getContactsList(state))
  const forParticipants = useSelector(state => getParticipantsFromQuerystring(state, location))
  const prompt = getQuerystringParam('prompt', location)
  const currentUser = useSelector(getMe)
  const memberships = useSelector(getMyMemberships)
  // const messageThreadPending = useSelector(state => isPendingFor(fetchThread, state))
  const messageThread = useSelector(state => getCurrentMessageThread(state, routeParams))
  const messageText = useSelector(state => getTextForCurrentMessageThread(state, routeParams))
  const messagesPending = useSelector(state => isPendingFor(fetchMessages, state))
  const messages = useSelector(state => getMessages(state, routeParams))
  const hasMoreMessages = useSelector(state => getMessagesHasMore(state, { id: messageThreadId }))
  const messageCreatePending = useSelector(state =>
    isPendingFor(createMessage, state) || isPendingFor(findOrCreateThread, state)
  )
  const socket = getSocket()

  // Actions from mapDispatchToProps
  const setContactsSearchAction = useCallback((search) => dispatch(setContactsSearch(search)), [])
  const updateMessageTextAction = useCallback((text) => dispatch(updateMessageText(messageThreadId, text)), [messageThreadId])
  const fetchMessagesAction = useCallback(() => {
    const fetchMessagesCursor = !isEmpty(messages) && messages[0].id
    dispatch(fetchMessages(messageThreadId, { cursor: fetchMessagesCursor }))
  }, [dispatch, messageThreadId, messages])
  const findOrCreateThreadAction = useCallback((participantIds) => dispatch(findOrCreateThread(participantIds)), [dispatch])
  const createMessageAction = useCallback((threadId, text, isNew, attachments) => dispatch(createMessage(threadId, text, isNew, attachments)), [dispatch])
  const changeQuerystringParamAction = useCallback((param, value) => dispatch(changeQuerystringParam(location, param, value)), [location])
  const fetchRecentContactsAction = useCallback(() => dispatch(fetchRecentContacts()), [dispatch])
  // Loads people the picker may offer: members of my groups and, when searching, my
  // connections. PeopleSelector calls it with the typed text.
  const fetchPeopleAction = useCallback((autocomplete) => {
    const search = typeof autocomplete === 'string' && autocomplete.trim() ? autocomplete.trim() : undefined
    if (search) dispatch(fetchRecentContacts({ autocomplete: search }))
    // Always include groupIds to ensure we only show people who share a group
    const groupIds = memberships.map(m => m.group?.id).filter(Boolean)
    if (groupIds.length === 0) return
    return dispatch(fetchPeople({ autocomplete: search, groupIds }))
  }, [dispatch, memberships])
  const updateThreadReadTimeAction = useCallback((threadId, time) => dispatch(updateThreadReadTime(threadId, time)), [dispatch])
  const fetchThreadAction = useCallback(() => dispatch(fetchThread(messageThreadId)), [dispatch, messageThreadId])
  const goToThreadAction = useCallback((threadId) => dispatch(push(messageThreadUrl(threadId))), [dispatch])

  const [forNewThread, setForNewThread] = useState(messageThreadId === NEW_THREAD_ID)
  // Starting a new thread opens the recipient picker immediately
  const [peopleSelectorOpen, setPeopleSelectorOpen] = useState(messageThreadId === NEW_THREAD_ID)
  const [participants, setParticipants] = useState([])
  // Why the last attempt to start a thread failed, shown above the message form
  const [sendError, setSendError] = useState(null)
  const formRef = useRef(null)
  const peopleSelectorRef = useRef(null)
  /** Avoid re-applying server draft whenever draft ORM updates (e.g. after saves). */
  const messageDraftRestoreDoneRef = useRef(false)
  /** Composer had non-empty text this visit (typed or restored) — used to delete server draft when cleared. */
  const messageComposerHadTrimmedContentRef = useRef(false)

  // ── Resizable message stream width (same affordance as the chat room) ────
  const [dmStreamWidth, setDmStreamWidth] = useState(() => {
    const saved = parseInt(window.localStorage.getItem(DM_STREAM_WIDTH_KEY), 10)
    return Number.isFinite(saved) ? Math.max(saved, MIN_DM_STREAM_WIDTH) : DEFAULT_DM_STREAM_WIDTH
  })
  const [dmPaneEl, setDmPaneEl] = useState(null)
  const [dmPaneWidth, setDmPaneWidth] = useState(0)
  const [resizingDmWidth, setResizingDmWidth] = useState(false)
  const dmResizeDragRef = useRef(null)

  useEffect(() => {
    if (!dmPaneEl) return
    const observer = new ResizeObserver(entries => {
      setDmPaneWidth(entries[0]?.contentRect?.width ?? 0)
    })
    observer.observe(dmPaneEl)
    return () => observer.disconnect()
  }, [dmPaneEl])

  const dmAvailableWidth = Math.max(0, dmPaneWidth - DM_RAIL_WIDTH - 4)
  const effectiveDmWidth = dmAvailableWidth ? Math.min(dmStreamWidth, dmAvailableWidth) : dmStreamWidth
  const showDmRail = dmAvailableWidth >= Math.min(dmStreamWidth, DEFAULT_DM_STREAM_WIDTH) + DM_RAIL_SLACK

  const onDmRailPointerDown = useCallback((e) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    dmResizeDragRef.current = { startX: e.clientX, startWidth: effectiveDmWidth }
    setResizingDmWidth(true)
  }, [effectiveDmWidth])

  const onDmRailPointerMove = useCallback((e) => {
    const drag = dmResizeDragRef.current
    if (!drag) return
    const next = Math.min(Math.max(drag.startWidth + e.clientX - drag.startX, MIN_DM_STREAM_WIDTH), dmAvailableWidth)
    setDmStreamWidth(next)
  }, [dmAvailableWidth])

  const onDmRailPointerUp = useCallback(() => {
    if (!dmResizeDragRef.current) return
    dmResizeDragRef.current = null
    setResizingDmWidth(false)
    setDmStreamWidth(width => {
      window.localStorage.setItem(DM_STREAM_WIDTH_KEY, String(Math.round(width)))
      return width
    })
  }, [])

  const isRealThread = messageThreadId && messageThreadId !== NEW_THREAD_ID
  const { loadedData: messageDraftData, isLoaded: messageDraftLoaded, saveDraft: saveMessageDraft, clearDraft: clearMessageDraft } = useDraft({
    type: 'message',
    messageThreadId: isRealThread ? messageThreadId : undefined,
    navigateTo: `/messages/${messageThreadId}`,
    debounceMs: 800,
    skip: !isRealThread || !currentUser
  })

  useEffect(() => {
    // Members of my groups, for the recipient picker
    fetchPeopleAction()

    if (forParticipants) {
      forParticipants.forEach(p => addParticipant(p))
      changeQuerystringParamAction('participants', null)
    }

    if (prompt) {
      updateMessageTextAction(prompt)
      changeQuerystringParamAction('prompt', null)
      focusForm()
    }
  }, [memberships])

  useEffect(() => {
    if (messageThreadId) {
      const newForNewThread = messageThreadId === NEW_THREAD_ID
      setForNewThread(newForNewThread)
      setPeopleSelectorOpen(newForNewThread)
      setSendError(null)
      if (!newForNewThread) {
        fetchThreadAction()
      }
    }
    focusForm()
  }, [messageThreadId])

  useCurrentUserReloaded(() => { if (isRealThread) fetchThreadAction() })

  // Messages that arrived while the socket was down (e.g. the mobile app was in the
  // background) are never pushed to us, so refresh the open thread in place when the
  // person comes back — such as by tapping a push notification for this thread.
  const refreshThread = useRefreshOnReturn(fetchThreadAction, { enabled: !!isRealThread })

  // Navigating to the thread that's already open (e.g. clicking its notification)
  // doesn't change messageThreadId, so the fetch above won't run — refresh here
  const previousLocationRef = useRef(location)
  useEffect(() => {
    const previous = previousLocationRef.current
    previousLocationRef.current = location
    if (
      previous.key !== location.key &&
      previous.pathname === location.pathname &&
      previous.search === location.search
    ) {
      refreshThread()
    }
  }, [location, refreshThread])

  // Clicking anywhere outside the recipient picker closes its dropdown.
  // The dropdown itself portals to document.body, so it needs its own check —
  // treating it as "outside" here would close it on mousedown and swallow the
  // click before the person could be selected.
  useEffect(() => {
    if (!peopleSelectorOpen) return
    const handlePointerDown = (e) => {
      if (e.target.closest?.('[data-people-selector-dropdown]')) return
      if (peopleSelectorRef.current && !peopleSelectorRef.current.contains(e.target)) {
        setPeopleSelectorOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [peopleSelectorOpen])

  useEffect(() => {
    messageDraftRestoreDoneRef.current = false
    messageComposerHadTrimmedContentRef.current = false
  }, [messageThreadId])

  // Load server draft into Redux message text once per thread when the draft loads
  useEffect(() => {
    if (!messageDraftLoaded || messageDraftRestoreDoneRef.current) return
    messageDraftRestoreDoneRef.current = true
    if (!messageDraftData) return
    // Only restore if there's no current text (don't overwrite what user is typing)
    if (!messageText) {
      try {
        const parsed = JSON.parse(messageDraftData)
        updateMessageTextAction(parsed?.text || messageDraftData)
      } catch {
        updateMessageTextAction(messageDraftData)
      }
    }
  }, [messageDraftLoaded, messageDraftData])

  // Debounce-save message text to server as user types; empty string cancels stale saves via useDraft
  useEffect(() => {
    if (!isRealThread || !currentUser) return
    saveMessageDraft(JSON.stringify({ text: messageText || '' }))
  }, [messageText, isRealThread, currentUser, saveMessageDraft])

  // When the user clears the composer after it had content, remove the server draft so
  // navigating away and back does not reload old text.
  useEffect(() => {
    if (!isRealThread || !currentUser) return
    if (messageText?.trim()) {
      messageComposerHadTrimmedContentRef.current = true
      return
    }
    if (!messageComposerHadTrimmedContentRef.current) return
    messageComposerHadTrimmedContentRef.current = false
    clearMessageDraft({ deleteOnServer: true })
  }, [messageText, isRealThread, currentUser, clearMessageDraft])

  const sendMessage = async ({ text, attachments }) => {
    const hasText = text?.trim()
    const hasAttachments = attachments?.length > 0
    if ((!hasText && !hasAttachments) || messageCreatePending) return false
    const messageBody = hasText ? TextHelpers.markdown(text) : ''
    if (forNewThread) {
      setSendError(null)
      try {
        await sendNewMessage(messageBody, attachments)
      } catch (error) {
        // Keep the recipients, text and attachments so the person can fix the list and resend
        setSendError(newThreadErrorMessage(error, participants, t, i18n.language))
        updateMessageTextAction(text)
        attachments?.forEach(attachment => dispatch(addAttachment('message', 'new', attachment)))
        return false
      }
    } else {
      await sendForExisting(messageBody, attachments)
    }
    clearMessageDraft({ deleteOnServer: true })
    setParticipants([])
    return false
  }

  const sendForExisting = (messageBody, attachments) => {
    createMessageAction(messageThreadId, messageBody, false, attachments)
      .then(() => focusForm())
      .catch(() => {
        toast.error(t('Your message could not be sent. Please try again.'))
        // Everyone else may have left in the meantime, which ends the conversation
        fetchThreadAction().catch(() => {})
      })
  }

  const sendNewMessage = async (messageBody, attachments) => {
    const participantIds = participants.map(p => p.id)
    const createThreadResponse = await findOrCreateThreadAction(participantIds)
    if (createThreadResponse?.error) throw createThreadResponse.payload
    const newMessageThreadId = get('payload.data.findOrCreateThread.id', createThreadResponse) ||
      get('data.findOrCreateThread.id', createThreadResponse)
    if (!newMessageThreadId) throw new Error('No message thread was created')
    await createMessageAction(newMessageThreadId, messageBody, true, attachments)
    goToThreadAction(newMessageThreadId)
  }

  const addParticipant = (participant) => {
    setSendError(null)
    setParticipants(prevParticipants => {
      if (!canAddThreadParticipant([...prevParticipants, participant], currentUser?.id)) {
        return prevParticipants
      }
      return [...prevParticipants, participant]
    })
  }

  const removeParticipant = (participant) => {
    setSendError(null)
    setParticipants(prevParticipants =>
      !participant
        ? prevParticipants.slice(0, prevParticipants.length - 1)
        : prevParticipants.filter(p => p.id !== participant.id)
    )
  }

  const focusForm = () => {
    if (formRef.current) {
      // Use preventScroll on mobile to avoid double scrolling (Visual Viewport API handles it)
      if (isMobileDevice()) {
        formRef.current.focus({ preventScroll: true })
      } else {
        formRef.current.focus()
      }
    }
  }

  const conversationEnded = !forNewThread && isConversationEnded(messageThread, currentUser)

  const header = forNewThread
    ? (
      <div ref={peopleSelectorRef}>
        <PeopleSelector
          currentUser={currentUser}
          fetchPeople={fetchPeopleAction}
          fetchDefaultList={fetchRecentContactsAction}
          focusMessage={focusForm}
          setPeopleSearch={setContactsSearchAction}
          people={contacts}
          onFocus={() => setPeopleSelectorOpen(true)}
          onTyping={() => setPeopleSelectorOpen(true)}
          selectedPeople={participants}
          selectPerson={addParticipant}
          removePerson={removeParticipant}
          peopleSelectorOpen={peopleSelectorOpen}
          autoFocus={forNewThread}
          maxParticipantsReached={!canAddThreadParticipant(participants, currentUser?.id)}
        />
      </div>
      )
    : (
      <Header
        messageThread={messageThread}
        currentUser={currentUser}
        threadId={messageThreadId}
      />
      )

  const { setHeaderDetails } = useViewHeader()
  useEffect(() => {
    // Don't set header details on phones - MessagesMobile handles its own header.
    // The recipients/thread header renders inside the conversation column below,
    // so the shared ViewHeader (which spans the inbox too) stays a plain title.
    if (!isPhoneDevice()) {
      setHeaderDetails({
        title: t('Messages'),
        icon: 'Messages',
        search: false
      })
    }
  }, [t])

  // Render mobile version on phones only; tablets use the desktop side-by-side layout
  if (isPhoneDevice()) {
    return (
      <MessagesMobile
        messageThreadId={messageThreadId}
        messageThread={messageThread}
        messages={messages}
        hasMoreMessages={hasMoreMessages}
        messagesPending={messagesPending}
        messageText={messageText}
        messageCreatePending={messageCreatePending}
        currentUser={currentUser}
        socket={socket}
        forNewThread={forNewThread}
        setForNewThread={setForNewThread}
        participants={participants}
        setParticipants={setParticipants}
        peopleSelectorOpen={peopleSelectorOpen}
        setPeopleSelectorOpen={setPeopleSelectorOpen}
        contacts={contacts}
        formRef={formRef}
        focusForm={focusForm}
        sendMessage={sendMessage}
        fetchMessagesAction={fetchMessagesAction}
        updateThreadReadTimeAction={updateThreadReadTimeAction}
        fetchPeopleAction={fetchPeopleAction}
        fetchRecentContactsAction={fetchRecentContactsAction}
        setContactsSearchAction={setContactsSearchAction}
        updateMessageTextAction={updateMessageTextAction}
        addParticipant={addParticipant}
        removeParticipant={removeParticipant}
        sendError={forNewThread ? sendError : null}
        conversationEnded={conversationEnded}
      />
    )
  }

  return (
    <div className={cn('flex flex-col h-full flex-1 min-w-0 w-full', { [classes.messagesOpen]: messageThreadId })}>
      <Helmet>
        <title>Messages | Hylo</title>
      </Helmet>
      {messageThreadId && (
        <div className='flex flex-col h-full w-full min-w-0 px-3'>
          {/* The recipients/thread header belongs to this column only — it must
              not span the inbox list beside it. Styled like ViewHeader: same
              hairline edge and shadow floating above the message stream. */}
          <div className='flex-shrink-0 z-20 -mx-3 px-4 py-2 bg-background border-b border-foreground/[0.08] shadow-header dark:border-transparent dark:shadow-header-dark'>
            {header}
          </div>
          <div
            ref={setDmPaneEl}
            className='relative flex flex-col flex-1 min-h-0 min-w-0'
            style={{ '--dm-stream-width': `${effectiveDmWidth}px` }}
          >
            <div className='relative flex flex-col flex-1 min-h-0 min-w-0'>
              {/* Width rail on the stream's clamp edge, same affordance as chat.
                  Bounded to the list so its bottom hint sits above the input. */}
              {showDmRail && (
                <div
                  role='separator'
                  aria-orientation='vertical'
                  aria-label={t('Adjust message width')}
                  className={cn(
                    'absolute top-0 bottom-0 z-20 flex flex-col items-center justify-between group touch-none select-none',
                    resizingDmWidth ? 'cursor-grabbing' : 'cursor-grab'
                  )}
                  style={{ left: effectiveDmWidth, width: DM_RAIL_WIDTH }}
                  onPointerDown={onDmRailPointerDown}
                  onPointerMove={onDmRailPointerMove}
                  onPointerUp={onDmRailPointerUp}
                  onPointerCancel={onDmRailPointerUp}
                >
                  <div className={cn(
                    'absolute inset-0 rounded-lg transition-colors',
                    resizingDmWidth ? 'bg-[hsl(var(--theme-background)/0.2)]' : 'group-hover:bg-[hsl(var(--theme-background)/0.2)]'
                  )}
                  />
                  <div className={cn(
                    'absolute top-[9px] bottom-[9px] left-1/2 -ml-px border-l-2 border-dashed transition-colors',
                    resizingDmWidth ? 'border-foreground/40' : 'border-transparent group-hover:border-foreground/40'
                  )}
                  />
                  <div className={cn(
                    'relative w-0 h-0 border-x-4 border-x-transparent border-t-[6px] transition-colors',
                    resizingDmWidth ? 'border-t-foreground/60' : 'border-t-foreground/30 group-hover:border-t-foreground/60'
                  )}
                  />
                  <div className={cn(
                    'relative w-0 h-0 border-x-4 border-x-transparent border-b-[6px] transition-colors',
                    resizingDmWidth ? 'border-b-foreground/60' : 'border-b-foreground/30 group-hover:border-b-foreground/60'
                  )}
                  />
                </div>
              )}
              <MessageSection
                socket={socket}
                currentUser={currentUser}
                fetchMessages={fetchMessagesAction}
                messages={messages}
                hasMore={hasMoreMessages}
                pending={messagesPending}
                updateThreadReadTime={updateThreadReadTimeAction}
                messageThread={messageThread}
              />
              <PeopleTyping postId={messageThreadId} className='w-full max-w-[var(--dm-stream-width,9999px)] pl-16 py-1 flex-shrink-0 px-3' />
            </div>
            <div className='flex-shrink-0 pb-3 w-full'>
              {conversationEnded
                ? <ConversationEndedNotice />
                : (
                  <>
                    {messageThread?.isMuted && <MutedThreadNotice />}
                    {forNewThread && sendError && (
                      <p role='alert' data-testid='new-thread-error' className='text-sm text-destructive px-2 pb-2'>{sendError}</p>
                    )}
                    <MessageForm
                      disabled={!messageThreadId && participants.length === 0}
                      onSubmit={sendMessage}
                      onFocus={() => setPeopleSelectorOpen(false)}
                      currentUser={currentUser}
                      ref={formRef}
                      updateMessageText={updateMessageTextAction}
                      messageText={messageText}
                      sendIsTyping={status => isRealThread && sendIsTyping(messageThreadId, status)}
                      pending={messageCreatePending}
                    />
                  </>
                  )}
            </div>
          </div>
          {socket && isRealThread && <SocketSubscriber type='post' id={messageThreadId} />}
        </div>)}
    </div>
  )
}

export default Messages
