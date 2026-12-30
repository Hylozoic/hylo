import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch, useSelector, useStore } from 'react-redux'
import { useLocation } from 'react-router-dom'
import { push } from 'redux-first-history'
import { getSocket, socketUrl } from 'client/websockets.js'
import reportSocketSubscribeFailure from 'client/reportSocketSubscribeFailure'
import useRouteParams from 'hooks/useRouteParams'
import {
  receiveThread,
  receiveMessage,
  receiveMessageUpdated,
  receiveComment,
  receiveNotification,
  receivePost,
  receiveOpenJoinRequestCount,
  receiveFundingRoundVotes
} from './SocketListener.store'
import fetchGroupViews from 'store/actions/fetchGroupViews'
import orm from 'store/models'
import getMe from 'store/selectors/getMe'
import {
  addUserTyping,
  clearUserTyping
} from 'components/PeopleTyping/PeopleTyping.store'
import { addMemberPresent, removeMemberPresent, setRoomPresence } from 'routes/ChatRoom/RoomPresence.store'
import getGroupForSlug from 'store/selectors/getGroupForSlug'
import { refreshBadgeCounts } from 'util/badgeRefresh'
import { showMessageToast, showNotificationToast } from './directToasts'

const SocketListener = (props) => {
  const dispatch = useDispatch()
  const store = useStore()
  const { t } = useTranslation()
  const tRef = useRef(t)
  const location = useLocation()
  const locationRef = useRef(location)
  const routeParams = useRouteParams()
  const group = useSelector(state => getGroupForSlug(state, routeParams.groupSlug))
  const currentUser = useSelector(getMe)
  const currentUserId = currentUser?.id

  // Need to keep the location up to date without causing handlers to rerender and us to reconnect to the sockets on every location change
  useEffect(() => {
    locationRef.current = location
  }, [location])

  // Same for the language: a toast uses the current one, and changing it doesn't reconnect the sockets
  useEffect(() => {
    tRef.current = t
  }, [t])

  const { toastMessage, toastNotification } = useMemo(() => {
    const open = url => dispatch(push(url))

    return {
      toastMessage: (message, { isMuted, sender }) => {
        if (isActiveThread(locationRef.current, message)) return
        const { MessageThread, Person } = orm.session(store.getState().orm)
        if (isMuted || MessageThread.withId(message.messageThread)?.isMuted) return
        showMessageToast(message, { t: tRef.current, sender: sender || Person.withId(message.creator), open })
      },
      toastNotification: notification =>
        showNotificationToast(notification, { t: tRef.current, pathname: locationRef.current.pathname, open })
    }
  }, [dispatch, store])

  const handlers = useMemo(() => ({
    commentAdded: data => dispatch(receiveComment(data)),
    groupUpdated: (data) => {
      if (!group?.id || !data?.groupId) return
      if (String(data.groupId) !== String(group.id)) return
      if (data?.updatedByUserId && String(data.updatedByUserId) === String(currentUser?.id)) return
      dispatch(fetchGroupViews(group.id))
    },
    messageAdded: (data) => {
      const message = convertToMessage(data)
      dispatch(receiveMessage(message, {
        bumpUnreadCount: !isActiveThread(locationRef.current, data),
        isMuted: data.isMuted
      }))
      toastMessage(message, { isMuted: data.isMuted })
    },
    messageUpdated: data => dispatch(receiveMessageUpdated(convertToMessage(data))),
    newNotification: data => {
      dispatch(receiveNotification(data))
      toastNotification(data)
    },
    openJoinRequestCountUpdated: (data) => {
      if (data?.groupId == null || data?.openJoinRequestCount == null) return
      dispatch(receiveOpenJoinRequestCount(data.groupId, data.openJoinRequestCount))
    },
    // Use the post's group from the socket payload — not the currently viewed group.
    // Space posts are also pushed to the parent room so the parent menu can badge
    // without joining every space room.
    fundingRoundVotesUpdated: data => {
      if (!data?.posts?.length) return
      dispatch(receiveFundingRoundVotes(data, currentUser?.id))
    },
    newPost: data => {
      const postGroupId = data?.groups?.[0]?.id
      if (!postGroupId) return
      dispatch(receivePost(data, postGroupId))
    },
    newThread: data => {
      const thread = convertToThread(data)
      dispatch(receiveThread(thread))
      const message = thread.messages[thread.messages.length - 1]
      if (!message) return
      const sender = thread.participants?.find(({ id }) => String(id) === String(message.creator))
      toastMessage(message, { isMuted: data.isMuted, sender })
    },
    userTyping: ({ userId, userName, isTyping, groupId, postId }) => {
      isTyping ? dispatch(addUserTyping(userId, userName, { groupId, postId })) : dispatch(clearUserTyping(userId))
    },
    // Live room rosters (see RoomPresence.store)
    roomPresence: ({ groupId, members }) => dispatch(setRoomPresence(groupId, members)),
    memberPresent: ({ groupId, member }) => dispatch(addMemberPresent(groupId, member)),
    memberAway: ({ groupId, userId }) => dispatch(removeMemberPresent(groupId, userId))
  }), [currentUser?.id, dispatch, group?.id, toastMessage, toastNotification])

  useEffect(() => {
    const socket = getSocket()
    // The user room needs a session: logged-out visitors to public pages would
    // only get "Unauthorized" back
    const isLoggedIn = !!currentUserId
    // Re-subscribe the user room on every (re)connection — after a server
    // restart the socket comes back but its room memberships do not
    const resubscribe = () => reconnect(socket)
    // Pushes sent while disconnected are lost, so the badges they would have
    // bumped are refetched
    const handleReconnect = () => {
      reconnect(socket)
      refreshBadgeCounts(dispatch)
    }
    if (isLoggedIn) {
      reconnect(socket)
      socket.on('connect', resubscribe)
      socket.on('reconnect', handleReconnect)
    }

    Object.keys(handlers).forEach(socketEvent =>
      socket.on(socketEvent, handlers[socketEvent]))

    return () => {
      if (isLoggedIn) {
        socket.off('connect', resubscribe)
        socket.off('reconnect', handleReconnect)
        socket.post(socketUrl('/noo/user/unsubscribe'))
      }
      Object.keys(handlers).forEach(socketEvent =>
        socket.off(socketEvent, handlers[socketEvent]))
    }
  }, [dispatch, handlers, currentUserId])

  const reconnect = (socket) => {
    if (process.env.NODE_ENV === 'development') {
      console.log('connecting SocketListener...')
    }

    socket.post(socketUrl('/noo/user/subscribe'), (body, jwr) =>
      reportSocketSubscribeFailure('SocketListener', body, jwr))
  }

  return null
}

export default SocketListener

// Helper functions
function convertToThread (data) {
  if (data.createdAt) {
    return {
      ...data,
      createdAt: new Date(data.createdAt).toString(),
      updatedAt: new Date(data.updatedAt).toString(),
      messages: data.messages.map(({ id, createdAt, text, creator, attachments }) => ({
        id,
        text,
        creator,
        attachments,
        createdAt: new Date(createdAt).toString(),
        messageThread: data.id
      })),
      unreadCount: 1
    }
  }

  const { id, created_at: createdAt, updated_at: updatedAt, people, comments } = data
  return {
    id,
    createdAt: new Date(createdAt).toString(),
    updatedAt: new Date(updatedAt).toString(),
    participants: people.map(({ id, name, avatar_url: avatarUrl }) => ({ id, name, avatarUrl })),
    messages: comments.map(c => convertToMessage({ message: c, postId: id })),
    unreadCount: 1
  }
}

function convertToMessage (data) {
  if (data.createdAt) {
    return {
      ...data,
      createdAt: new Date(data.createdAt).toString(),
      editedAt: data.editedAt ? new Date(data.editedAt).toString() : undefined
    }
  }

  const { message: { id, created_at: createdAt, edited_at: editedAt, text, user_id: userId }, postId } = data
  return {
    id,
    createdAt: new Date(createdAt).toString(),
    editedAt: editedAt ? new Date(editedAt).toString() : undefined,
    text,
    creator: userId,
    messageThread: postId
  }
}

function isActiveThread (location, data) {
  const [namespace, id] = location.pathname.split('/').slice(1, 3)
  return namespace === 'messages' && data.messageThread === id
}
