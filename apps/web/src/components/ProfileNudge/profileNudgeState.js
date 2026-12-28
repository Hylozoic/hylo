import { createSelector as ormCreateSelector } from 'redux-orm'
import orm from 'store/models'

// The user setting profileNudge: someone who skipped the photo and location steps because
// they signed up with an invitation is asked for them once, after their first post.
export const PROFILE_NUDGE_PENDING = 'pending'
export const PROFILE_NUDGE_DISMISSED = 'dismissed'
export const PROFILE_NUDGE_DONE = 'done'

// Every new account gets a generated placeholder from here
const PLACEHOLDER_AVATAR_PREFIX = 'https://www.gravatar.com/avatar/'

/** Whether this avatar is missing or only the placeholder every new account gets. */
export function isPlaceholderAvatar (avatarUrl) {
  return !avatarUrl || avatarUrl.startsWith(PLACEHOLDER_AVATAR_PREFIX)
}

/**
 * Whether the server has saved a post or chat message by this person. One still being
 * sent has a local id, and Hylo writes the chat activity notices itself.
 */
export const getHasOwnPost = ormCreateSelector(
  orm,
  (state, userId) => userId,
  (session, userId) => !!userId && session.Post.all().toRefArray().some(post =>
    String(post.creator) === String(userId) &&
    post.type !== 'chat_activity' &&
    !String(post.id).startsWith('post_'))
)
