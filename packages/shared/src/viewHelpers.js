/**
 * Shared GroupView helpers: post-type ↔ view-type maps, unread badges, pinning.
 * Chat-visible types match Search util type=chat / ChatRoom filter.
 */

export const CHAT_VISIBLE_POST_TYPES = [
  'chat',
  'discussion',
  'request',
  'offer',
  'project',
  'task',
  'proposal',
  'event',
  'live_room',
  'resource'
]

/** Typed common views that show an orange unread dot (not numbered). */
export const TYPED_BADGE_VIEW_TYPES = [
  'discussions',
  'events',
  'live-rooms',
  'projects',
  'tasks',
  'proposals',
  'resources',
  'requests-and-offers'
]

/** View types that can have pinned posts. */
export const PINNABLE_VIEW_TYPES = [
  'all',
  'discussions',
  'events',
  'live-rooms',
  'requests-and-offers',
  'resources',
  'proposals',
  'projects',
  'tasks',
  'chat',
  'custom',
  'collection'
]

/** Max pins stored on a single view. A fourth pin is rejected. */
export const MAX_PINNED_POSTS_PER_VIEW = 3

/** View types that never show unread badges. */
export const NO_BADGE_VIEW_TYPES = [
  'all',
  'custom',
  'collection',
  'space-collection',
  'welcome',
  'page',
  'map',
  'members',
  'link',
  'text',
  'space',
  'moderation',
  'track-actions',
  'funding-round-submissions',
  'group',
  'member'
]

/** Maps a post type to its typed GroupView type (offer+request share one view). */
export const POST_TYPE_TO_TYPED_VIEW = {
  discussion: 'discussions',
  event: 'events',
  // Hylo Pro: an audio or video room. A group that accepts every type still needs Pro to make one.
  live_room: 'live-rooms',
  offer: 'requests-and-offers',
  request: 'requests-and-offers',
  resource: 'resources',
  proposal: 'proposals',
  project: 'projects',
  task: 'tasks'
}

/** Alias used on web (same map as POST_TYPE_TO_TYPED_VIEW). */
export const POST_TYPE_TO_VIEW_TYPE = POST_TYPE_TO_TYPED_VIEW

/** Inverse: view type → post types counted for that badge. */
export const TYPED_VIEW_TO_POST_TYPES = Object.entries(POST_TYPE_TO_TYPED_VIEW).reduce((acc, [postType, viewType]) => {
  acc[viewType] = [...(acc[viewType] || []), postType]
  return acc
}, {})

/** Alias used on web (same map as TYPED_VIEW_TO_POST_TYPES). */
export const VIEW_TYPE_TO_POST_TYPES = TYPED_VIEW_TO_POST_TYPES

/**
 * Whether a post belongs in the chat timeline (live append + fetch filter).
 * Notices on (default): chat + discussion/request/offer/… (CHAT_VISIBLE_POST_TYPES).
 * Notices off: chat posts only.
 */
export function postAppearsInChat (postType, showPostNoticesInChat = true) {
  if (showPostNoticesInChat) return CHAT_VISIBLE_POST_TYPES.includes(postType)
  return postType === 'chat'
}

/**
 * Whether a new post should increment the chat view's unread badge.
 * Chat messages only — typed posts badge their own view, even when they also
 * appear as notices in the chat stream.
 */
export function postCountsTowardChatUnread (postType) {
  return postType === 'chat'
}

/** Post types to use when recounting chat unread for a group. */
export function chatRecountPostTypes () {
  return ['chat']
}

/**
 * Membership.newPostCount for a group/space menu row: unread chats plus 1 for
 * each other on-menu typed view that still has unread. Hidden views (order is
 * null) are omitted. ChatRoom still uses the chat view's own newPostCount.
 */
export function membershipBadgeCountFromViews (views) {
  const typed = new Set(TYPED_BADGE_VIEW_TYPES)
  let chatCount = 0
  let typedDots = 0
  for (const view of views || []) {
    if (view?.order === null) continue
    const count = view.newPostCount || view.new_post_count || 0
    if (view.type === 'chat') {
      chatCount += count
    } else if (typed.has(view.type) && count > 0) {
      typedDots += 1
    }
  }
  return chatCount + typedDots
}

/**
 * Post types that should be counted toward new_post_count for a view.
 * Returns null when the view never tracks unread (caller should set count to 0).
 */
export function recountPostTypesForView (viewType) {
  if (viewType === 'chat') return chatRecountPostTypes()
  if (TYPED_VIEW_TO_POST_TYPES[viewType]) return TYPED_VIEW_TO_POST_TYPES[viewType]
  return null
}
