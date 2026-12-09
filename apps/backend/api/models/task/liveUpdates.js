import { compact, uniq } from 'lodash'
import { groupRoom, pushToSockets } from '../../services/Websockets'

// Open Tasks boards update live: after a change to a board's tasks or columns, everyone in the
// group's socket room hears 'taskBoardUpdated' and an open board reloads. The message carries ids
// only; the board reloads through its normal, permission-checked query.

export const TASK_BOARD_UPDATED = 'taskBoardUpdated'

/**
 * Tells the rooms of these groups that their boards changed. A space's board is also announced
 * in its parent group's room: inside a space the web is in the parent group's room (the group in
 * the URL), as for new posts. Never throws: a failed push must not fail the change itself.
 * Returns what was pushed (in tests, pushToSockets resolves with { room, messageType, payload }).
 */
export async function pushTaskBoardUpdated ({ groupIds, postId, actorId }) {
  try {
    const ids = uniq(compact(groupIds).map(String))
    if (ids.length === 0) return []
    const groups = await bookshelf.knex('groups').whereIn('id', ids).select('id', 'parent_id', 'type')
    const pushes = []
    for (const group of groups) {
      const payload = {
        actorId: actorId ? String(actorId) : null,
        groupId: String(group.id),
        postId: postId ? String(postId) : null
      }
      pushes.push(pushToSockets(groupRoom(group.id), TASK_BOARD_UPDATED, payload))
      if (group.type === 'space' && group.parent_id) {
        pushes.push(pushToSockets(groupRoom(group.parent_id), TASK_BOARD_UPDATED, payload))
      }
    }
    return await Promise.all(pushes)
  } catch (e) {
    sails.log.error('pushTaskBoardUpdated failed', e)
    return []
  }
}

/** Announces a change to a task on every board it is on. */
export async function pushTaskUpdated (postId, actorId) {
  try {
    const rows = await bookshelf.knex('groups_posts').where('post_id', postId).select('group_id')
    return pushTaskBoardUpdated({ groupIds: rows.map(r => r.group_id), postId, actorId })
  } catch (e) {
    sails.log.error('pushTaskUpdated failed', e)
    return []
  }
}
