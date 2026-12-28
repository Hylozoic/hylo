// The purpose of this reducer is to provide a general-purpose store for keeping
// track of the ordering of lists of data fetched from the API.
//
// For example, the Members component will want to track the order of Members
// to show when the sort order is set to 'Name' separately from when it is set
// to 'Location'. And both of these lists are different from what should be
// shown when something has been typed into the search field.
import { get, isNull, omitBy, pick, reduce, uniq, isEmpty } from 'lodash/fp'
import { mapValues, camelCase } from 'lodash'
import orm from 'store/models'
import { createSelector as ormCreateSelector } from 'redux-orm'
import {
  FETCH_MODERATION_ACTIONS,
  FETCH_POST,
  FETCH_POSTS,
  FETCH_TOPICS,
  FETCH_DEFAULT_TOPICS,
  CREATE_MODERATION_ACTION,
  CREATE_MODERATION_ACTION_PENDING,
  CREATE_POST,
  DROP_QUERY_RESULTS,
  FIND_OR_CREATE_THREAD,
  FETCH_THREADS,
  LEAVE_MESSAGE_THREAD,
  MUTE_MESSAGE_THREAD,
  UNMUTE_MESSAGE_THREAD,
  FETCH_CHILD_COMMENTS,
  FETCH_COMMENTS,
  REMOVE_POST_PENDING,
  REMOVE_POST_FROM_VIEW_PENDING,
  REORDER_VIEW_POST_PENDING,
  SAVE_POST_PENDING,
  UNSAVE_POST_PENDING,
  FULFILL_POST_PENDING,
  UNFULFILL_POST_PENDING
} from 'store/constants'
import {
  CREATE_TOPIC
} from 'components/CreateTopic/CreateTopic.store'
import {
  RECEIVE_POST,
  RECEIVE_THREAD
} from 'components/SocketListener/SocketListener.store'
import {
  FETCH_POSTS_MAP,
  FETCH_POSTS_MAP_DRAWER
} from 'routes/MapExplorer/MapExplorer.store'
import { FETCH_MEMBERS, REMOVE_MEMBER_PENDING } from 'routes/Members/Members.store'
import { isClearedChatActivityNotice, OPTIMISTIC_NOTICE_PREFIX, parseNoticeData } from 'store/util/chatActivityNotice'
// reducer

export default function (state = {}, action) {
  const { type, payload, error, meta } = action
  if (error) return state
  let root

  // Special case for post query- needs to extract subcomments as well.
  // Toplevel comments are handled by standard extractQueryResults (below).
  if (type === FETCH_POST || type === FETCH_COMMENTS) {
    state = matchSubCommentsIntoQueryResults(state, payload)
  }

  const { extractQueryResults } = meta || {}
  if (extractQueryResults && payload) {
    const { getItems, getRouteParams, getType, replace } = extractQueryResults
    return updateIds(state,
      getType ? getType(action) : action.type,
      getRouteParams ? getRouteParams(action) : meta.graphql.variables,
      getItems(action),
      replace
    )
  }

  // Purpose of this reducer:
  //   Ordering and subsets of ReduxORM data
  //

  switch (type) {
    case CREATE_MODERATION_ACTION_PENDING: {
      const tempId = meta?.tempId
      if (!tempId) return state
      const slugs = uniq((meta.slugs || []).filter(Boolean))
      return slugs.reduce((memo, slug) => {
        return prependIdForCreate(memo, FETCH_MODERATION_ACTIONS, { slug, sortBy: 'created' }, tempId)
      }, state)
    }

    case CREATE_MODERATION_ACTION: {
      const createdId = payload?.data?.createModerationAction?.id
      if (!createdId) return state
      let nextState = state
      if (meta?.tempId) {
        nextState = replaceIdInQueryResults(nextState, meta.tempId, createdId)
      }
      const slugs = uniq((meta.slugs || []).filter(Boolean))
      return slugs.reduce((memo, slug) => {
        return prependIdForCreate(memo, FETCH_MODERATION_ACTIONS, { slug, sortBy: 'created' }, createdId)
      }, nextState)
    }

    case CREATE_POST:
    case RECEIVE_POST:
      root = {
        ...(payload.data[camelCase(type)] || payload.data.post)
      }
      if (root.type === 'chat_activity') {
        const bucketKey = parseNoticeData(root.noticeData)?.bucketKey
        const optimisticId = bucketKey ? `${OPTIMISTIC_NOTICE_PREFIX}${bucketKey}` : null
        if (isClearedChatActivityNotice(root)) {
          return removeIdsFromQueryResults(state, [root.id, optimisticId])
        }
        if (bucketKey) {
          state = replaceIdInQueryResults(state, optimisticId, root.id)
        }
      }
      return matchNewPostIntoQueryResults(state, root, { viewId: type === RECEIVE_POST ? null : meta?.viewId })

    case FIND_OR_CREATE_THREAD:
      root = payload.data.findOrCreateThread
      return matchNewThreadIntoQueryResults(state, root)

    case RECEIVE_THREAD:
      return matchNewThreadIntoQueryResults(state, payload.data.thread)

    case LEAVE_MESSAGE_THREAD:
      return mapValues(state, (results, key) => {
        if (JSON.parse(key).type !== FETCH_THREADS || !results.ids.includes(meta.messageThreadId)) return results
        return {
          ...results,
          ids: results.ids.filter(id => id !== meta.messageThreadId),
          total: (results.total || results.total === 0) && results.total - 1
        }
      })

    case MUTE_MESSAGE_THREAD:
      return mapValues(state, (results, key) => {
        const keyObject = JSON.parse(key)
        if (keyObject.type !== FETCH_THREADS || keyObject.params?.muted) return results
        return {
          ...results,
          ids: results.ids.filter(id => id !== meta.messageThreadId),
          total: (results.total || results.total === 0) && results.total - 1
        }
      })

    case UNMUTE_MESSAGE_THREAD:
      return mapValues(state, (results, key) => {
        const keyObject = JSON.parse(key)
        if (keyObject.type !== FETCH_THREADS || !keyObject.params?.muted) return results
        return {
          ...results,
          ids: results.ids.filter(id => id !== meta.messageThreadId),
          total: (results.total || results.total === 0) && results.total - 1
        }
      })

    case REMOVE_MEMBER_PENDING:
      return mapValues(state, (results, key) => {
        const keyObject = JSON.parse(key)
        if (keyObject.type !== FETCH_MEMBERS || get('params.slug', keyObject) !== meta.slug) return results
        return {
          ...results,
          ids: results.ids.filter(id => id !== meta.personId)
        }
      })

    case REMOVE_POST_PENDING:
      return mapValues(state, (results, key) => {
        if (get('params.slug', JSON.parse(key)) !== meta.slug) return results
        return {
          ...results,
          ids: results.ids.filter(id => id !== meta.postId)
        }
      })

    case REMOVE_POST_FROM_VIEW_PENDING:
      return mapValues(state, (results, key) => {
        const keyObject = JSON.parse(key)
        if (String(get('params.forCollection', keyObject)) !== String(meta.viewId)) return results
        return {
          ...results,
          ids: results.ids.filter(id => String(id) !== String(meta.postId)),
          total: (results.total || results.total === 0) && results.total - 1
        }
      })

    case REORDER_VIEW_POST_PENDING:
      return mapValues(state, (results, key) => {
        const keyObject = JSON.parse(key)
        if (String(get('params.forCollection', keyObject)) !== String(meta.viewId)) return results
        if (get('params.sortBy', keyObject) && get('params.sortBy', keyObject) !== 'order') return results
        const ids = results.ids || []
        const fromIndex = ids.findIndex(id => String(id) === String(meta.postId))
        if (fromIndex === -1 || fromIndex === meta.order) return results
        const next = [...ids]
        const [moved] = next.splice(fromIndex, 1)
        const insertAt = Math.max(0, Math.min(meta.order, next.length))
        next.splice(insertAt, 0, moved)
        return { ...results, ids: next }
      })

    case UNSAVE_POST_PENDING:
      return mapValues(state, (results, key) => {
        const keyObject = JSON.parse(key)
        // Only remove from query results that have savedBy parameter (i.e., saved posts view)
        if (!get('params.savedBy', keyObject)) return results
        return {
          ...results,
          ids: results.ids.filter(id => id !== meta.postId),
          total: (results.total || results.total === 0) && results.total - 1
        }
      })

    case SAVE_POST_PENDING:
      return mapValues(state, (results, key) => {
        const keyObject = JSON.parse(key)
        // Only add to query results that have savedBy parameter (i.e., saved posts view)
        if (!get('params.savedBy', keyObject)) return results
        // Don't add if already present
        if (results.ids.includes(meta.postId)) return results
        return {
          ...results,
          ids: [meta.postId].concat(results.ids),
          total: (results.total || results.total === 0) && results.total + 1
        }
      })

    case FULFILL_POST_PENDING:
      return mapValues(state, (results, key) => {
        const keyObject = JSON.parse(key)
        // Only remove from query results that have activePostsOnly parameter
        if (!get('params.activePostsOnly', keyObject)) return results
        return {
          ...results,
          ids: results.ids.filter(id => id !== meta.postId),
          total: (results.total || results.total === 0) && results.total - 1
        }
      })

    case UNFULFILL_POST_PENDING:
      return mapValues(state, (results, key) => {
        const keyObject = JSON.parse(key)
        // Only add to query results that have activePostsOnly parameter
        if (!get('params.activePostsOnly', keyObject)) return results
        // Don't add if already present
        if (results.ids.includes(meta.postId)) return results
        return {
          ...results,
          ids: [meta.postId].concat(results.ids),
          total: (results.total || results.total === 0) && results.total + 1
        }
      })
    case CREATE_TOPIC:
      root = {
        isDefault: meta.data.isDefault,
        ...payload.data.createTopic
      }
      return matchNewTopicIntoQueryResults(state, root)

    case DROP_QUERY_RESULTS:
      return {
        ...state,
        [payload]: null
      }
  }

  return state
}

export function matchNewPostIntoQueryResults (state, post, { viewId } = {}) {
  const { id, isPublic, type, groups = [], topics = [] } = post
  /* about this:
      we add the post id into queryResult sets that are based on time of
      creation because we know that the post just created is the latest
      so we can prepend it. The templates below cover the map queries;
      FETCH_POSTS lists are matched on their own params further down.
      `viewId` is the collection view the post was created into, if any.
  */
  const queriesToMatch = []

  // All Groups stream w/ topics — skip system notices
  if (type !== 'chat_activity') {
    queriesToMatch.push({ context: 'all' })
    for (const topic of topics) {
      queriesToMatch.push(
        { context: 'all', topic: topic.id }
      )
    }

    // Public posts stream
    if (isPublic) {
      queriesToMatch.push({ context: 'public' })
    }
  }

  // Group streams
  const updatedState = reduce((memo, group) => {
    // Chat posts only appear in the chat rooms, nowhere else.
    // chat_activity notices are matched into All Activity below.
    if (type !== 'chat' && type !== 'chat_activity') {
      queriesToMatch.push(
        // TODO: add types here
        { context: 'groups', slug: group.slug },
        { context: 'groups', slug: group.slug, activePostsOnly: false, childPostInclusion: 'no', topics },
        { context: 'groups', slug: group.slug, activePostsOnly: false, childPostInclusion: 'yes', topics },
        { context: 'groups', slug: group.slug, activePostsOnly: true, childPostInclusion: 'no', topics }, // For custom views
        { context: 'groups', slug: group.slug, activePostsOnly: true, childPostInclusion: 'yes', topics }, // For custom views
        { context: 'groups', slug: group.slug, groupSlugs: [group.slug], childPostInclusion: 'yes' }, // For FETCH_POSTS_MAP
        { context: 'groups', slug: group.slug, groupSlugs: [group.slug], childPostInclusion: 'no' }, // For FETCH_POSTS_MAP
        { context: 'groups', slug: group.slug, filter: type, topics },
        { context: 'groups', slug: group.slug, filter: type, activePostsOnly: false, childPostInclusion: 'yes', topics },
        { context: 'groups', slug: group.slug, filter: type, activePostsOnly: false, childPostInclusion: 'no', topics },
        { context: 'groups', slug: group.slug, sortBy: 'updated', activePostsOnly: false, childPostInclusion: 'yes', topics },
        { context: 'groups', slug: group.slug, sortBy: 'updated', activePostsOnly: false, childPostInclusion: 'no', topics },
        { context: 'groups', slug: group.slug, sortBy: 'updated', activePostsOnly: true, childPostInclusion: 'yes', topics }, // For custom views
        { context: 'groups', slug: group.slug, sortBy: 'updated', activePostsOnly: true, childPostInclusion: 'no', topics }, // For custom views
        { context: 'groups', slug: group.slug, sortBy: 'updated', search: '', groupSlugs: [group.slug], childPostInclusion: 'yes', topics }, // For FETCH_POSTS_MAP_DRAWER
        { context: 'groups', slug: group.slug, sortBy: 'updated', search: '', groupSlugs: [group.slug], childPostInclusion: 'no', topics }, // For FETCH_POSTS_MAP_DRAWER
        { context: 'groups', slug: group.slug, sortBy: 'updated', filter: type, activePostsOnly: false, childPostInclusion: 'yes', topics },
        { context: 'groups', slug: group.slug, sortBy: 'updated', filter: type, activePostsOnly: false, childPostInclusion: 'no', topics },
        { context: 'groups', slug: group.slug, sortBy: 'created', activePostsOnly: false, childPostInclusion: 'yes', topics },
        { context: 'groups', slug: group.slug, sortBy: 'created', activePostsOnly: false, childPostInclusion: 'no', topics },
        { context: 'groups', slug: group.slug, sortBy: 'created', activePostsOnly: true, childPostInclusion: 'yes', topics }, // For custom views
        { context: 'groups', slug: group.slug, sortBy: 'created', activePostsOnly: true, childPostInclusion: 'no', topics }, // For custom views
        { context: 'groups', slug: group.slug, sortBy: 'created', search: '', groupSlugs: [group.slug], childPostInclusion: 'yes', topics }, // For FETCH_POSTS_MAP_DRAWER
        { context: 'groups', slug: group.slug, sortBy: 'created', search: '', groupSlugs: [group.slug], childPostInclusion: 'no', topics }, // For FETCH_POSTS_MAP_DRAWER
        { context: 'groups', slug: group.slug, sortBy: 'created', filter: type, activePostsOnly: false, childPostInclusion: 'yes', topics },
        { context: 'groups', slug: group.slug, sortBy: 'created', filter: type, activePostsOnly: false, childPostInclusion: 'no', topics },
        // For events stream upcoming events
        { context: 'groups', slug: group.slug, sortBy: 'start_time', types: ['event'], order: 'asc', childPostInclusion: 'yes', activePostsOnly: false, topics },
        { context: 'groups', slug: group.slug, sortBy: 'start_time', types: ['event'], order: 'asc', childPostInclusion: 'no', activePostsOnly: false, topics },

        // Match all posts (with any topics or no topics) into queryResult sets that have topics: [](for the stream)
        { context: 'groups', slug: group.slug, activePostsOnly: false, childPostInclusion: 'no', topics: [] },
        { context: 'groups', slug: group.slug, activePostsOnly: false, childPostInclusion: 'yes', topics: [] },
        { context: 'groups', slug: group.slug, activePostsOnly: true, childPostInclusion: 'no', topics: [] }, // For custom views
        { context: 'groups', slug: group.slug, activePostsOnly: true, childPostInclusion: 'yes', topics: [] }, // For custom views
        { context: 'groups', slug: group.slug, filter: type, topics: [] },
        { context: 'groups', slug: group.slug, filter: type, activePostsOnly: false, childPostInclusion: 'yes', topics: [] },
        { context: 'groups', slug: group.slug, filter: type, activePostsOnly: false, childPostInclusion: 'no', topics: [] },
        { context: 'groups', slug: group.slug, sortBy: 'updated', activePostsOnly: false, childPostInclusion: 'yes', topics: [] },
        { context: 'groups', slug: group.slug, sortBy: 'updated', activePostsOnly: false, childPostInclusion: 'no', topics: [] },
        { context: 'groups', slug: group.slug, sortBy: 'updated', activePostsOnly: true, childPostInclusion: 'yes', topics: [] }, // For custom views
        { context: 'groups', slug: group.slug, sortBy: 'updated', activePostsOnly: true, childPostInclusion: 'no', topics: [] }, // For custom views
        { context: 'groups', slug: group.slug, sortBy: 'updated', search: '', groupSlugs: [group.slug], childPostInclusion: 'yes', topics: [] }, // For FETCH_POSTS_MAP_DRAWER
        { context: 'groups', slug: group.slug, sortBy: 'updated', search: '', groupSlugs: [group.slug], childPostInclusion: 'no', topics: [] }, // For FETCH_POSTS_MAP_DRAWER
        { context: 'groups', slug: group.slug, sortBy: 'updated', filter: type, activePostsOnly: false, childPostInclusion: 'yes', topics: [] },
        { context: 'groups', slug: group.slug, sortBy: 'updated', filter: type, activePostsOnly: false, childPostInclusion: 'no', topics: [] },
        { context: 'groups', slug: group.slug, sortBy: 'created', activePostsOnly: false, childPostInclusion: 'yes', topics: [] },
        { context: 'groups', slug: group.slug, sortBy: 'created', activePostsOnly: false, childPostInclusion: 'no', topics: [] },
        { context: 'groups', slug: group.slug, sortBy: 'created', activePostsOnly: true, childPostInclusion: 'yes', topics: [] }, // For custom views
        { context: 'groups', slug: group.slug, sortBy: 'created', activePostsOnly: true, childPostInclusion: 'no', topics: [] }, // For custom views
        { context: 'groups', slug: group.slug, sortBy: 'created', search: '', groupSlugs: [group.slug], childPostInclusion: 'yes', topics: [] }, // For FETCH_POSTS_MAP_DRAWER
        { context: 'groups', slug: group.slug, sortBy: 'created', search: '', groupSlugs: [group.slug], childPostInclusion: 'no', topics: [] }, // For FETCH_POSTS_MAP_DRAWER
        { context: 'groups', slug: group.slug, sortBy: 'created', filter: type, activePostsOnly: false, childPostInclusion: 'yes', topics: [] },
        { context: 'groups', slug: group.slug, sortBy: 'created', filter: type, activePostsOnly: false, childPostInclusion: 'no', topics: [] },
        // For events stream upcoming events
        { context: 'groups', slug: group.slug, sortBy: 'start_time', types: ['event'], order: 'asc', childPostInclusion: 'yes', activePostsOnly: false, topics: [] },
        { context: 'groups', slug: group.slug, sortBy: 'start_time', types: ['event'], order: 'asc', childPostInclusion: 'no', activePostsOnly: false, topics: [] }
      )
    }

    for (const topic of topics) {
      queriesToMatch.push(
        // Add to the past posts in a chat room
        { context: 'groups', slug: group.slug, sortBy: 'id', order: 'desc', topic: topic.id, filter: 'chat', childPostInclusion: 'no' },
        // Add to new/unread posts in a chat room
        { context: 'groups', slug: group.slug, sortBy: 'id', order: 'asc', topic: topic.id, filter: 'chat', childPostInclusion: 'no' }
      )
    }

    return reduce((innerMemo, params) => {
      innerMemo = prependIdForCreate(innerMemo, FETCH_POSTS_MAP, params, id)
      return prependIdForCreate(innerMemo, FETCH_POSTS_MAP_DRAWER, params, id)
    }, memo, queriesToMatch)
  }, state, groups)

  // Stream lists (FETCH_POSTS) are matched by reading each cached query's own
  // params, so every view — My Posts, group/space streams, common views,
  // custom views, collections, chat rooms — gets the post only when its
  // filters would have returned it from the server.
  return mapValues(updatedState, (results, key) => {
    if (!results?.ids) return results
    const keyObject = JSON.parse(key)
    if (keyObject.type !== FETCH_POSTS) return results
    const match = matchNewPostToPostsQuery(post, keyObject.params || {}, { viewId })
    if (match === MATCH_PREPEND) return moveIdToFront(results, id)
    // Lists whose order can't be worked out here (e.g. by start time or
    // collection order) are flagged so the view refetches its first page.
    if (match === MATCH_REFETCH) return { ...results, stale: true }
    return results
  })
}

const MATCH_PREPEND = 'prepend'
const MATCH_REFETCH = 'refetch'

// Mirrors the backend's filterAndSortPosts streamTypes. Tasks aren't among them: a stream shows
// them only in its "Today in Tasks" summary card, unless the view is for tasks (types or filter)
export const STREAM_POST_TYPES = ['discussion', 'request', 'offer', 'project', 'proposal', 'event', 'live_room', 'resource']
const NOTICE_POST_TYPES = ['chat_activity']
// Sorts where a just-created post is first
const NEWEST_FIRST_SORTS = [undefined, 'created', 'updated', 'id']

function postTypeMatchesQuery (type, { filter, types }) {
  if (filter === 'all+notices') return STREAM_POST_TYPES.includes(type) || NOTICE_POST_TYPES.includes(type)
  if (types?.length) return types.includes(type)
  if (!filter || filter === 'all' || filter === 'all+welcome') return STREAM_POST_TYPES.includes(type)
  if (filter === 'chat') return type === 'chat' || STREAM_POST_TYPES.includes(type)
  return filter === type
}

// Mirrors the backend's addPostSearch: the title, details or creator's name contain the
// term, anywhere and ignoring case. A blank term matches every post.
function postMatchesSearch ({ title, details, creator }, search) {
  const term = search ? String(search).trim().toLowerCase() : ''
  if (!term) return true
  return [title, details, creator?.name].some(text => text && text.toLowerCase().includes(term))
}

/**
 * Decides whether a new post belongs in a FETCH_POSTS result set with these params.
 * Returns MATCH_PREPEND (it goes first), MATCH_REFETCH (it belongs but the position
 * is unknown) or null (the query wouldn't return it).
 */
export function matchNewPostToPostsQuery (post, params, { viewId } = {}) {
  const { type, creator, isPublic, groups = [], topics = [], startTime, endTime, fulfilledAt } = post

  switch (params.context) {
    case 'groups': {
      const inGroup = groups.some(g => g.slug && g.slug === params.slug)
      const inChildGroup = params.groupId && params.childPostInclusion !== 'no' &&
        groups.some(g => g.parentId && String(g.parentId) === String(params.groupId))
      if (!inGroup && !inChildGroup) return null
      break
    }
    case 'all':
    case 'my':
      break
    case 'public':
      if (!isPublic) return null
      break
    default:
      return null
  }

  // Person-relative lists: only "created by" can be known for a brand new post
  if (params.mentionsOf || params.interactedWithBy || params.savedBy || params.announcementsOnly) return null
  if (params.createdBy && !params.createdBy.map(String).includes(String(creator?.id))) return null
  if (params.context === 'my' && !params.createdBy) return null

  if (!postMatchesSearch(post, params.search)) return null
  if (!postTypeMatchesQuery(type, params)) return null

  const wantedTopics = [params.topic, ...(params.topics || [])].filter(Boolean).map(String)
  // Topic routes filter by topic id; custom views filter by topic name (as the backend accepts both)
  if (wantedTopics.length && !topics.some(t => wantedTopics.includes(String(t.id)) || (t.name && wantedTopics.includes(t.name)))) return null

  // A task's due date is its end time
  if (params.hasDueDate === true && !endTime) return null
  if (params.hasDueDate === false && endTime) return null

  if (params.activePostsOnly && (fulfilledAt || (endTime && new Date(endTime) < new Date()))) return null

  // Collection views only hold posts created into them (createPost's viewId); they're appended by order
  if (params.forCollection) return String(params.forCollection) === String(viewId) ? MATCH_REFETCH : null

  // Same window as the backend: end_time >= afterTime and start_time < beforeTime, where a post
  // with only one of the two times (a task's due date) counts it as both
  const windowStart = startTime || endTime
  const windowEnd = endTime || startTime
  if (params.afterTime && !(windowEnd && new Date(windowEnd) >= new Date(params.afterTime))) return null
  if (params.beforeTime && !(windowStart && new Date(windowStart) < new Date(params.beforeTime))) return null

  if (params.rsvpResponse || params.afterTime || params.beforeTime) return MATCH_REFETCH
  if (!NEWEST_FIRST_SORTS.includes(params.sortBy)) return MATCH_REFETCH
  return MATCH_PREPEND
}

export function matchNewTopicIntoQueryResults (state, { id, isDefault, groupTopics }) {
  const queriesToMatch = []

  // All Groups topics
  queriesToMatch.push({ sortBy: 'name' })

  // Group topics
  return reduce((memo, groupTopic) => {
    queriesToMatch.push(
      { groupSlug: groupTopic.group.slug, autocomplete: '' },
      { groupSlug: groupTopic.group.slug, sortBy: 'name', autocomplete: '' },
      { groupSlug: groupTopic.group.slug, sortBy: 'updated_at', autocomplete: '' },
      { groupSlug: groupTopic.group.slug, sortBy: 'num_followers', autocomplete: '' }
    )

    return reduce((innerMemo, params) => {
      if (isDefault) {
        innerMemo = appendId(innerMemo, FETCH_DEFAULT_TOPICS, params, id)
      }
      return prependIdForCreate(innerMemo, FETCH_TOPICS, params, id)
    }, memo, queriesToMatch)
  }, state, groupTopics.items)
}

export function matchNewThreadIntoQueryResults (state, { id, type }) {
  return prependIdForCreate(state, FETCH_THREADS, { muted: false }, id)
}

export function matchSubCommentsIntoQueryResults (state, { data }) {
  const toplevelComments = get('post.comments.items', data)

  if (toplevelComments) {
    toplevelComments.forEach(comment => {
      state = updateIds(state,
        FETCH_CHILD_COMMENTS,
        { id: comment.id },
        get('childComments', comment) || {}
      )
    })
  }

  return state
}

/** Swaps a temporary notice id for the real server id in every result set. */
/** Drops post ids from every cached list, including an emptied chat activity card. */
function removeIdsFromQueryResults (state, ids) {
  const drop = new Set(ids.filter(id => id != null && id !== '').map(String))
  if (drop.size === 0) return state
  return mapValues(state, results => {
    if (!results?.ids) return results
    const nextIds = results.ids.filter(id => !drop.has(String(id)))
    if (nextIds.length === results.ids.length) return results
    const removed = results.ids.length - nextIds.length
    const total = (results.total || results.total === 0)
      ? Math.max(0, results.total - removed)
      : results.total
    return { ...results, ids: nextIds, total }
  })
}

function replaceIdInQueryResults (state, fromId, toId) {
  if (!fromId || String(fromId) === String(toId)) return state
  const from = String(fromId)
  const to = String(toId)
  return mapValues(state, results => {
    if (!results?.ids) return results
    if (!results.ids.some(id => String(id) === from)) return results
    return {
      ...results,
      ids: uniq(results.ids.map(id => String(id) === from ? to : id))
    }
  })
}

function prependIdForCreate (state, type, params, id) {
  const key = buildKey(type, params)
  if (!state[key]) return state
  return {
    ...state,
    [key]: moveIdToFront(state[key], id)
  }
}

/** Puts `id` at the front of a query-result id list, incrementing total when new. */
function moveIdToFront (results, id) {
  const idStr = String(id)
  const ids = results.ids || []
  const without = ids.filter(x => String(x) !== idStr)
  const alreadyHad = without.length !== ids.length
  return {
    ...results,
    ids: [idStr].concat(without),
    total: alreadyHad ? results.total : (results.total || results.total === 0) && results.total + 1,
    hasMore: results.hasMore
  }
}

function appendId (state, type, params, id) {
  const key = buildKey(type, params)
  if (!state[key]) return state
  return !state[key].ids.includes(id)
    ? {
        ...state,
        [key]: {
          ids: state[key].ids.concat(id),
          total: (state[key].total || state[key].total === 0) && state[key].total + 1,
          hasMore: state[key].hasMore
        }
      }
    : state
}

// If replace is false add new ids to the existing list, if true then replace list
function updateIds (state, type, params, data, replace = false) {
  if (!data) return state
  const { items = [], total, hasMore } = data
  const key = buildKey(type, params)
  const existingIds = get('ids', state[key]) || []
  const newIds = items.map(x => x.id)
  return {
    ...state,
    [key]: {
      ids: replace ? newIds : uniq(existingIds.concat(newIds)),
      total,
      hasMore
    }
  }
}

// selector factory

export function makeGetQueryResults (actionType) {
  return (state, props) => {
    // TBD: Sometimes parameters like 'id' and 'groupSlug' are to be found in the
    // URL, in which case they are in e.g. props.match.params.id; and sometimes
    // they are passed directly to a component. Should buildKey handle both
    // cases?
    const key = buildKey(actionType, props)
    // NOTE: cannot use lodash.get here because boundingBox string includes [, ] and . characters which are special in get
    return state.queryResults ? state.queryResults[key] : null
  }
}

// action factory

export function makeDropQueryResults (actionType) {
  return props => {
    const key = buildKey(actionType, props)
    return {
      type: DROP_QUERY_RESULTS,
      payload: key
    }
  }
}

export function buildKey (type, params) {
  return JSON.stringify({
    type,
    params: omitBy(v => isNull(v) || (Array.isArray(v) && isEmpty(v)), pick(queryParamWhitelist, params))
  })
}

export const queryParamWhitelist = [
  'autocomplete',
  'activePostsOnly',
  'afterTime',
  'announcementsOnly',
  'beforeTime',
  'childPostInclusion',
  'context',
  'collectionToFilterOut',
  'createdBy',
  'farmQuery',
  'filter',
  'first',
  'forCollection',
  'fundingRoundCapability',
  'groupId',
  'groupIds',
  'groupRoleIds',
  'groupSlug',
  'groupSlugs',
  'groupType',
  'hasDueDate',
  'id',
  'interactedWithBy',
  'mentionsOf',
  'muted',
  'order',
  'page',
  'parentSlugs',
  'savedBy',
  'search',
  'slug',
  'sortBy',
  'topic',
  'topics',
  'trackCompleted',
  'type', // TODO: why do we have type & filter? should only need one
  'types',
  'page',
  'nearCoord'
]

// Resolve query-result ids in list order. Each id is a hash lookup; query ids
// may be strings while redux-orm stored a number, or the reverse.
export function modelsForIds (model, ids) {
  if (!ids || ids.length === 0) return []
  const seen = new Set()
  const models = []
  for (const id of ids) {
    const row = modelForResultId(model, id)
    if (!row || seen.has(String(row.id))) continue
    seen.add(String(row.id))
    models.push(row)
  }
  return models
}

function modelForResultId (model, id) {
  if (id == null || id === '') return null
  const direct = model.safeWithId(id)
  if (direct) return direct

  const asString = String(id)
  if (asString !== id) {
    const byString = model.safeWithId(asString)
    if (byString) return byString
  }

  if (typeof id === 'number' || !/^-?\d+$/.test(asString)) return null
  const asNumber = Number(asString)
  if (!Number.isSafeInteger(asNumber)) return null
  return model.safeWithId(asNumber)
}

export function makeQueryResultsModelSelector (resultsSelector, modelName, transform = i => i) {
  return ormCreateSelector(
    orm,
    resultsSelector,
    (session, results) => {
      if (isEmpty(results) || isEmpty(results.ids)) return []
      return modelsForIds(session[modelName], results.ids).map(transform)
    })
}
