import { GraphQLError } from 'graphql'
import { curry, includes, isEmpty, values } from 'lodash'
import { DateTime } from 'luxon'
import addTermToQueryBuilder from './addTermToQueryBuilder'
import prefixTsQuery from './prefixTsQuery'

/**
 * Keeps the posts whose title, details or creator's name contain the search term, matched
 * anywhere and case-insensitively (% and _ taken literally), as the stream's search does.
 * Substring ILIKE rather than full-text search, because FTS prefix matching only hits word starts.
 * The creator is a left join on the post's own user_id, so Postgres checks the name only for the
 * posts the rest of the query keeps: an `IN (users whose name matches)` subquery made it scan
 * every post's text first (see TaskStatus.tasksQuery). A blank term adds no filter.
 */
export function addPostSearch (q, search) {
  const text = isEmpty(search) ? '' : String(search).trim()
  if (!text) return
  // Alias avoids conflicting with callers that already join `users` (e.g. forPosts)
  const term = `%${text.replace(/[%_\\]/g, '\\$&')}%`
  q.leftJoin('users as post_creators', 'posts.user_id', '=', 'post_creators.id')
  q.where(function () {
    this.whereRaw('posts.name ilike ?', [term])
      .orWhereRaw('posts.description ilike ?', [term])
      .orWhereRaw('post_creators.name ilike ?', [term])
  })
}

/**
 * Keeps the posts with a due date (end time) when hasDueDate is true, or those without one when
 * it is false. Undefined or null keeps both.
 */
export function addDueDateFilter (q, hasDueDate) {
  if (hasDueDate === true) q.whereNotNull('posts.end_time')
  else if (hasDueDate === false) q.whereNull('posts.end_time')
}

export const filterAndSortPosts = curry((opts, q) => {
  const {
    activePostsOnly = false,
    afterTime,
    beforeTime,
    boundingBox,
    collectionToFilterOut,
    cursor,
    forCollection,
    hasDueDate,
    isAnnouncement,
    isFulfilled,
    order,
    rsvpResponse,
    savedBy,
    currentUserId,
    search,
    sortBy = 'updated',
    topic,
    type,
    types
  } = opts

  let { topics = [] } = opts

  const sortColumns = {
    created: 'posts.created_at',
    id: 'posts.id',
    order: 'collections_posts.order', // Only works if forCollection is set
    reactions: 'posts.num_people_reacts',
    saved: 'posts_users.saved_at', // Only works if savedBy is set
    start_time: 'posts.start_time',
    updated: 'posts.updated_at',
    votes: 'posts.num_people_reacts' // Need to remove once Mobile has been ported to reactions
  }

  const sort = sortColumns[sortBy] || values(sortColumns).find(v => v === 'posts.' + sortBy || v === sortBy)
  if (!sort) {
    throw new GraphQLError(`Cannot sort by "${sortBy}"`)
  }

  if (cursor) {
    if (order === 'asc') {
      q.where('posts.id', '>', cursor)
    } else {
      q.where('posts.id', '<', cursor)
    }
  }

  const { CHAT, DISCUSSION, REQUEST, OFFER, PROJECT, EVENT, LIVE_ROOM, RESOURCE, PROPOSAL } = Post.Type

  if (isAnnouncement) {
    q.where('announcement', true).andWhere('posts.created_at', '>=', DateTime.now().minus({ months: 1 }).toISODate())
  }

  if (isFulfilled === true) {
    q.where(q2 => {
      q2.whereNotNull('posts.fulfilled_at')
        .orWhere('posts.end_time', '<', DateTime.now().toISODate())
    })
  } else if (isFulfilled === false) {
    q.whereNull('posts.fulfilled_at')
      .andWhere(q2 => {
        q2.whereNull('posts.end_time')
          .orWhere('posts.end_time', '>=', DateTime.now().toISODate())
      })
  }

  addDueDateFilter(q, hasDueDate)

  if (activePostsOnly) {
    q.whereNull('posts.fulfilled_at')
      .andWhere(q2 => {
        q2.whereNull('posts.end_time')
          .orWhere('posts.end_time', '>=', DateTime.now().toISODate())
      })
  }

  // NB: ongoing posts are returned in both cases
  // NB: calendarView needs WHERE post.start_time < beforeTime AND post.end_time >= afterTime.
  // A post with only one of the two (a task with just a due date, which is its end time) is
  // at that one time, so it counts as both its start and its end.
  if (afterTime) {
    q.whereRaw('coalesce(posts.end_time, posts.start_time) >= ?', [afterTime])
  }

  if (beforeTime) {
    q.whereRaw('coalesce(posts.start_time, posts.end_time) < ?', [beforeTime])
  }

  if (forCollection) {
    q.join('collections_posts', (j) => {
      j.on('collections_posts.post_id', '=', 'posts.id')
      j.andOn(bookshelf.knex.raw('collections_posts.view_id = ?', [forCollection]))
    })
    q.whereIn('posts.id', bookshelf.knex.raw(
      'select post_id from collections_posts where view_id = ?',
      [forCollection]
    ))
  }

  if (savedBy) {
    q.join('posts_users', 'posts_users.post_id', '=', 'posts.id')
    q.select('posts_users.saved_at')
    q.whereIn('posts_users.user_id', savedBy)
    q.whereNotNull('posts_users.saved_at')
  }

  if (collectionToFilterOut) {
    q.whereNotIn('posts.id', bookshelf.knex.raw(
      'select post_id from collections_posts where view_id = ?',
      [collectionToFilterOut]
    ))
  }

  // Filter by RSVP response for events
  if (rsvpResponse && currentUserId) {
    q.join('event_invitations', function () {
      this.on('event_invitations.event_id', '=', 'posts.id')
        .andOn('event_invitations.user_id', '=', bookshelf.knex.raw('?', [currentUserId]))
    })
    if (rsvpResponse === 'yes+interested') {
      q.whereIn('event_invitations.response', ['yes', 'interested'])
    } else {
      q.where('event_invitations.response', rsvpResponse)
    }
  }

  const streamTypes = [DISCUSSION, REQUEST, OFFER, PROJECT, PROPOSAL, EVENT, LIVE_ROOM, RESOURCE]
  const streamTypesWithNotices = [...streamTypes, ...Post.NOTICE_TYPES]

  // all+notices is All Activity with "Show chat activity" on. Blank / "all"
  // must stay stream types only so turning that setting off actually hides notices.
  // all+notices must win over a types array (the web client may send both).
  if (type === 'all+notices') {
    q.whereIn('posts.type', streamTypesWithNotices)
  } else if ((!type || type === 'all') && !(types && types.length)) {
    q.whereIn('posts.type', streamTypes)
  } else if (types && types.length && type && type !== 'chat' && includes(values(Post.Type), type)) {
    // A specific type filter narrows the view's allowed types rather than being overridden by them
    q.whereIn('posts.type', types.filter(t => t === type))
  } else if (types && types.length) {
    q.whereIn('posts.type', types)
  } else if (type === 'chat') {
    q.whereIn('posts.type', [CHAT, ...streamTypes])
  } else if (type === 'all+welcome') {
    q.whereIn('posts.type', streamTypes)
  } else {
    if (!includes(values(Post.Type), type)) {
      throw new GraphQLError(`unknown post type: "${type}"`)
    }
    q.where({ 'posts.type': type })
  }

  addPostSearch(q, search)

  if (topic) {
    topics = topics.concat(topic)
  }

  if (!isEmpty(topics)) {
    q.join('posts_tags', 'posts_tags.post_id', 'posts.id')
    if (/^\d+$/.test(topics[0])) { // topic ID
      q.whereIn('posts_tags.tag_id', topics)
    } else { // topic name
      q.join('tags', 'posts_tags.tag_id', 'tags.id')
      q.whereIn('tags.name', topics)
    }
  }

  if (boundingBox) {
    q.join('locations', 'locations.id', '=', 'posts.location_id')
    q.whereRaw('locations.center && ST_MakeEnvelope(?, ?, ?, ?, 4326)', [boundingBox[0].lng, boundingBox[0].lat, boundingBox[1].lng, boundingBox[1].lat])
  }

  if (sort) {
    q.orderBy(sort, order || (sortBy === 'order' ? 'asc' : 'desc'))
  }
})

const FUNDING_ROUND_CAPABILITIES = ['submit', 'vote', 'notSubmit', 'notVote']

/** SQL: empty role list = everyone; otherwise the user holds one of those parent-group roles. */
function userHasFundingRoundRoleSql (rolesColumn) {
  return `(
    jsonb_array_length(coalesce(fr.${rolesColumn}, '[]'::jsonb)) = 0
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(coalesce(fr.${rolesColumn}, '[]'::jsonb)) AS role
      INNER JOIN group_memberships_group_roles gmgr
        ON gmgr.user_id = users.id
        AND gmgr.group_id = coalesce(g.parent_id, g.id)
        AND (role->>'id') ~ '^[0-9]+$'
        AND gmgr.group_role_id = (role->>'id')::bigint
    )
  )`
}

function applyFundingRoundCapabilityFilter (q, groupId, capability) {
  const canSubmit = userHasFundingRoundRoleSql('submitter_roles')
  const canVote = userHasFundingRoundRoleSql('voter_roles')
  const conditions = {
    submit: canSubmit,
    vote: canVote,
    notSubmit: `NOT ${canSubmit}`,
    notVote: `NOT ${canVote}`
  }
  q.whereRaw(`
    EXISTS (
      SELECT 1
      FROM groups g
      INNER JOIN funding_rounds fr ON fr.id = g.funding_round_id
      WHERE g.id = ?
        AND (${conditions[capability]})
    )
  `, [groupId])
}

/**
 * Orders by name. Users with no name (null, empty or whitespace only) always go last,
 * whichever direction the names are sorted in.
 */
function orderByUserName (q, order) {
  q.orderByRaw('(coalesce("users"."name", \'\') !~ \'\\S\') asc')
  q.orderByRaw(`lower(trim("users"."name")) ${order || 'asc'}`)
}

/**
 * Orders by distance from the viewer's saved location. Members without a geocoded location
 * (no locations row, even if they typed a location) go last in either direction. Ties sort by
 * name, then id so pages are stable. With no viewer, or a viewer without a location, every
 * distance is null, which leaves the default name order.
 */
function orderByDistanceFrom (q, viewerId, order) {
  // Subqueries, not joins: the bounding box filter already joins locations, and forUsers groups by users.id
  q.orderByRaw(`ST_Distance(
    (select member_location.center::geography from locations member_location where member_location.id = users.location_id),
    (select viewer_location.center::geography from users viewer
      join locations viewer_location on viewer_location.id = viewer.location_id where viewer.id = ?)
  ) ${order || 'asc'} nulls last`, [viewerId || null])
  orderByUserName(q)
  q.orderBy('users.id', 'asc')
}

/**
 * viewerId is only used to sort by distance. It must be the logged-in user, never a client
 * argument, so nobody can sort by distance from another person.
 */
export const filterAndSortUsers = curry(({ autocomplete, boundingBox, groupId, groupRoleId, groupRoleIds, order, search, sortBy, trackCompleted, fundingRoundCapability, viewerId }, q) => {
  if (autocomplete) {
    // Special characters split words, so "o'brien" matches "O'Brien" (indexed as "o" and "brien")
    const query = prefixTsQuery(autocomplete, { splitWords: true })

    // Input with no usable words (only whitespace or punctuation) skips the name filter
    if (query) {
      q.whereRaw('to_tsvector(\'simple\', users.name) @@ to_tsquery(\'simple\', ?)', [query])
      q.orderByRaw('ts_rank_cd(to_tsvector(\'simple\', users.name), to_tsquery(\'simple\', ?)) DESC', [query])
    }
  }

  // Collect all role IDs from single groupRoleId and/or groupRoleIds array, deduplicated
  const roleFilterIds = []
  if (groupRoleId) roleFilterIds.push(groupRoleId)
  if (Array.isArray(groupRoleIds)) roleFilterIds.push(...groupRoleIds)

  if (roleFilterIds.length > 0) {
    const dedupedIds = [...new Set(roleFilterIds.map(id => String(id)))]
    q.leftJoin('group_memberships_group_roles', 'group_memberships_group_roles.user_id', '=', 'users.id')
    // A group_role_id belongs to exactly one group, so it scopes itself; adding
    // the queried group's id here broke spaces, whose role assignments live on
    // the parent group while the membership being filtered is the space's own
    if (dedupedIds.length === 1) {
      q.where('group_memberships_group_roles.group_role_id', '=', dedupedIds[0])
    } else {
      q.whereIn('group_memberships_group_roles.group_role_id', dedupedIds)
    }
  }

  // Track space membership: completedAt lives on group_memberships.settings
  if (typeof trackCompleted === 'boolean') {
    if (trackCompleted) {
      q.whereRaw("(group_memberships.settings->>'completedAt') is not null")
    } else {
      q.whereRaw("(group_memberships.settings->>'completedAt') is null")
    }
  }

  if (fundingRoundCapability) {
    if (!FUNDING_ROUND_CAPABILITIES.includes(fundingRoundCapability)) {
      throw new GraphQLError(`Cannot filter by fundingRoundCapability "${fundingRoundCapability}"`)
    }
    applyFundingRoundCapabilityFilter(q, groupId, fundingRoundCapability)
  }

  if (search) {
    q.whereIn('users.id', FullTextSearch.search({
      term: search,
      type: 'person',
      subquery: true
    }))
  }

  if (sortBy && !['name', 'location', 'join', 'last_active_at'].includes(sortBy)) {
    throw new GraphQLError(`Cannot sort by "${sortBy}"`)
  }

  if (order && !['asc', 'desc'].includes(order.toLowerCase())) {
    throw new GraphQLError(`Cannot use sort order "${order}"`)
  }

  if (sortBy === 'join') {
    q.orderBy('group_memberships.created_at', order || 'desc')
  } else if (!sortBy || sortBy === 'name') {
    orderByUserName(q, order)
  } else if (sortBy === 'location') {
    orderByDistanceFrom(q, viewerId, order)
  } else {
    q.orderByRaw(`${sortBy} ${order || 'asc'} NULLS LAST`)
  }

  if (boundingBox) {
    q.join('locations', 'locations.id', '=', 'users.location_id')
    const bb = [boundingBox[0].lng, boundingBox[0].lat, boundingBox[1].lng, boundingBox[1].lat]
    q.whereRaw('locations.center && ST_MakeEnvelope(?, ?, ?, ?, 4326)', bb)
  }
})

// "Recently active" counts posts in this many days
export const RECENT_ACTIVITY_WINDOW_DAYS = 30

// System notices, not something a member posted
const NON_ACTIVITY_POST_TYPES = ['welcome', 'chat_activity']

/**
 * CTE body counting each group's posts in the recent-activity window.
 * Limited to the window so it reads only recent posts (posts_created_at_index).
 */
export function recentActivitySql (windowDays = RECENT_ACTIVITY_WINDOW_DAYS) {
  return bookshelf.knex.raw(`
    SELECT gp.group_id, count(*)::int AS recent_post_count
    FROM posts p
    JOIN groups_posts gp ON gp.post_id = p.id
    WHERE p.created_at >= now() - make_interval(days => ?)
      AND p.active = true
      AND p.type NOT IN (${NON_ACTIVITY_POST_TYPES.map(() => '?').join(', ')})
    GROUP BY gp.group_id
  `, [windowDays, ...NON_ACTIVITY_POST_TYPES])
}

export const filterAndSortGroups = curry((opts, q) => {
  const { search, sortBy = 'name', boundingBox, order } = opts

  if (search) {
    addTermToQueryBuilder(search, q, {
      columns: ['groups.name', 'groups.description', 'groups.location']
    })
  }

  if (boundingBox) {
    q.leftJoin('locations', 'locations.id', '=', 'groups.location_id')
    const bb = [boundingBox[0].lng, boundingBox[0].lat, boundingBox[1].lng, boundingBox[1].lat]
    q.where(q2 =>
      q2.whereRaw('locations.center && ST_MakeEnvelope(?, ?, ?, ?, 4326)', bb)
        .orWhereRaw('ST_Intersects(groups.geo_shape, ST_MakeEnvelope(?, ?, ?, ?, 4326))', bb)
    )
  }

  if (sortBy === 'size') {
    q.with('member_count', bookshelf.knex.raw(`
      SELECT group_id, COUNT(group_id) as size from group_memberships GROUP BY group_id
    `))
    q.join('member_count', 'groups.id', '=', 'member_count.group_id')
  }

  if (sortBy === 'recent') {
    // Most posts in the window first; groups with none follow, then by name
    q.with('recent_activity', recentActivitySql())
    q.leftJoin('recent_activity', 'groups.id', 'recent_activity.group_id')
    q.orderByRaw('coalesce(recent_activity.recent_post_count, 0) desc')
    q.orderByRaw('lower(groups.name) asc')
    q.orderBy('groups.id', 'asc')
    return
  }

  q.orderBy(sortBy || 'name', order || sortBy === 'size' ? 'desc' : 'asc')
})

export const filterAndSortContentAccess = curry((opts, q) => {
  const {
    groupIds,
    search,
    accessType,
    status,
    offeringId,
    trackId,
    groupId,
    groupRoleId,
    sortBy = 'created_at',
    order
  } = opts

  // Filter by group IDs (groups that granted the access)
  if (groupIds && groupIds.length > 0) {
    q.whereIn('content_access.granted_by_group_id', groupIds)
  }

  // Filter by user name search
  if (search) {
    q.join('users', 'users.id', '=', 'content_access.user_id')
    q.whereRaw('users.name ilike ?', `%${search}%`)
  }

  // Filter by access type
  if (accessType) {
    q.where('content_access.access_type', accessType)
  }

  // Filter by status
  if (status) {
    q.where('content_access.status', status)
  }

  // Filter by offering ID
  if (offeringId) {
    q.where('content_access.product_id', offeringId)
  }

  // Filter by track ID (legacy)
  if (trackId) {
    q.where('content_access.track_id', trackId)
  }

  // Filter by target group/space ID
  if (groupId) {
    q.where('content_access.group_id', groupId)
  }

  // Filter by group role ID
  if (groupRoleId) {
    q.where('content_access.group_role_id', groupRoleId)
  }

  // Validate sortBy
  const validSortColumns = {
    created_at: 'content_access.created_at',
    expires_at: 'content_access.expires_at',
    user_name: 'users.name'
  }

  const sortColumn = validSortColumns[sortBy]
  if (!sortColumn) {
    throw new GraphQLError(`Cannot sort by "${sortBy}"`)
  }

  // Validate order
  if (order && !['asc', 'desc'].includes(order.toLowerCase())) {
    throw new GraphQLError(`Cannot use sort order "${order}"`)
  }

  // If sorting by user name and not already joined, join users table
  if (sortBy === 'user_name' && !search) {
    q.join('users', 'users.id', '=', 'content_access.user_id')
  }

  // Apply sorting
  if (sortBy === 'user_name') {
    q.orderByRaw(`lower("users"."name") ${order || 'asc'}`)
  } else {
    q.orderBy(sortColumn, order || 'desc')
  }
})
