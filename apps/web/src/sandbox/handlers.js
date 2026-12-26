import { parseGraphql } from './parseGraphql'
import { buildDefaultTaskStatuses, sid } from './seed/helpers'
import { validateGroupTheme } from 'util/groupTheme'

/**
 * Handle a GraphQL operation against the in-memory sandbox seed.
 * Mutates the seed for create/update/delete so subsequent refetches stay consistent.
 */
export function handleGraphql ({ query, variables = {} }, seed) {
  const { kind, operationName, rootField } = parseGraphql(query)

  if (kind === 'mutation') {
    return handleMutation(operationName, rootField, variables, seed)
  }

  return handleQuery(operationName, rootField, variables, seed, query)
}

function handleQuery (operationName, rootField, variables, seed, query) {
  switch (operationName) {
    case 'CheckLogin':
    case 'MeQuery':
    case 'CheckForNewNotifications':
      return { data: { me: presentMe(seed) } }

    case 'FetchForGroup':
    case 'FetchGroupDetails':
    case 'FetchGroupViews':
    case 'FetchGroupSpaces':
    case 'FetchGroupRelationships':
      return { data: { group: presentGroup(seed, findGroup(seed, variables)) } }

    case 'FetchGroupsMenuData':
    case 'FetchGroups':
      return { data: { groups: presentGroupQuerySet(seed, variables) } }

    case 'GroupPostsQuery':
      return presentGroupPostsResponse(seed, variables)

    case 'PostsQuery':
      return { data: { posts: presentPostsForMapOrStream(seed, variables) } }

    case 'FetchPost':
    case 'CommentsQuery':
      return { data: { post: presentPost(seed, findPost(seed, variables.id)) } }

    case 'MessageThreadsQuery':
      return {
        data: {
          me: {
            ...presentMe(seed),
            messageThreads: paginate(seed.messageThreads, variables.first, variables.offset)
          }
        }
      }

    case 'MessageThreadQuery':
      return { data: { messageThread: findThread(seed, variables.id) } }

    case 'MessageThreadMessagesQuery': {
      const thread = findThread(seed, variables.id)
      return {
        data: {
          messageThread: thread
            ? { ...thread, messages: paginate(thread.messages?.items || [], 50, 0) }
            : null
        }
      }
    }

    case 'FetchGroupMembers':
    case 'FetchGroupMembersForGraph':
    case 'FetchRecentlyActiveMembers':
    case 'fetchMembersForGroupRole': {
      const group = findGroup(seed, variables)
      const members = filterByGroupRoles(membersForGroup(seed, group), variables.groupRoleIds)
      return {
        data: {
          group: {
            ...presentGroup(seed, group),
            members: paginate(members, variables.first, variables.offset)
          }
        }
      }
    }

    case 'fetchGroupRoleDetails': {
      const group = findGroup(seed, variables)
      const members = filterByGroupRoles(membersForGroup(seed, group), variables.groupRoleIds)
      return {
        data: {
          group: { ...presentGroup(seed, group), members: paginate(members, variables.first, variables.offset) },
          responsibilities: presentResponsibilities(seed, variables)
        }
      }
    }

    case 'FetchRoleMemberCounts': {
      // Aliased per-role counts: `r<roleId>: members (first: 1, groupRoleIds: ["<roleId>"]) { total }`
      const group = findGroup(seed, variables)
      const members = membersForGroup(seed, group)
      const counts = {}
      for (const [, alias, roleId] of String(query).matchAll(/\b(r\d+)\s*:\s*members\s*\([^)]*groupRoleIds:\s*\["(\d+)"\]/g)) {
        counts[alias] = { total: filterByGroupRoles(members, [roleId]).length }
      }
      return { data: { group: { ...presentGroup(seed, group), ...counts } } }
    }

    case 'PeopleAutocompleteQuery':
    case 'PeopleQuery':
      return { data: { people: presentPeopleQuerySet(seed, variables) } }

    case 'FetchTopics':
      return { data: { groupTopics: { items: [], total: 0, hasMore: false } } }

    case 'FetchPlatformAgreements':
      return { data: { platformAgreements: [] } }

    case 'FetchMyTracks':
      return { data: { me: { ...presentMe(seed), tracks: { items: [seed.track], total: 1, hasMore: false } } } }

    case 'FetchGroupTracks':
      return { data: { group: { ...presentGroup(seed, findGroup(seed, variables)), tracks: { items: [seed.track], total: 1, hasMore: false } } } }

    case 'FetchMyDrafts':
      return { data: { myDrafts: [] } }

    case 'FetchDraft':
      return { data: { draft: null } }

    case 'FetchAllMyGroupsSpaces':
      return { data: { me: presentMe(seed) } }

    case 'CheckIsPostPublic':
      return { data: { post: findPost(seed, variables.id) ? { id: variables.id, isPublic: false } : null } }

    case 'CheckIsGroupViewable':
      return { data: { group: findGroup(seed, variables) ? { id: findGroup(seed, variables).id } : null } }

    case 'FetchPerson': {
      const person = findPerson(seed, variables.id)
      return { data: { person } }
    }

    case 'NotificationsQuery':
      if (variables.resetCount !== false) {
        seed.me.newNotificationCount = 0
      }
      return { data: { notifications: paginate(seed.notifications || [], variables.first, variables.offset) } }

    case 'Search':
      return { data: { search: presentSearch(seed, variables) } }

    case 'FetchTaskBoard':
      return { data: { group: presentTaskBoard(seed, variables, { withTasks: true }) } }

    case 'FetchTaskStatuses':
      return { data: { group: presentTaskBoard(seed, variables) } }

    case 'FetchExistingTaskStatuses': {
      // Only boards that already have columns; none are made for the editor's column choice
      const group = findGroup(seed, variables)
      const existing = group && seed.taskStatuses?.[group.id]
      return { data: { group: group ? { id: group.id, taskStatuses: (existing || []).map(presentTaskStatus) } : null } }
    }

    case 'FetchTaskColumnPage':
      return { data: { group: presentTaskColumnPage(seed, variables) } }

    case 'FetchTaskEvents':
      return { data: { group: presentTaskEvents(seed, variables) } }

    default:
      return defaultQuery(rootField, variables, seed, query)
  }
}

/**
 * MapExplorer and similar callers use anonymous `query (...) { group { posts: viewPosts(...) } }`
 * documents. Attach posts whenever the document asks for posts/viewPosts.
 */
function queryRequestsGroupPosts (query = '') {
  return /\b(?:posts|viewPosts)\s*[(:{]/.test(String(query))
}

function hasValidLocationObject (post) {
  const center = post?.locationObject?.center
  if (!center) return false
  const lat = Number(center.lat)
  const lng = Number(center.lng)
  return Number.isFinite(lat) && Number.isFinite(lng)
}

/** Map queries pass boundingBox; drop posts that cannot be plotted. */
function presentPostsForMapOrStream (seed, variables) {
  const posts = presentPostQuerySet(seed, variables)
  if (variables.boundingBox == null) return posts
  const items = (posts.items || []).filter(hasValidLocationObject)
  return {
    ...posts,
    items,
    total: items.length,
    hasMore: false
  }
}

function presentGroupPostsResponse (seed, variables, { requireLocation } = {}) {
  const group = findGroup(seed, variables)
  let posts = presentPostQuerySet(seed, { ...variables, groupId: group?.id, slug: group?.slug })
  if (requireLocation || variables.boundingBox != null) {
    const items = (posts.items || []).filter(hasValidLocationObject)
    posts = {
      ...posts,
      items,
      total: items.length,
      hasMore: false
    }
  }
  return {
    data: {
      group: {
        ...presentGroup(seed, group),
        posts
      }
    }
  }
}

function defaultQuery (rootField, variables, seed, query) {
  switch (rootField) {
    case 'me':
      return { data: { me: presentMe(seed) } }
    case 'group':
      if (queryRequestsGroupPosts(query)) {
        // Map icon + drawer queries are anonymous; only return posts that can plot.
        return presentGroupPostsResponse(seed, variables, { requireLocation: true })
      }
      return { data: { group: presentGroup(seed, findGroup(seed, variables)) } }
    case 'groups':
      return { data: { groups: presentGroupQuerySet(seed, variables) } }
    case 'posts':
      return { data: { posts: presentPostsForMapOrStream(seed, variables) } }
    case 'post':
      return { data: { post: presentPost(seed, findPost(seed, variables.id)) } }
    case 'person':
      return { data: { person: findPerson(seed, variables.id) } }
    case 'people':
      return { data: { people: presentPeopleQuerySet(seed, variables) } }
    case 'messageThread':
      return { data: { messageThread: findThread(seed, variables.id) } }
    case 'search':
      return { data: { search: presentSearch(seed, variables) } }
    case 'notifications':
      return { data: { notifications: paginate(seed.notifications || [], variables.first, variables.offset) } }
    case 'fundingRound':
      return { data: { fundingRound: presentFundingRound(seed, variables.id) } }
    case 'track':
      return { data: { track: presentTrack(seed, variables.id) } }
    case 'responsibilities':
      return { data: { responsibilities: presentResponsibilities(seed, variables) } }
    // Plain GraphQL lists (not *QuerySet connections) — must be arrays
    case 'siteBanners':
    case 'allSiteBanners':
    case 'platformAgreements':
    case 'emailEnabledTesters':
    case 'myAuthorizedApps':
    case 'myApiKeys':
    case 'myDeveloperApps':
    case 'publicListingRequests':
    case 'platformMetrics':
    case 'activityCounts':
      return { data: { [rootField]: [] } }
    default:
      return { data: rootField ? { [rootField]: emptyForField(rootField) } : {} }
  }
}

/**
 * Fallback empty value for unhandled root fields.
 * Known plain lists (siteBanners, etc.) are handled in defaultQuery above.
 * Everything else ending in s / Set gets the paginated QuerySet shape.
 */
function emptyForField (rootField) {
  if (rootField.endsWith('s') || rootField.endsWith('Set')) {
    return { items: [], total: 0, hasMore: false }
  }
  return null
}

function handleMutation (operationName, rootField, variables, seed) {
  switch (rootField) {
    case 'createPost':
      return { data: { createPost: createPost(seed, variables) } }
    case 'updatePost':
      return { data: { updatePost: updatePost(seed, variables) } }
    case 'deletePost':
      return { data: { deletePost: deletePost(seed, variables) } }
    case 'createComment':
      return { data: { createComment: createComment(seed, variables) } }
    case 'updateComment':
      return { data: { updateComment: updateComment(seed, variables) } }
    case 'deleteComment':
      return { data: { deleteComment: true } }
    case 'reactOn':
      return { data: { reactOn: { id: sid('reaction', String(Date.now())) } } }
    case 'deleteReaction':
      return { data: { deleteReaction: true } }
    case 'completePost':
      return { data: { completePost: completePost(seed, variables) } }
    case 'fulfillPost':
    case 'unfulfillPost': {
      const post = findPost(seed, variables.postId)
      if (post?.type === 'task') setTaskDoneOnBoards(seed, post, rootField === 'fulfillPost')
      return { data: { [rootField]: { success: true } } }
    }
    case 'moveTask':
      return { data: { moveTask: moveTask(seed, variables) } }
    case 'assignTask':
      return { data: { assignTask: assignTask(seed, variables) } }
    case 'unassignTask':
      return { data: { unassignTask: unassignTask(seed, variables) } }
    case 'createTaskStatus':
      return { data: { createTaskStatus: createTaskStatus(seed, variables) } }
    case 'updateTaskStatus':
      return { data: { updateTaskStatus: updateTaskStatus(seed, variables) } }
    case 'deleteTaskStatus':
      return { data: { deleteTaskStatus: deleteTaskStatus(seed, variables) } }
    case 'enrollInTrack':
      return { data: { enrollInTrack: enrollInTrack(seed, variables) } }
    case 'leaveTrack':
      return { data: { leaveTrack: leaveTrack(seed, variables) } }
    case 'updateMe':
      return { data: { updateMe: updateMe(seed, variables) } }
    case 'importGroupThemeFromUrl':
      throw new Error('Importing a theme from a website is not available in the demo')
    case 'updateGroupTheme':
      return { data: { updateGroupTheme: updateGroupTheme(seed, variables) } }
    case 'suggestGroupViews':
    case 'designGroupViewTurn':
      throw new Error('Designing views with AI is not available in the demo')
    case 'createMessage':
      return { data: { createMessage: createMessage(seed, variables) } }
    case 'findOrCreateThread':
      return { data: { findOrCreateThread: findOrCreateThread(seed, variables) } }
    case 'markActivityRead':
      return { data: { markActivityRead: markActivityRead(seed, variables) } }
    case 'markAllActivitiesRead':
      return { data: { markAllActivitiesRead: markAllActivitiesRead(seed) } }
    case 'findOrCreateLocation':
      return {
        data: {
          findOrCreateLocation: {
            id: sid('location', String(Date.now())),
            fullText: variables.data?.fullText || '',
            center: { lat: 37.8044, lng: -122.2712 }
          }
        }
      }
    case 'findOrCreateLinkPreviewByUrl':
      return { data: { findOrCreateLinkPreviewByUrl: null } }
    case 'createInvitation':
      return {
        data: {
          createInvitation: {
            invitations: [],
            error: 'Create an account to invite people'
          }
        }
      }
    case 'createStripeCheckoutSession':
      return {
        data: {
          createStripeCheckoutSession: {
            sessionId: null,
            url: null,
            success: false,
            error: 'Not available in the demo'
          }
        }
      }
    case 'login':
    case 'logout':
    case 'register':
    case 'verifyEmail':
    case 'sendPasswordReset':
    case 'sendEmailVerification':
      return { data: { [rootField]: { error: 'Not available in the demo' } } }
    default: {
      if (!rootField) return { data: {} }
      const payload = variables.data
        ? { id: sid('mut', String(Date.now())), ...variables.data }
        : { success: true, id: variables.id || sid('mut', String(Date.now())), ...variables }
      return { data: { [rootField]: payload } }
    }
  }
}

/**
 * Plain list (not a QuerySet). By groupRoleId: that role's responsibilities,
 * with responsibilityId as the edit forms expect. By groupId: every
 * responsibility available to assign in the group.
 */
function presentResponsibilities (seed, { groupRoleId }) {
  if (groupRoleId) {
    const role = seed.groups.roles.find(r => String(r.id) === String(groupRoleId))
    return (role?.responsibilities?.items || []).map(r => ({ ...r, responsibilityId: r.id }))
  }
  return seed.groups.responsibilities
}

function presentMe (seed) {
  return seed.me
}

function presentFundingRound (seed, id) {
  if (!id || String(id) !== String(seed.fundingRound.id)) return null
  const fundingSpace = seed.groups.spaces.funding
  return {
    ...seed.fundingRound,
    group: {
      id: fundingSpace.id,
      name: fundingSpace.name,
      slug: fundingSpace.slug,
      bannerUrl: fundingSpace.bannerUrl,
      description: fundingSpace.description,
      homeRoute: fundingSpace.homeRoute,
      memberCount: fundingSpace.memberCount,
      parentGroup: {
        id: seed.groups.main.id,
        slug: seed.groups.main.slug
      }
    }
  }
}

/**
 * The funding round as nested in a group. Group queries don't select its submissions
 * (a PostQuerySet); the view falls back to this object until the round itself is fetched
 * and expects submissions to be missing or an array there.
 */
function presentGroupFundingRound (seed) {
  const { submissions, ...round } = presentFundingRound(seed, seed.fundingRound.id)
  return round
}

function presentTrack (seed, id) {
  if (!id || String(id) !== String(seed.track.id)) return null
  const trackSpace = seed.groups.spaces.track
  return {
    ...seed.track,
    space: {
      id: trackSpace.id,
      name: trackSpace.name,
      description: trackSpace.description,
      bannerUrl: trackSpace.bannerUrl,
      slug: trackSpace.slug,
      type: trackSpace.type,
      homeRoute: trackSpace.homeRoute,
      parentGroup: {
        id: seed.groups.main.id,
        slug: seed.groups.main.slug
      }
    },
    enrolledUsers: {
      items: [{
        id: seed.ids.me,
        name: seed.peopleById[seed.ids.me]?.name,
        avatarUrl: seed.peopleById[seed.ids.me]?.avatarUrl,
        enrolledAt: seed.track.publishedAt,
        completedAt: null
      }],
      total: seed.track.numPeopleEnrolled || 1,
      hasMore: false
    }
  }
}

function presentTrackActionPosts (seed) {
  return (seed.track.actions || []).map(action => presentPost(seed, findPost(seed, action.id) || action))
}

function presentSpaceLinkedGroup (seed, linkedGroup) {
  if (!linkedGroup?.id) return linkedGroup
  const space = seed.groups.all.find(g => String(g.id) === String(linkedGroup.id))
  if (!space) return linkedGroup

  return {
    ...linkedGroup,
    groupViews: { items: presentGroupViews(seed, space) },
    track: String(space.id) === String(seed.groups.spaces.track.id)
      ? presentTrack(seed, seed.track.id)
      : (linkedGroup.track || null),
    fundingRound: String(space.id) === String(seed.groups.spaces.funding.id)
      ? presentGroupFundingRound(seed)
      : (linkedGroup.fundingRound || null)
  }
}

function presentGroupView (seed, view) {
  const enriched = view.type === 'space' && view.linkedGroup
    ? { ...view, linkedGroup: presentSpaceLinkedGroup(seed, view.linkedGroup) }
    : { ...view }

  if (enriched.type === 'track-actions') {
    return { ...enriched, collectionPosts: presentTrackActionPosts(seed) }
  }

  if (Array.isArray(enriched.collectionPosts)) {
    return {
      ...enriched,
      collectionPosts: enriched.collectionPosts.map(p => presentPost(seed, findPost(seed, p.id) || p))
    }
  }

  return enriched
}

function presentGroupViews (seed, group) {
  const views = seed.groupViews[group.id] || []
  return views.map(view => presentGroupView(seed, view))
}

function presentGroup (seed, group) {
  if (!group) return null
  const me = seed.peopleById[seed.ids.me]
  const members = membersForGroup(seed, group)
  return {
    ...group,
    canAccess: true,
    memberCount: group.type === 'space' ? members.length : group.memberCount,
    agreements: group.agreements || { items: [] },
    groupViews: { items: presentGroupViews(seed, group) },
    groupRoles: { items: seed.groups.roles.filter(role => !role.groupId || role.groupId === group.id || role.groupId === seed.groups.main.id) },
    stewards: { items: [me] },
    myInviteAccess: 'full',
    members: paginate(members, 20, 0),
    spaces: {
      items: group.id === seed.groups.main.id
        ? [seed.groups.spaces.chat, seed.groups.spaces.track, seed.groups.spaces.funding]
        : []
    },
    // The staff group is a child group of main (see buildMemberships)
    childGroups: { items: group.id === seed.groups.main.id ? [seed.groups.staff] : [] },
    parentGroups: { items: group.id === seed.groups.staff.id ? [seed.groups.main] : [] },
    fundingRound: group.id === seed.groups.spaces.funding.id ? presentGroupFundingRound(seed) : group.fundingRound || null,
    track: group.id === seed.groups.spaces.track.id ? presentTrack(seed, seed.track.id) : group.track || null
  }
}

function presentGroupQuerySet (seed, variables) {
  let items = seed.groups.all
  if (variables.groupIds?.length) {
    const ids = new Set(variables.groupIds.map(String))
    items = items.filter(g => ids.has(String(g.id)))
  }
  items = items.map(g => presentGroup(seed, g))
  return paginate(items, variables.first, variables.offset)
}

function presentPost (seed, post) {
  if (!post) return null
  const groups = (post.groups || []).map(g => {
    const full = seed.groups.all.find(item => item.id === g.id)
    return full ? { id: full.id, name: full.name, slug: full.slug, avatarUrl: full.avatarUrl } : g
  })
  const comments = post.comments || { items: [], total: post.commentsTotal || 0, hasMore: false }
  const commenters = post.commenters || uniquePresentCommenters(comments.items || [])
  return {
    ...post,
    groups,
    comments,
    commenters,
    commentersTotal: post.commentersTotal || commenters.length,
    commentsTotal: post.commentsTotal || comments.total || 0,
    postReactions: post.postReactions || [],
    myReactions: (post.postReactions || []).filter(r => r.userId === seed.ids.me)
  }
}

function uniquePresentCommenters (items) {
  const seen = new Set()
  const people = []
  for (const comment of items) {
    const person = comment.creator
    if (person?.id && !seen.has(String(person.id))) {
      seen.add(String(person.id))
      people.push({ id: person.id, name: person.name, avatarUrl: person.avatarUrl })
    }
  }
  return people
}

function timeMs (value) {
  if (!value) return NaN
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : NaN
}

/** Match the API: end_time >= afterTime, start_time < beforeTime. */
function filterByTimeWindow (items, variables) {
  const after = timeMs(variables.afterTime)
  const before = timeMs(variables.beforeTime)
  if (!Number.isFinite(after) && !Number.isFinite(before)) return items
  return items.filter(post => {
    const start = timeMs(post.startTime)
    const end = timeMs(post.endTime)
    if (Number.isFinite(after)) {
      const ends = Number.isFinite(end) ? end : start
      if (!Number.isFinite(ends) || ends < after) return false
    }
    if (Number.isFinite(before)) {
      if (!Number.isFinite(start) || start >= before) return false
    }
    return true
  })
}

function sortByStartTime (items, order) {
  return sortByTimestamp(items, 'startTime', order)
}

function sortByTimestamp (items, key, order) {
  const dir = order === 'asc' ? 1 : -1
  return [...items].sort((a, b) => (timeMs(a[key]) - timeMs(b[key])) * dir)
}

function presentPostQuerySet (seed, variables) {
  let items = listPosts(seed, variables)
  if (variables.types?.length) {
    items = items.filter(p => variables.types.includes(p.type))
  }
  const filterVal = variables.filter
  if (filterVal && filterVal !== 'all' && !filterVal.includes('+')) {
    items = items.filter(p => p.type === filterVal)
  }
  if (variables.search) {
    const q = String(variables.search).toLowerCase()
    items = items.filter(p =>
      (p.title || '').toLowerCase().includes(q) ||
      (p.details || '').toLowerCase().includes(q)
    )
  }
  items = items.filter(p => matchesDueDate(p, variables.hasDueDate))
  if (variables.createdBy?.length) {
    const ids = new Set(variables.createdBy.map(String))
    items = items.filter(p => ids.has(String(p.creator?.id)))
  }
  items = filterByTimeWindow(items, variables)
  if (variables.sortBy === 'start_time') {
    items = sortByStartTime(items, variables.order)
  } else if (variables.sortBy === 'updated' || variables.sortBy === 'created') {
    items = sortByTimestamp(items, variables.sortBy === 'updated' ? 'updatedAt' : 'createdAt', variables.order)
  }
  items = applyIdCursor(items, variables)
  items = items.map(p => presentPost(seed, p))
  return paginate(items, variables.first, variables.offset)
}

/**
 * Chat pages by post id the way the API does: asc is newer than the cursor,
 * desc is older. Leaving this off made "back to chat" append the same page again.
 * Offset-only stream queries keep seed order.
 */
function applyIdCursor (items, variables) {
  if (variables.sortBy !== 'id' && variables.cursor == null) return items
  const ascending = variables.order === 'asc'
  const cursorId = variables.cursor != null && variables.cursor !== '' ? Number(variables.cursor) : null
  let next = items
  if (Number.isFinite(cursorId)) {
    next = items.filter(post => {
      const id = Number(post.id)
      return ascending ? id > cursorId : id < cursorId
    })
  }
  return [...next].sort((a, b) => {
    const delta = Number(a.id) - Number(b.id)
    return ascending ? delta : -delta
  })
}

function listPosts (seed, variables) {
  const group = findGroup(seed, variables)
  if (group) {
    if (group.id === seed.groups.main.id) {
      // Chat rooms send filter: 'chat' and omit types when activity notices are on.
      const wantsChat = variables.filter === 'chat' ||
        (variables.types?.length === 1 && variables.types[0] === 'chat')
      if (wantsChat) return seed.posts.hubChat
      return seed.posts.mainStream
    }
    if (group.id === seed.groups.simple.id) {
      const wantsChat = variables.types?.length === 1 && variables.types[0] === 'chat'
      if (wantsChat) return seed.posts.simpleGroupChat
      return [...(seed.posts.simpleGroupStream || []), ...seed.posts.simpleGroupChat]
    }
    if (group.id === seed.groups.staff.id) {
      const wantsChat = variables.types?.length === 1 && variables.types[0] === 'chat'
      if (wantsChat) return seed.posts.staffGroupChat
      return [...(seed.posts.staffGroupStream || []), ...seed.posts.staffGroupChat]
    }
    if (group.id === seed.groups.spaces.chat.id) return seed.posts.chatSpace
    if (group.id === seed.groups.spaces.funding.id) return seed.posts.fundingSubmissions
    if (group.id === seed.groups.spaces.track.id) {
      const wantsChat = variables.types?.length === 1 && variables.types[0] === 'chat'
      if (wantsChat) return []
      return seed.track.actions
    }
  }
  if (variables.context === 'public') return []
  if (variables.context === 'my') {
    return Object.values(seed.posts.byId).filter(p => p.creator?.id === seed.ids.me)
  }
  return seed.posts.mainStream
}

function presentPeopleQuerySet (seed, variables) {
  let items = [seed.peopleById[seed.ids.me], ...seed.people]
  if (variables.autocomplete) {
    const q = String(variables.autocomplete).toLowerCase()
    items = items.filter(p => (p.name || '').toLowerCase().includes(q))
  }
  return paginate(items, variables.first, variables.offset)
}

/**
 * Local full-text search over seed people, posts, and comments.
 * Mirrors SearchResultQuerySet: items with polymorphic content + __typename.
 */
function presentSearch (seed, variables = {}) {
  const term = String(variables.search || variables.term || '').trim().toLowerCase()
  const typeFilter = variables.type && variables.type !== 'all' ? variables.type : null
  const groupIdSet = variables.groupIds?.length
    ? new Set(variables.groupIds.map(String))
    : null
  const first = variables.first || 10
  const offset = variables.offset || 0

  if (term.length < 2) {
    return { items: [], total: 0, hasMore: false }
  }

  const items = []

  if (!typeFilter || typeFilter === 'person') {
    const people = [seed.peopleById[seed.ids.me], ...seed.people].filter(Boolean)
    for (const person of people) {
      const haystack = [person.name, person.location, person.tagline, person.bio]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(term)) continue
      items.push({
        id: `sr-person-${person.id}`,
        content: {
          __typename: 'Person',
          id: person.id,
          name: person.name,
          location: person.location,
          avatarUrl: person.avatarUrl,
          skills: person.skills || { items: [] }
        }
      })
    }
  }

  if (!typeFilter || typeFilter === 'post') {
    for (const post of Object.values(seed.posts.byId)) {
      if (groupIdSet && !postInGroups(post, groupIdSet)) continue
      const haystack = [post.title, stripHtml(post.details)]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(term)) continue
      items.push({
        id: `sr-post-${post.id}`,
        content: {
          __typename: 'Post',
          ...presentPost(seed, post)
        }
      })
    }
  }

  if (!typeFilter || typeFilter === 'comment') {
    for (const post of Object.values(seed.posts.byId)) {
      if (groupIdSet && !postInGroups(post, groupIdSet)) continue
      for (const comment of post.comments?.items || []) {
        const haystack = stripHtml(comment.text || '').toLowerCase()
        if (!haystack.includes(term)) continue
        items.push({
          id: `sr-comment-${comment.id}`,
          content: {
            __typename: 'Comment',
            id: comment.id,
            text: comment.text,
            createdAt: comment.createdAt,
            creator: comment.creator,
            attachments: comment.attachments || [],
            post: {
              __typename: 'Post',
              ...presentPost(seed, post)
            }
          }
        })
      }
    }
  }

  return paginate(items, first, offset)
}

function postInGroups (post, groupIdSet) {
  return (post.groups || []).some(g => groupIdSet.has(String(g.id)))
}

function stripHtml (html = '') {
  return String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Keep people holding any of groupRoleIds (no filter when empty). */
function filterByGroupRoles (people, groupRoleIds) {
  if (!groupRoleIds?.length) return people
  const ids = new Set(groupRoleIds.map(String))
  return people.filter(person => (person.groupRoles?.items || []).some(role => ids.has(String(role.id))))
}

function membersForGroup (seed, group) {
  if (!group) return []
  const me = seed.peopleById[seed.ids.me]
  if (group.id === seed.groups.simple.id) {
    return [
      me,
      ...seed.people.filter(p => p.starterGroup)
    ]
  }
  if (group.id === seed.groups.staff.id) {
    return [
      me,
      ...seed.people.filter(p => p.staffGroup)
    ]
  }
  const namedMainMembers = seed.people.filter(p => !p.starterGroup && p.avatarUrl)
  if (group.id === seed.groups.spaces.chat.id) {
    return [me, ...namedMainMembers]
  }
  if (group.id === seed.groups.spaces.track.id) {
    return [me, ...namedMainMembers.slice(6, 16)]
  }
  if (group.id === seed.groups.spaces.funding.id) {
    const ids = new Set([
      sid('person', '002'),
      sid('person', '003'),
      sid('person', '005'),
      sid('person', '007'),
      sid('person', '010'),
      sid('person', '012'),
      sid('person', '016')
    ])
    return [me, ...seed.people.filter(p => ids.has(p.id))]
  }
  return [
    me,
    ...seed.people.filter(p => !p.starterGroup)
  ]
}

function findGroup (seed, { id, slug, groupId } = {}) {
  const key = slug || id || groupId
  if (!key) return seed.groups.main
  return seed.groups.all.find(g =>
    String(g.id) === String(key) || g.slug === key
  ) || null
}

function findPost (seed, id) {
  if (!id) return null
  return seed.posts.byId[id] || Object.values(seed.posts.byId).find(p => String(p.id) === String(id)) || null
}

function findPerson (seed, id) {
  if (!id) return seed.peopleById[seed.ids.me]
  return seed.peopleById[id] || seed.people.find(p => String(p.id) === String(id)) || null
}

function findThread (seed, id) {
  return seed.messageThreads.find(t => String(t.id) === String(id)) || null
}

function completePost (seed, variables) {
  const post = findPost(seed, variables.postId)
  if (!post) return null

  const completionResponse = variables.completionResponse
    ? JSON.parse(variables.completionResponse)
    : []
  const completedAt = new Date().toISOString()

  post.completedAt = completedAt
  post.completionResponse = completionResponse

  const action = (seed.track.actions || []).find(item => String(item.id) === String(post.id))
  if (action) {
    action.completedAt = completedAt
    action.completionResponse = completionResponse
  }

  return {
    id: post.id,
    completedAt,
    completionResponse
  }
}

function enrollInTrack (seed, variables) {
  if (String(variables.trackId) !== String(seed.track.id)) return null
  seed.track.isEnrolled = true
  return { id: seed.track.id, isEnrolled: true }
}

function leaveTrack (seed, variables) {
  if (String(variables.trackId) !== String(seed.track.id)) return null
  seed.track.isEnrolled = false
  return { id: seed.track.id, isEnrolled: false }
}

function paginate (items = [], first = 20, offset = 0) {
  const start = offset || 0
  const limit = first || 20
  const slice = items.slice(start, start + limit)
  return {
    items: slice,
    total: items.length,
    hasMore: start + slice.length < items.length
  }
}

function createPost (seed, input) {
  // The post editor sends the fields as variables; the board's quick-add sends them as `data`
  const variables = input.data || input
  const groupIds = variables.groupIds || []
  const group = seed.groups.all.find(g => groupIds.includes(g.id)) || seed.groups.main
  const post = {
    id: variables.localId || sid('post', String(Date.now())),
    title: variables.title,
    details: variables.details,
    type: variables.type || 'discussion',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    creator: seed.peopleById[seed.ids.me],
    groups: [{ id: group.id, name: group.name, slug: group.slug }],
    groupsTotal: 1,
    commentsTotal: 0,
    comments: { items: [], total: 0, hasMore: false },
    postReactions: [],
    localId: variables.localId,
    announcement: variables.announcement || false,
    isPublic: variables.isPublic || false
  }
  if (post.type === 'task') {
    const assignees = (variables.memberIds || []).map(id => findPerson(seed, id)).filter(Boolean).map(presentAssignee)
    post.members = { items: assignees, total: assignees.length, hasMore: false }
    post.endTime = variables.endTime ? new Date(variables.endTime).toISOString() : null
    post.fulfilledAt = null
    post.taskPlacements = []
  }
  seed.posts.byId[post.id] = post
  if (post.type === 'task') {
    // A new task goes to the bottom of the column asked for, or of the board's first column
    const statuses = taskStatusesFor(seed, group.id)
    const chosen = (variables.taskPlacements || []).find(p => String(p.groupId) === String(group.id))?.taskStatusId
    const status = statuses.find(s => String(s.id) === String(chosen || variables.taskStatusId)) || statuses[0]
    placeTask(seed, post, group.id, status)
    recordTaskEvent(seed, 'created', post, group.id)
  }
  if (group.id === seed.groups.main.id) {
    if (post.type === 'chat') (seed.posts.hubChat || (seed.posts.hubChat = [])).unshift(post)
    else seed.posts.mainStream.unshift(post)
  } else if (group.id === seed.groups.simple.id) {
    if (post.type === 'chat') seed.posts.simpleGroupChat.unshift(post)
    else (seed.posts.simpleGroupStream || (seed.posts.simpleGroupStream = [])).unshift(post)
  } else if (group.id === seed.groups.staff.id) {
    if (post.type === 'chat') seed.posts.staffGroupChat.unshift(post)
    else (seed.posts.staffGroupStream || (seed.posts.staffGroupStream = [])).unshift(post)
  } else if (group.id === seed.groups.spaces.chat.id) seed.posts.chatSpace.unshift(post)
  return presentPost(seed, post)
}

function updatePost (seed, variables) {
  const post = findPost(seed, variables.id || variables.postId)
  if (!post) return null
  Object.assign(post, variables.data || variables)
  post.updatedAt = new Date().toISOString()
  return presentPost(seed, post)
}

function deletePost (seed, variables) {
  const id = variables.id
  delete seed.posts.byId[id]
  const lists = [seed.posts.mainStream, seed.posts.hubChat, seed.posts.chatSpace, seed.posts.simpleGroupChat, seed.posts.simpleGroupStream, seed.posts.staffGroupChat, seed.posts.staffGroupStream, seed.posts.fundingSubmissions].filter(Boolean)
  for (const list of lists) {
    const idx = list.findIndex(p => String(p.id) === String(id))
    if (idx !== -1) list.splice(idx, 1)
  }
  return true
}

function createComment (seed, variables) {
  const post = findPost(seed, variables.postId)
  const comment = {
    id: sid('comment', String(Date.now())),
    text: variables.text,
    createdAt: new Date().toISOString(),
    creator: seed.peopleById[seed.ids.me],
    childComments: [],
    commentsTotal: 0
  }
  if (post) {
    if (!post.comments) post.comments = { items: [], total: 0, hasMore: false }
    post.comments.items.push(comment)
    post.comments.total += 1
    post.commentsTotal = post.comments.total
  }
  return comment
}

function updateComment (seed, variables) {
  return {
    id: variables.id,
    text: variables.data?.text || variables.text,
    createdAt: new Date().toISOString(),
    creator: seed.peopleById[seed.ids.me]
  }
}

function updateMe (seed, variables) {
  const { settings, ...changes } = variables.changes || variables
  Object.assign(seed.me, changes)
  // Merge rather than replace — changes.settings only holds the keys being changed
  if (settings) {
    seed.me.settings = { ...seed.me.settings, ...settings }
  }
  return presentMe(seed)
}

/**
 * Mirrors the backend updateGroupTheme mutation: validates with the shared
 * rules (throwing, which the transport turns into a GraphQL error), then
 * replaces settings.theme whole, or removes it when theme is null.
 *
 * The seed holds separate copies of each group (seed.groups.main, the entry in
 * seed.groups.all, and the group inside each of my memberships), so every
 * copy is updated for later reads to agree.
 */
function updateGroupTheme (seed, { groupId, theme }) {
  const group = findGroup(seed, { id: groupId })
  if (!groupId || !group) throw new Error('Group not found')

  const { theme: cleanTheme, errors } = validateGroupTheme(theme)
  if (errors.length > 0) throw new Error(`Invalid theme: ${errors.join('; ')}`)

  const copies = [
    ...seed.groups.all,
    seed.groups.main,
    seed.groups.simple,
    seed.groups.staff,
    ...Object.values(seed.groups.spaces || {}),
    ...(seed.me.memberships || []).map(membership => membership.group)
  ]
  new Set(copies).forEach(copy => {
    if (!copy || String(copy.id) !== String(group.id)) return
    const { theme: _previous, ...otherSettings } = copy.settings || {}
    copy.settings = cleanTheme ? { ...otherSettings, theme: cleanTheme } : otherSettings
  })

  return presentGroup(seed, group)
}

function createMessage (seed, variables) {
  const data = variables.data || variables
  const thread = findThread(seed, data.messageThreadId)
  const message = {
    id: sid('msg', String(Date.now())),
    text: data.text,
    createdAt: new Date().toISOString(),
    editedAt: null,
    creator: seed.peopleById[seed.ids.me]
  }
  if (thread) {
    thread.messages.items.push(message)
    thread.messages.total += 1
    thread.updatedAt = message.createdAt
  }
  return message
}

function findOrCreateThread (seed, variables) {
  const participantIds = variables.data?.participantIds || variables.participantIds || []
  const existing = seed.messageThreads.find(thread => {
    const ids = (thread.participants || []).map(p => p.id).sort()
    const wanted = [...participantIds, seed.ids.me].filter((v, i, a) => a.indexOf(v) === i).sort()
    return ids.join() === wanted.join()
  })
  if (existing) return existing
  const participants = [seed.peopleById[seed.ids.me], ...participantIds.map(id => seed.peopleById[id]).filter(Boolean)]
  const thread = {
    id: sid('thread', String(Date.now())),
    type: participants.length > 2 ? 'group' : 'direct',
    participants,
    participantsTotal: participants.length,
    unreadCount: 0,
    isMuted: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    messages: { items: [], total: 0, hasMore: false }
  }
  seed.messageThreads.unshift(thread)
  return thread
}

function markActivityRead (seed, variables) {
  const activityId = variables.id
  for (const notification of seed.notifications || []) {
    if (String(notification.activity.id) === String(activityId)) {
      notification.activity.unread = false
    }
  }
  seed.me.newNotificationCount = (seed.notifications || []).filter(n => n.activity.unread).length
  return { id: activityId }
}

function markAllActivitiesRead (seed) {
  for (const notification of seed.notifications || []) {
    notification.activity.unread = false
  }
  seed.me.newNotificationCount = 0
  return { success: true }
}

// Tasks. A task's place on a board lives on the post (`taskPlacements`, one per group the
// task is in); a board is read by collecting each column's tasks in position order.

function taskStatusesFor (seed, groupId) {
  if (!seed.taskStatuses) seed.taskStatuses = {}
  if (!seed.taskStatuses[groupId]) seed.taskStatuses[groupId] = buildDefaultTaskStatuses(groupId)
  return seed.taskStatuses[groupId]
}

/** The column with this id and the board it is on: { status, groupId, statuses }, or null. */
function findTaskStatus (seed, id) {
  for (const [groupId, statuses] of Object.entries(seed.taskStatuses || {})) {
    const status = statuses.find(s => String(s.id) === String(id))
    if (status) return { status, groupId, statuses }
  }
  return null
}

function findTask (seed, postId) {
  const post = findPost(seed, postId)
  if (!post || post.type !== 'task') throw new Error('Task not found')
  return post
}

function placementIn (post, groupId) {
  return (post.taskPlacements || []).find(p => String(p.groupId) === String(groupId)) || null
}

/** The tasks in a column, top first. */
function tasksInStatus (seed, groupId, statusId) {
  return Object.values(seed.posts.byId)
    .filter(post => post.type === 'task' && String(placementIn(post, groupId)?.taskStatusId) === String(statusId))
    .sort((a, b) => placementIn(a, groupId).position - placementIn(b, groupId).position)
}

/** Whether a post passes the due date filter (hasDueDate true: has one, false: has none), as on the server. */
function matchesDueDate (post, hasDueDate) {
  if (hasDueDate === true) return !!post.endTime
  if (hasDueDate === false) return !post.endTime
  return true
}

/** Whether a task's title, details or creator's name contain the board's search, as on the server. */
function matchesTaskSearch (post, search) {
  const term = (search || '').trim().toLowerCase()
  if (!term) return true
  return [post.title, post.details, post.creator?.name].some(text => (text || '').toLowerCase().includes(term))
}

function isAssignedTo (post, personId) {
  return (post.members?.items || []).some(person => String(person.id) === String(personId))
}

function presentAssignee (person) {
  return { id: person.id, name: person.name, avatarUrl: person.avatarUrl }
}

function presentTaskStatus (status) {
  return { id: status.id, name: status.name, category: status.category, order: status.order }
}

function presentBoardCard (post) {
  return {
    id: post.id,
    title: post.title,
    endTime: post.endTime || null,
    fulfilledAt: post.fulfilledAt || null,
    commentsTotal: post.commentsTotal || 0,
    creator: post.creator ? { id: post.creator.id } : null,
    members: post.members || { items: [], total: 0, hasMore: false }
  }
}

/** A task's status as the moveTask mutation returns it. */
function presentTaskState (post) {
  return {
    id: post.id,
    fulfilledAt: post.fulfilledAt || null,
    taskPlacements: post.taskPlacements || []
  }
}

/** A group's board columns; with `withTasks`, each column also carries its cards. */
function presentTaskBoard (seed, variables, { withTasks } = {}) {
  const group = findGroup(seed, variables)
  if (!group) return null
  const taskStatuses = taskStatusesFor(seed, group.id).map(status => {
    if (!withTasks) return presentTaskStatus(status)
    let tasks = tasksInStatus(seed, group.id, status.id).filter(post => matchesTaskSearch(post, variables.search) && matchesDueDate(post, variables.hasDueDate))
    if (variables.assigneeId) tasks = tasks.filter(post => isAssignedTo(post, variables.assigneeId))
    return {
      ...presentTaskStatus(status),
      tasksTotal: tasks.length,
      tasks: tasks.slice(0, variables.first || tasks.length).map(presentBoardCard)
    }
  })
  return { id: group.id, taskStatuses }
}

/** One column's next page of cards ("Load more"): `first` cards after the first `offset`. */
function presentTaskColumnPage (seed, variables) {
  const group = findGroup(seed, variables)
  if (!group) return null
  const status = taskStatusesFor(seed, group.id).find(s => String(s.id) === String(variables.taskStatusId))
  if (!status) return { id: group.id, taskStatus: null }
  let tasks = tasksInStatus(seed, group.id, status.id).filter(post => matchesTaskSearch(post, variables.search) && matchesDueDate(post, variables.hasDueDate))
  if (variables.assigneeId) tasks = tasks.filter(post => isAssignedTo(post, variables.assigneeId))
  const offset = variables.offset || 0
  return {
    id: group.id,
    taskStatus: {
      id: status.id,
      tasksTotal: tasks.length,
      tasks: tasks.slice(offset, offset + (variables.first || tasks.length)).map(presentBoardCard)
    }
  }
}

function presentTaskEvents (seed, variables) {
  const group = findGroup(seed, variables)
  if (!group) return null
  const since = Date.now() - (variables.sinceDaysAgo || 1) * 86400000
  const taskEvents = (seed.taskEvents || [])
    .filter(event => String(event.groupId) === String(group.id) && Date.parse(event.createdAt) >= since)
    .map(({ groupId, ...event }) => event)
  return { id: group.id, taskEvents }
}

function recordTaskEvent (seed, type, post, groupId, meta = {}) {
  if (!seed.taskEvents) seed.taskEvents = []
  const me = seed.peopleById[seed.ids.me]
  seed.taskEvents.push({
    id: sid('task-event', String(Date.now() * 1000 + seed.taskEvents.length)),
    groupId,
    type,
    createdAt: new Date().toISOString(),
    meta,
    actor: presentAssignee(me),
    post: { id: post.id, title: post.title }
  })
}

/** A task is done (fulfilledAt set) when the column it is in is a 'done' column. */
function setTaskDone (post, category) {
  if (category === 'done') {
    if (!post.fulfilledAt) post.fulfilledAt = new Date().toISOString()
  } else {
    post.fulfilledAt = null
  }
}

/**
 * Puts a task at `index` of a column (counted among the column's other tasks; no index
 * means the bottom) and renumbers the column so positions stay in order.
 */
function placeTask (seed, post, groupId, status, index) {
  const column = tasksInStatus(seed, groupId, status.id).filter(other => other !== post)
  const at = index == null ? column.length : Math.max(0, Math.min(index, column.length))
  let placement = placementIn(post, groupId)
  if (!placement) {
    placement = { id: sid('task-placement', String(Date.now() * 1000 + Object.keys(seed.posts.byId).length)), groupId }
    post.taskPlacements = [...(post.taskPlacements || []), placement]
  }
  placement.taskStatusId = status.id
  placement.statusName = status.name
  placement.statusCategory = status.category
  column.splice(at, 0, post)
  column.forEach((task, i) => { placementIn(task, groupId).position = i + 1 })
  setTaskDone(post, status.category)
}

function moveTask (seed, { postId, groupId, taskStatusId, index }) {
  const post = findTask(seed, postId)
  const status = taskStatusesFor(seed, groupId).find(s => String(s.id) === String(taskStatusId))
  if (!status) throw new Error('Column not found')
  const before = placementIn(post, groupId)
  const fromStatusId = before?.taskStatusId
  const wasDone = !!post.fulfilledAt
  placeTask(seed, post, groupId, status, index)
  post.updatedAt = new Date().toISOString()
  if (String(fromStatusId) !== String(status.id)) {
    const isDone = status.category === 'done'
    if (isDone && !wasDone) recordTaskEvent(seed, 'completed', post, groupId)
    else if (!isDone && wasDone) recordTaskEvent(seed, 'reopened', post, groupId)
    recordTaskEvent(seed, 'moved', post, groupId, { toStatusName: status.name, toCategory: status.category })
  }
  return presentTaskState(post)
}

/**
 * The post's fulfil switch on a task, as on the server: on each of its boards a completed task
 * goes to the top of the first done column, a reopened one to the bottom of the first column
 * that isn't done.
 */
function setTaskDoneOnBoards (seed, post, done) {
  if (!!post.fulfilledAt === done) return
  for (const placement of [...(post.taskPlacements || [])]) {
    const statuses = taskStatusesFor(seed, placement.groupId)
    const target = statuses.find(s => (s.category === 'done') === done)
    if (!target) continue
    placeTask(seed, post, placement.groupId, target, done ? 0 : null)
    recordTaskEvent(seed, done ? 'completed' : 'reopened', post, placement.groupId)
  }
  setTaskDone(post, done ? 'done' : 'todo')
  post.updatedAt = new Date().toISOString()
}

function assignTask (seed, { postId, userId }) {
  const post = findTask(seed, postId)
  const person = findPerson(seed, userId || seed.ids.me)
  if (!person) throw new Error('Person not found')
  if (!isAssignedTo(post, person.id)) {
    const items = [...(post.members?.items || []), presentAssignee(person)]
    post.members = { items, total: items.length, hasMore: false }
    for (const placement of post.taskPlacements || []) {
      recordTaskEvent(seed, 'assigned', post, placement.groupId, { userId: person.id, userName: person.name })
    }
  }
  return presentPost(seed, post)
}

function unassignTask (seed, { postId, userId }) {
  const post = findTask(seed, postId)
  const personId = userId || seed.ids.me
  if (isAssignedTo(post, personId)) {
    const items = post.members.items.filter(person => String(person.id) !== String(personId))
    post.members = { items, total: items.length, hasMore: false }
    for (const placement of post.taskPlacements || []) {
      recordTaskEvent(seed, 'unassigned', post, placement.groupId, { userId: personId })
    }
  }
  return presentPost(seed, post)
}

const TASK_CATEGORIES = ['todo', 'active', 'done']

function createTaskStatus (seed, { groupId, name, category }) {
  const group = findGroup(seed, { id: groupId })
  if (!groupId || !group) throw new Error('Group not found')
  if (category && !TASK_CATEGORIES.includes(category)) throw new Error('Not a valid column category')
  const statuses = taskStatusesFor(seed, group.id)
  const status = {
    id: sid('task-status', String(Date.now() * 1000 + statuses.length)),
    name: String(name || '').trim() || 'New column',
    category: category || 'active',
    order: statuses.length
  }
  statuses.push(status)
  return presentTaskStatus(status)
}

/** A board must keep at least one 'done' column, or nothing on it could be completed. */
function isOnlyDoneColumn (status, statuses) {
  return status.category === 'done' && statuses.filter(s => s.category === 'done').length === 1
}

function updateTaskStatus (seed, { id, name, category, order }) {
  const found = findTaskStatus(seed, id)
  if (!found) throw new Error('Column not found')
  const { status, groupId, statuses } = found
  if (name != null && String(name).trim()) status.name = String(name).trim()
  if (category != null && category !== status.category) {
    if (!TASK_CATEGORIES.includes(category)) throw new Error('Not a valid column category')
    if (isOnlyDoneColumn(status, statuses)) throw new Error('A board needs at least one done column')
    status.category = category
  }
  if (order != null) {
    const at = Math.max(0, Math.min(order, statuses.length - 1))
    statuses.splice(statuses.indexOf(status), 1)
    statuses.splice(at, 0, status)
    statuses.forEach((s, i) => { s.order = i })
  }
  // Tasks in the column carry its name and category
  for (const post of tasksInStatus(seed, groupId, status.id)) {
    const placement = placementIn(post, groupId)
    placement.statusName = status.name
    placement.statusCategory = status.category
    setTaskDone(post, status.category)
  }
  return presentTaskStatus(status)
}

/** Deletes a column; its tasks move to the bottom of the board's first remaining column. */
function deleteTaskStatus (seed, { id }) {
  const found = findTaskStatus(seed, id)
  if (!found) throw new Error('Column not found')
  const { status, groupId, statuses } = found
  if (statuses.length <= 1) throw new Error('A board needs at least one column')
  if (isOnlyDoneColumn(status, statuses)) throw new Error('A board needs at least one done column')
  const orphans = tasksInStatus(seed, groupId, status.id)
  statuses.splice(statuses.indexOf(status), 1)
  statuses.forEach((s, i) => { s.order = i })
  for (const post of orphans) placeTask(seed, post, groupId, statuses[0])
  return { success: true }
}
