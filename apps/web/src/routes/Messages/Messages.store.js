import { createSelector } from 'reselect'
import { createSelector as ormCreateSelector } from 'redux-orm'
import { get, some, isEmpty, castArray, includes, pick, uniqueId, uniqBy, sortBy } from 'lodash/fp'
import { AnalyticsEvents } from '@hylo/shared'
import orm from 'store/models'
import { toRefArray } from 'util/reduxOrmMigration'
import {
  FETCH_MESSAGES,
  FETCH_THREAD,
  FETCH_THREADS,
  UPDATE_THREAD_READ_TIME,
  MARK_THREAD_UNREAD,
  LEAVE_MESSAGE_THREAD,
  MUTE_MESSAGE_THREAD,
  UNMUTE_MESSAGE_THREAD,
  CREATE_MESSAGE,
  FIND_OR_CREATE_THREAD
} from 'store/constants'
import { makeGetQueryResults } from 'store/reducers/queryResults'
import getMe from 'store/selectors/getMe'
import FindOrCreateThreadMutation from '@graphql/mutations/FindOrCreateThreadMutation'
import CreateMessageMutation from '@graphql/mutations/CreateMessageMutation'
import MessageThreadQuery from '@graphql/queries/MessageThreadQuery'
import MessageThreadMessagesQuery from '@graphql/queries/MessageThreadMessagesQuery'
import MarkThreadUnreadMutation from '@graphql/mutations/MarkThreadUnreadMutation'
import LeaveMessageThreadMutation from '@graphql/mutations/LeaveMessageThreadMutation'
import MuteMessageThreadMutation from '@graphql/mutations/MuteMessageThreadMutation'
import UnmuteMessageThreadMutation from '@graphql/mutations/UnmuteMessageThreadMutation'
import getQuerystringParam from 'store/selectors/getQuerystringParam'
import filterDeletedUsers from 'util/filterDeletedUsers'

export const MODULE_NAME = 'Messages'
export const NEW_THREAD_ID = 'new'

/** True when id is a persisted message thread (not the compose-route sentinel). */
export function isValidMessageThreadId (id) {
  return id && id !== NEW_THREAD_ID && !isNaN(Number(id))
}
export const UPDATE_MESSAGE_TEXT = `${MODULE_NAME}/UPDATE_MESSAGE_TEXT`
export const SET_THREAD_SEARCH = `${MODULE_NAME}/SET_THREAD_SEARCH`
export const SET_CONTACTS_SEARCH = `${MODULE_NAME}/SET_CONTACTS_SEARCH`
export const SET_THREAD_TAB = `${MODULE_NAME}/SET_THREAD_TAB`
export const THREAD_TAB_INBOX = 'inbox'
export const THREAD_TAB_MUTED = 'muted'

// LOCAL STORE

// Actions

export function setContactsSearch (search) {
  return {
    type: SET_CONTACTS_SEARCH,
    payload: search
  }
}

export function setThreadSearch (threadSearch) {
  return {
    type: SET_THREAD_SEARCH,
    payload: threadSearch
  }
}

export function setThreadTab (threadTab) {
  return {
    type: SET_THREAD_TAB,
    payload: threadTab
  }
}

export function updateMessageText (messageThreadId, messageText) {
  return {
    type: UPDATE_MESSAGE_TEXT,
    meta: {
      messageThreadId,
      messageText
    }
  }
}

// Selectors

export const moduleSelector = state => state[MODULE_NAME]

export const getContactsSearch = createSelector(
  moduleSelector,
  (state, props) => state.contactsSearch
)

export const getThreadTab = createSelector(
  moduleSelector,
  state => state.threadTab || THREAD_TAB_INBOX
)

export const getThreadSearch = createSelector(
  moduleSelector,
  (state, props) => get('threadSearch', state)
)

// REDUCER

export const defaultState = {
  contactsSearch: '',
  threadSearch: '',
  threadTab: THREAD_TAB_INBOX
}

export default function reducer (state = defaultState, action) {
  const { error, type, payload, meta } = action
  if (error) return state

  switch (type) {
    case SET_CONTACTS_SEARCH:
      return { ...state, contactsSearch: payload }
    case SET_THREAD_SEARCH:
      return { ...state, threadSearch: payload }
    case SET_THREAD_TAB:
      return { ...state, threadTab: payload }
    case UPDATE_MESSAGE_TEXT:
      return { ...state, [meta.messageThreadId]: meta.messageText }
    default:
      return state
  }
}

// GLOBAL STORE

// ACTIONS (to be moved to /store/actions/*)

export function findOrCreateThread (participantIds) {
  return {
    type: FIND_OR_CREATE_THREAD,
    graphql: {
      query: FindOrCreateThreadMutation,
      variables: {
        participantIds
      }
    },
    meta: {
      extractModel: 'MessageThread'
    }
  }
}

export function fetchThread (id) {
  if (!isValidMessageThreadId(id)) {
    return { type: FETCH_THREAD, meta: { skipped: true } }
  }

  return {
    type: FETCH_THREAD,
    graphql: {
      query: MessageThreadQuery,
      variables: {
        id
      }
    },
    meta: {
      // Not appending, so that people who left the conversation drop out of its participants
      extractModel: {
        getRoot: get('messageThread'),
        modelName: 'MessageThread',
        append: false
      },
      extractQueryResults: {
        getType: () => FETCH_MESSAGES,
        getItems: get('payload.data.messageThread.messages')
      }
    }
  }
}

export function fetchMessages (id, opts = {}) {
  if (!isValidMessageThreadId(id)) {
    return { type: FETCH_MESSAGES, meta: { skipped: true } }
  }

  return {
    type: FETCH_MESSAGES,
    graphql: {
      query: MessageThreadMessagesQuery,
      variables: opts.cursor ? { id, cursor: opts.cursor } : { id }
    },
    meta: {
      extractModel: 'MessageThread',
      extractQueryResults: {
        getItems: get('payload.data.messageThread.messages')
      },
      id
    }
  }
}

export function createMessage (messageThreadId, messageText, forNewThread, attachments) {
  return {
    type: CREATE_MESSAGE,
    graphql: {
      query: CreateMessageMutation,
      variables: {
        messageThreadId,
        text: messageText,
        attachments
      }
    },
    meta: {
      optimistic: true,
      extractModel: 'Message',
      tempId: uniqueId(`messageThread${messageThreadId}_`),
      messageThreadId,
      messageText,
      text: messageText,
      attachments,
      forNewThread,
      analytics: AnalyticsEvents.DIRECT_MESSAGE_SENT
    }
  }
}

export function updateThreadReadTime (id) {
  if (!isValidMessageThreadId(id)) {
    return { type: UPDATE_THREAD_READ_TIME, meta: { skipped: true } }
  }

  return {
    type: UPDATE_THREAD_READ_TIME,
    payload: {
      api: {
        path: `/noo/post/${id}/update-last-read`,
        method: 'POST'
      }
    },
    meta: { id }
  }
}

export function markThreadUnread (id) {
  return {
    type: MARK_THREAD_UNREAD,
    graphql: {
      query: MarkThreadUnreadMutation,
      variables: { messageThreadId: id }
    },
    meta: {
      id,
      extractModel: 'MessageThread'
    }
  }
}

/** Leave a conversation: it drops out of the inbox and stops notifying the viewer. */
export function leaveMessageThread (messageThreadId) {
  return {
    type: LEAVE_MESSAGE_THREAD,
    graphql: {
      query: LeaveMessageThreadMutation,
      variables: { messageThreadId }
    },
    meta: {
      messageThreadId
    }
  }
}

export function muteMessageThread (messageThreadId) {
  return {
    type: MUTE_MESSAGE_THREAD,
    graphql: {
      query: MuteMessageThreadMutation,
      variables: { messageThreadId }
    },
    meta: {
      messageThreadId
    }
  }
}

export function unmuteMessageThread (messageThreadId) {
  return {
    type: UNMUTE_MESSAGE_THREAD,
    graphql: {
      query: UnmuteMessageThreadMutation,
      variables: { messageThreadId }
    },
    meta: {
      messageThreadId
    }
  }
}

// Selectors

export const getParticipantsFromQuerystring = ormCreateSelector(
  orm,
  (_, location) => location,
  ({ Person }, location) => {
    const participantsQuerystringParam = getQuerystringParam('participants', location)
    if (!isEmpty(participantsQuerystringParam)) {
      const participantIds = participantsQuerystringParam.split(',')
      const participants = Person
        .all()
        .filter(filterDeletedUsers)
        .toRefArray()
        .filter(person => participantIds.includes(person.id))

      return participants
        ? castArray(participants)
        : null
    }

    return null
  }
)

/**
 * People the new-message picker may offer, the same rule as the backend's
 * findOrCreateThread (User.messageableIdsFor): members of the current user's groups
 * (Group.members holds active members only) and the user's connections in both
 * directions (people they have messaged or who have messaged them, loaded by
 * fetchRecentContacts; the server leaves out anyone blocked). The picker must not fall
 * back to every Person in the store: that also holds people loaded elsewhere with looser
 * visibility (thread participants, public post authors, public profiles, project
 * members), whom the server rejects.
 * @param {Object} session - redux-orm session
 * @returns {Array} Person models
 */
export function getMessageablePeople ({ Me, Membership, Group, PersonConnection }) {
  const me = Me.first()
  if (!me) return []
  const myGroupIds = Membership.filter({ person: me.id }).toRefArray().map(m => m.group)
  const groupMembers = Group.all()
    .filter(group => myGroupIds.includes(group.id))
    .toModelArray()
    .flatMap(group => group.members.toModelArray())
  const connections = PersonConnection.all()
    .toModelArray()
    .map(connection => connection.person)
    .filter(Boolean)
  return uniqBy('id', connections.concat(groupMembers))
    .filter(person => person.id !== me.id && filterDeletedUsers(person))
}

export const getAllContacts = ormCreateSelector(
  orm,
  session => getMessageablePeople(session).map(person => person.ref)
)

export const getRecentContacts = ormCreateSelector(
  orm,
  ({ PersonConnection }) => {
    const recentContacts = PersonConnection
      .all()
      .filter(filterDeletedUsers)
      .toModelArray()
      .map(connection => presentPersonListItem(connection.person))

    return sortByName(recentContacts)
  }
)

export const getMatchingContacts = ormCreateSelector(
  orm,
  getContactsSearch,
  (session, contactsSearch) => {
    if (!contactsSearch) return null
    const matchingContacts = getMessageablePeople(session)
      .filter(person =>
        person.name.toLowerCase().includes(contactsSearch.toLowerCase())
      )
      .map(presentPersonListItem)

    return sortByName(matchingContacts)
  }
)

export const getContactsList = ormCreateSelector(
  orm,
  getMe,
  getMatchingContacts,
  getRecentContacts,
  getAllContacts,
  (state, me, matchingContacts, recentContacts, allContacts) => {
    return (matchingContacts || uniqBy('id', recentContacts.concat(allContacts))).filter(p => p.id !== me.id)
  }
)

// Threads and Messages

export const getCurrentMessageThreadId = (_, routeParams) => routeParams.messageThreadId

export const getTextForCurrentMessageThread = createSelector(
  moduleSelector,
  getCurrentMessageThreadId,
  (state, messageThreadId) => state[messageThreadId] || ''
)

export const getCurrentMessageThread = ormCreateSelector(
  orm,
  getCurrentMessageThreadId,
  (session, messageThreadId) => {
    const thread = session.MessageThread.withId(messageThreadId)
    if (!thread) return null
    return {
      ...thread.ref,
      participants: thread.participants.toModelArray()
    }
  }
)

function getThreadQueryParams (state, { muted } = {}) {
  const params = { muted }
  const search = getThreadSearch(state)
  if (search) params.search = search
  return params
}

export const getActiveThreadResults = state => {
  const muted = getThreadTab(state) === THREAD_TAB_MUTED
  return makeGetQueryResults(FETCH_THREADS)(state, getThreadQueryParams(state, { muted }))
}

export const getThreadsHasMore = createSelector(getActiveThreadResults, get('hasMore'))

export const getThreads = ormCreateSelector(
  orm,
  state => getActiveThreadResults(state),
  (session, searchResults) => {
    if (isEmpty(searchResults) || isEmpty(searchResults.ids)) return []
    return session.MessageThread.all()
      .orderBy(thread => -new Date(thread.updatedAt))
      .toModelArray()
      .filter(thread => includes(thread.id, searchResults.ids))
  }
)

export const getInboxThreadResults = state =>
  makeGetQueryResults(FETCH_THREADS)(state, getThreadQueryParams(state, { muted: false }))

export const getInboxThreads = ormCreateSelector(
  orm,
  getInboxThreadResults,
  (session, searchResults) => {
    if (isEmpty(searchResults) || isEmpty(searchResults.ids)) return []
    return session.MessageThread.all()
      .orderBy(thread => -new Date(thread.updatedAt))
      .toModelArray()
      .filter(thread => includes(thread.id, searchResults.ids))
  }
)

export function getMostRecentThreadId (state, { muted = false, excludeId } = {}) {
  const searchResults = makeGetQueryResults(FETCH_THREADS)(state, getThreadQueryParams(state, { muted }))
  if (isEmpty(searchResults) || isEmpty(searchResults.ids)) return null
  const session = orm.session(state.orm)
  const thread = session.MessageThread.all()
    .orderBy(t => -new Date(t.updatedAt))
    .toModelArray()
    .find(t => includes(t.id, searchResults.ids) && String(t.id) !== String(excludeId))
  return thread ? thread.id : null
}

export const getMessages = createSelector(
  state => orm.session(state.orm),
  getCurrentMessageThreadId,
  (session, messageThreadId) => {
    const messageThread = session.MessageThread.withId(messageThreadId)
    if (!messageThread) return []
    return messageThread.messages.orderBy(c => Number(c.id)).toModelArray()
  }
)

const getMessageResults = makeGetQueryResults(FETCH_MESSAGES)

export const getMessagesHasMore = createSelector(
  getMessageResults,
  get('hasMore')
)

// Utility

export function presentPersonListItem (person) {
  return {
    ...pick(['id', 'name', 'avatarUrl'], person.ref),
    group: person.memberships.first()
      ? person.memberships.first().group.name
      : null
  }
}

export const sortByName = sortBy(person => person && person.name.toUpperCase())

export function filterThreadsByParticipant (threadSearch) {
  if (!threadSearch) return () => true

  const threadSearchLC = threadSearch.toLowerCase()
  return thread => {
    // Check participant names
    const participants = toRefArray(thread.participants)
    const participantMatch = some(p =>
      some(name => name.toLowerCase().includes(threadSearchLC), p.name.split(' ')), participants
    )

    // Check message content
    const messages = toRefArray(thread.messages)
    const messageMatch = some(message => {
      const text = (message.text || message.content || '').toLowerCase()
      return text.includes(threadSearchLC)
    }, messages)

    return participantMatch || messageMatch
  }
}
