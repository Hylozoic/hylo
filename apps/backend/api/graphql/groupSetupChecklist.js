/* global bookshelf, GroupMembership, Responsibility */

// Progress on a new group's setup checklist: invite people, write a welcome post, add a
// first event. The web app shows it to the group's founder until someone else joins or posts.

// A system row, not somebody posting
const CHAT_ACTIVITY = 'chat_activity'
// A chat message isn't a welcome post, and an event has an item of its own
const NOT_A_WELCOME_POST = ['chat', CHAT_ACTIVITY, 'event']

/** Whether the query matches anything. Reads one row at most. */
async function exists (query) {
  return Boolean(await query.first(bookshelf.knex.raw('1 as found')))
}

function activePosts (groupId) {
  return bookshelf.knex('groups_posts')
    .join('posts', 'posts.id', 'groups_posts.post_id')
    .where({ 'groups_posts.group_id': groupId, 'posts.active': true })
}

/**
 * The checklist for a group's Administrators; null for everyone else and for spaces.
 * Each field is a function, so only the fields a client asks for are queried.
 */
export async function groupSetupChecklist (group, userId) {
  if (!userId || group.get('type') === 'space') return null
  if (!await GroupMembership.hasResponsibility(userId, group, Responsibility.constants.RESP_ADMINISTRATION)) return null

  const groupId = group.id
  // Groups made by old imports can have no creator. 0 is nobody's id
  const creatorId = group.get('created_by_id') || 0

  return {
    isCreator: String(creatorId) === String(userId),
    // Counts people who have left too: the card must not come back when they go
    hasOtherMembers: () => exists(
      bookshelf.knex('group_memberships').where('group_id', groupId).whereNot('user_id', creatorId)
    ),
    hasPostByOthers: () => exists(
      activePosts(groupId).whereNot('posts.user_id', creatorId).whereNot('posts.type', CHAT_ACTIVITY)
    ),
    hasCreatorPost: () => exists(
      activePosts(groupId).where('posts.user_id', creatorId).whereNotIn('posts.type', NOT_A_WELCOME_POST)
    ),
    hasEvent: () => exists(
      activePosts(groupId).where('posts.type', 'event')
    ),
    // Email invitations only. Every group is made with an invite link, so a link proves nothing;
    // sharing one is kept in the founder's membership settings (setupChecklistInvitedAt)
    hasInvitation: () => exists(
      bookshelf.knex('group_invites').where('group_id', groupId)
    )
  }
}
