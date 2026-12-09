import { GraphQLError } from 'graphql'
import { STATUS_CHANGE_COLLAPSE_MINUTES, notifyTaskStatusChanged } from './notifications'

// Where a task sits on each group's board lives on groups_posts (task_status_id, task_position).
// The only state shared by all of a task's boards is whether it is done, which is the post's
// fulfilled_at: completing a task on one board completes it on all of them. To do vs in progress
// is just where the task sits on each board.

/** Gap left between neighbouring cards so a drop usually updates a single row. */
export const POSITION_GAP = 1024

/** Below this distance two neighbours are too close to fit a card between; the column is renumbered. */
const MIN_GAP = 0.001

const knexFor = (table, transacting) => {
  const q = bookshelf.knex(table)
  return transacting ? q.transacting(transacting) : q
}

/** The positions of the other tasks in a column, top to bottom. */
async function columnRows (statusId, excludePostId, transacting) {
  return knexFor('groups_posts', transacting)
    .join('posts', 'posts.id', 'groups_posts.post_id')
    .where({ 'groups_posts.task_status_id': statusId, 'posts.active': true })
    .whereNot('groups_posts.post_id', excludePostId)
    .orderBy('groups_posts.task_position', 'asc')
    .orderBy('groups_posts.id', 'asc')
    .select('groups_posts.id', 'groups_posts.post_id', 'groups_posts.task_position')
}

/** Re-spaces a column's cards evenly, keeping their order. */
async function renumberColumn (statusId, excludePostId, transacting) {
  const rows = await columnRows(statusId, excludePostId, transacting)
  for (let i = 0; i < rows.length; i++) {
    await knexFor('groups_posts', transacting).where({ id: rows[i].id }).update({ task_position: (i + 1) * POSITION_GAP })
  }
}

/**
 * The position that puts a task at `index` among the other tasks of a column.
 * index null/undefined (or past the end) means the bottom; 0 means the top.
 */
export async function positionForIndex (statusId, postId, index, transacting) {
  let rows = await columnRows(statusId, postId, transacting)
  const at = index == null || index > rows.length ? rows.length : Math.max(0, index)
  const pos = row => Number(row.task_position) || 0

  if (rows.length === 0) return POSITION_GAP
  if (at === 0) return pos(rows[0]) - POSITION_GAP
  if (at === rows.length) return pos(rows[rows.length - 1]) + POSITION_GAP

  if (pos(rows[at]) - pos(rows[at - 1]) < MIN_GAP) {
    await renumberColumn(statusId, postId, transacting)
    rows = await columnRows(statusId, postId, transacting)
  }
  return (pos(rows[at - 1]) + pos(rows[at])) / 2
}

/**
 * The position that puts a task back where it was in a column: the position it had, unless
 * another card has taken it since, then just above that card.
 */
async function positionForRestore (statusId, postId, position, transacting) {
  if (position == null) return positionForIndex(statusId, postId, null, transacting)
  const rows = await columnRows(statusId, postId, transacting)
  if (!rows.some(row => Number(row.task_position) === position)) return position
  return positionForIndex(statusId, postId, rows.filter(row => Number(row.task_position) < position).length, transacting)
}

/** The post's board placements: one per group it is posted to. */
export async function placementsForPost (postId, { transacting } = {}) {
  const rows = await knexFor('groups_posts', transacting)
    .leftJoin('task_statuses', 'task_statuses.id', 'groups_posts.task_status_id')
    .where({ 'groups_posts.post_id': postId })
    .orderBy('groups_posts.id', 'asc')
    .select(
      'groups_posts.id',
      'groups_posts.group_id',
      'groups_posts.task_status_id',
      'groups_posts.task_position',
      'task_statuses.name as status_name',
      'task_statuses.category as status_category'
    )
  return rows.map(row => ({
    id: String(row.id),
    groupId: String(row.group_id),
    taskStatusId: row.task_status_id ? String(row.task_status_id) : null,
    statusName: row.status_name || null,
    statusCategory: row.status_category || null,
    position: row.task_position == null ? null : Number(row.task_position)
  }))
}

/**
 * Of these board group ids, the ones the person is an active member of (as strings). Only
 * they see a task's column on those boards and move it there.
 */
export async function boardGroupIdsForMember (userId, groupIds, { transacting } = {}) {
  if (!userId || groupIds.length === 0) return new Set()
  const rows = await knexFor('group_memberships', transacting)
    .where({ user_id: userId, active: true })
    .whereIn('group_id', groupIds)
    .select('group_id')
  return new Set(rows.map(r => String(r.group_id)))
}

const isDone = status => !!status && status.get('category') === TaskStatus.Category.DONE

/** The column a task lands in on a board it's new to: the first done column if it's done, otherwise the first column that isn't. */
const landingColumn = (statuses, done) =>
  (done ? TaskStatus.firstOfCategory(statuses, TaskStatus.Category.DONE) : statuses.find(s => !isDone(s))) || statuses[0]

/**
 * Checks the columns a new task was asked to start in (`taskPlacements` on createPost): at most
 * one per board, each on a board of one of the task's groups that the person is an active member
 * of, and each a column of that board. Throws when one isn't.
 */
export async function assertTaskPlacements (userId, { groupIds = [], placements = [], type } = {}) {
  if (!placements || placements.length === 0) return
  if (type !== Post.Type.TASK) throw new GraphQLError('Only tasks can be placed on a board')
  const taskGroupIds = groupIds.map(String)
  const seen = new Set()
  for (const placement of placements) {
    const groupId = placement?.groupId ? String(placement.groupId) : null
    if (!groupId || !placement.taskStatusId || seen.has(groupId) || !taskGroupIds.includes(groupId)) {
      throw new GraphQLError('A task can only start in one column on each of its own boards')
    }
    seen.add(groupId)
  }
  const memberOf = await boardGroupIdsForMember(userId, [...seen])
  for (const placement of placements) {
    if (!memberOf.has(String(placement.groupId))) throw new GraphQLError('You can only choose columns on boards of groups you are a member of')
    const status = await TaskStatus.find(placement.taskStatusId)
    if (!status || String(status.get('group_id')) !== String(placement.groupId)) {
      throw new GraphQLError('That column is not on this board')
    }
  }
}

/**
 * Gives a task a column on every board it doesn't have one on yet (after create, or when
 * its groups change). It goes to the bottom of the board's first done column if the task is
 * done, otherwise of its first column that isn't done.
 * On create, `choices` ([{ groupId, taskStatusId }], checked by assertTaskPlacements) and
 * `statusId` pick the starting column on a board instead. A brand new task started in a done
 * column is done, and its other boards then use their own choice only if it is a done column too.
 */
export async function placeTaskOnBoards (post, { choices = [], statusId, transacting } = {}) {
  const placements = await placementsForPost(post.id, { transacting })
  const requested = []
  for (const { groupId, taskStatusId } of [...(choices || []), ...(statusId ? [{ taskStatusId: statusId }] : [])]) {
    const status = await TaskStatus.find(taskStatusId, { transacting })
    if (!status || (groupId && String(status.get('group_id')) !== String(groupId))) continue
    // Only a column on one of the task's boards, and the first choice for each board
    const boardId = String(status.get('group_id'))
    if (!placements.some(p => p.groupId === boardId) || requested.some(s => String(s.get('group_id')) === boardId)) continue
    requested.push(status)
  }
  const unplaced = placements.filter(p => !p.taskStatusId)

  // A brand new task (no column anywhere yet) started in a done column is done
  if (requested.some(isDone) && unplaced.length === placements.length && !post.get('fulfilled_at')) {
    await post.save({ fulfilled_at: new Date() }, { patch: true, transacting })
  }
  const done = !!post.get('fulfilled_at')

  for (const placement of unplaced) {
    const statuses = await TaskStatus.ensureForGroup(placement.groupId, { transacting })
    const choice = requested.find(s => String(s.get('group_id')) === placement.groupId)
    const column = (choice && isDone(choice) === done && choice) || landingColumn(statuses, done)
    const position = await positionForIndex(column.id, post.id, null, transacting)
    await knexFor('groups_posts', transacting).where({ id: placement.id }).update({
      task_status_id: column.id,
      task_position: position
    })
  }
}

/**
 * Moves a task to the column a board gives tasks that are (not) done, if its column there
 * disagrees: the top of the first done column, or the bottom of the first column that isn't done.
 */
async function alignPlacementWithDone (post, placement, done, transacting) {
  const statuses = await TaskStatus.ensureForGroup(placement.groupId, { transacting })
  const current = statuses.find(s => String(s.id) === placement.taskStatusId)
  if (current && isDone(current) === done) return
  const target = landingColumn(statuses, done)
  if (!target || isDone(target) !== done) return
  const position = await positionForIndex(target.id, post.id, done ? 0 : null, transacting)
  await knexFor('groups_posts', transacting).where({ id: placement.id }).update({
    task_status_id: target.id,
    task_position: position
  })
}

/**
 * Marks a task done (fulfilled_at set) or not done (cleared), and brings its other boards in
 * line: a board whose column disagrees moves the task to the top of its first done column, or
 * the bottom of its first column that isn't done. Returns whether the task's done state changed.
 */
export async function syncTaskDone (post, done, { exceptGroupId, transacting } = {}) {
  const wasDone = !!post.get('fulfilled_at')
  if (wasDone === done) return false

  await post.save({ fulfilled_at: done ? new Date() : null }, { patch: true, transacting })

  const placements = await placementsForPost(post.id, { transacting })
  for (const placement of placements) {
    if (exceptGroupId && placement.groupId === String(exceptGroupId)) continue
    await alignPlacementWithDone(post, placement, done, transacting)
  }
  return true
}

const boardSnapshot = placements => placements
  .filter(p => p.taskStatusId)
  .map(p => ({ groupId: p.groupId, statusId: p.taskStatusId, position: p.position }))

/**
 * What a COMPLETED or REOPENED event keeps so it can be undone: when the task was completed
 * before, and its column and position on every board before and after the change.
 */
const undoMeta = ({ fulfilledAt, before, after }) => ({
  undo: {
    fulfilledAt: fulfilledAt ? new Date(fulfilledAt).toISOString() : null,
    before: boardSnapshot(before),
    after: boardSnapshot(after)
  }
})

/**
 * One status-change notification per person: with the column the task is now in on the first
 * of its boards whose group the person belongs to.
 */
async function notifyOnBoards ({ post, placements, actorId, transacting, skipReaderIds = [] }) {
  let told = skipReaderIds
  for (const placement of placements.filter(p => p.taskStatusId)) {
    const status = await TaskStatus.find(placement.taskStatusId, { transacting })
    if (!status) continue
    told = told.concat(await notifyTaskStatusChanged({ post, status, actorId, groupId: placement.groupId, transacting, skipReaderIds: told }))
  }
}

/**
 * Moves a task to a column (and a place within it) on one group's board. Moving into or out
 * of a done column completes or reopens the task, which also moves it on its other boards.
 */
export async function moveTask ({ post, groupId, statusId, index, actorId }) {
  if (post.get('type') !== Post.Type.TASK) throw new GraphQLError('This post is not a task')

  return bookshelf.knex.transaction(async transacting => {
    const status = await TaskStatus.find(statusId, { transacting })
    if (!status || String(status.get('group_id')) !== String(groupId)) {
      throw new GraphQLError('That column is not on this board')
    }
    const placement = await knexFor('groups_posts', transacting).where({ post_id: post.id, group_id: groupId }).first()
    if (!placement) throw new GraphQLError('This task is not posted to that group')
    const fulfilledAt = post.get('fulfilled_at')
    const before = await placementsForPost(post.id, { transacting })

    const fromStatus = placement.task_status_id ? await TaskStatus.find(placement.task_status_id, { transacting }) : null
    const position = await positionForIndex(status.id, post.id, index, transacting)
    await knexFor('groups_posts', transacting).where({ id: placement.id }).update({
      task_status_id: status.id,
      task_position: position
    })

    const changedColumn = !fromStatus || String(fromStatus.id) !== String(status.id)
    const nowDone = isDone(status)
    const changedDone = await syncTaskDone(post, nowDone, { exceptGroupId: groupId, transacting })

    if (changedColumn) {
      await TaskEvent.log({
        postId: post.id,
        groupIds: [groupId],
        actorId,
        type: TaskEvent.Type.MOVED,
        meta: {
          fromStatusId: fromStatus ? String(fromStatus.id) : null,
          fromStatusName: fromStatus ? fromStatus.get('name') : null,
          toStatusId: String(status.id),
          toStatusName: status.get('name'),
          toCategory: status.get('category')
        }
      }, { transacting })
    }
    const told = changedColumn ? await notifyTaskStatusChanged({ post, status, actorId, groupId, transacting }) : []

    if (changedDone) {
      const type = nowDone ? TaskEvent.Type.COMPLETED : TaskEvent.Type.REOPENED
      const placements = await placementsForPost(post.id, { transacting })
      await TaskEvent.log({
        postId: post.id,
        groupIds: placements.map(p => p.groupId),
        actorId,
        type,
        meta: undoMeta({ fulfilledAt, before, after: placements })
      }, { transacting })
      // It moved on its other boards too: tell the people who only see those
      await notifyOnBoards({ post, placements, actorId, transacting, skipReaderIds: told })
    }

    return post
  })
}

/**
 * Completes or reopens a task from outside the board (the post's own fulfil switch), moving it
 * on every board the way the board's done toggle does: to the top of the first done column,
 * or the bottom of the first column that isn't done. Returns whether the done state changed.
 */
export async function setTaskDone ({ post, done, actorId }) {
  if (post.get('type') !== Post.Type.TASK) throw new GraphQLError('This post is not a task')

  return bookshelf.knex.transaction(async transacting => {
    const fulfilledAt = post.get('fulfilled_at')
    const before = await placementsForPost(post.id, { transacting })
    const changed = await syncTaskDone(post, done, { transacting })
    if (!changed) return false

    const placements = await placementsForPost(post.id, { transacting })
    await TaskEvent.log({
      postId: post.id,
      groupIds: placements.map(p => p.groupId),
      actorId,
      type: done ? TaskEvent.Type.COMPLETED : TaskEvent.Type.REOPENED,
      meta: undoMeta({ fulfilledAt, before, after: placements })
    }, { transacting })
    await notifyOnBoards({ post, placements, actorId, transacting })
    return true
  })
}

/**
 * Undoes the person's own latest completion or reopening of a task (the Undo on the toast that
 * announces it), within the window in which status notifications collapse into one. The task
 * goes back to being (not) done, with the completion time it had, and on every board back to
 * the column and position it had, as recorded in the event. A board where the task has been
 * moved since keeps the move, as do boards added since; those, and a board whose old column was
 * deleted or changed kind, are only brought in line with the done state, as completing or
 * reopening does.
 * Only the latest completion or reopening can be undone, and an undo can't itself be undone.
 */
export async function undoTaskDone ({ post: task, actorId }) {
  if (task.get('type') !== Post.Type.TASK) throw new GraphQLError('This post is not a task')

  return bookshelf.knex.transaction(async transacting => {
    // One change to the task's done state at a time
    await knexFor('posts', transacting).where({ id: task.id }).forUpdate().first('id')
    const post = await Post.find(task.id, { transacting })

    const event = await knexFor('task_events', transacting)
      .where({ post_id: post.id })
      .whereIn('type', [TaskEvent.Type.COMPLETED, TaskEvent.Type.REOPENED])
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .first()
    const undo = event?.meta?.undo
    const completed = event?.type === TaskEvent.Type.COMPLETED
    const since = Date.now() - STATUS_CHANGE_COLLAPSE_MINUTES * 60 * 1000
    if (!undo || String(event.actor_id) !== String(actorId) || new Date(event.created_at).getTime() < since ||
      completed !== !!post.get('fulfilled_at')) {
      throw new GraphQLError('This change can no longer be undone')
    }

    const done = !completed
    await post.save({ fulfilled_at: done ? new Date(undo.fulfilledAt || Date.now()) : null }, { patch: true, transacting })

    const placements = await placementsForPost(post.id, { transacting })
    for (const placement of placements) {
      const before = undo.before.find(p => p.groupId === placement.groupId)
      const after = undo.after.find(p => p.groupId === placement.groupId)
      // Still where the change put it (a move since, even within the column, keeps the move)
      const untouched = before && after && placement.taskStatusId === after.statusId && placement.position === after.position
      const column = untouched && await TaskStatus.find(before.statusId, { transacting })
      if (column && String(column.get('group_id')) === placement.groupId && isDone(column) === done) {
        if (placement.taskStatusId === before.statusId && placement.position === before.position) continue
        const position = await positionForRestore(column.id, post.id, before.position, transacting)
        await knexFor('groups_posts', transacting).where({ id: placement.id }).update({
          task_status_id: column.id,
          task_position: position
        })
      } else {
        await alignPlacementWithDone(post, placement, done, transacting)
      }
    }

    const restored = await placementsForPost(post.id, { transacting })
    await TaskEvent.log({
      postId: post.id,
      groupIds: restored.map(p => p.groupId),
      actorId,
      type: done ? TaskEvent.Type.COMPLETED : TaskEvent.Type.REOPENED,
      meta: { undoneEventId: String(event.id) }
    }, { transacting })
    // As completing or reopening does; within the undo window this updates the notification the
    // change sent rather than adding another
    await notifyOnBoards({ post, placements: restored, actorId, transacting })
    return done
  })
}
