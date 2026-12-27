import { GraphQLError } from 'graphql'
import { canEditPost, canManageContentInGroup } from '../../models/post/postEditPermissions'
import { assignTask as assign, isInTaskGroup, unassignTask as unassign } from '../../models/task/assignees'
import { pushTaskBoardUpdated, pushTaskUpdated } from '../../models/task/liveUpdates'
import { joinSpace } from './spaces'
import { moveTask as move, setTaskDone as markDone, undoTaskDone as undoDone } from '../../models/task/placement'
import {
  createTaskStatus as createStatus,
  deleteTaskStatus as deleteStatus,
  updateTaskStatus as updateStatus
} from '../../models/task/statuses'

// Task mutations: working on tasks (assign, complete) is open to anyone in the task's groups;
// moving a card on a board needs membership of that board's group; changing a board's columns
// needs Manage Content or Administration in the group.

async function findTask (userId, postId) {
  const post = postId && await Post.find(postId)
  if (!post || !post.get('active')) throw new GraphQLError('Task not found')
  if (post.get('type') !== Post.Type.TASK) throw new GraphQLError('This post is not a task')
  if (!(await canEditPost(userId, post))) {
    throw new GraphQLError("You don't have permission to modify this task")
  }
  return post
}

/** Columns are managed with the roles of the group itself; a space uses its parent group's roles. */
const tasksInColumn = async statusId =>
  (await bookshelf.knex('groups_posts').where('task_status_id', statusId).select('post_id')).map(r => r.post_id)

const groupsOfTasks = async postIds => postIds.length === 0
  ? []
  : (await bookshelf.knex('groups_posts').whereIn('post_id', postIds).distinct('group_id')).map(r => r.group_id)

async function assertCanManageBoard (userId, groupId) {
  const group = groupId && await Group.find(groupId)
  if (!group) throw new GraphQLError('Group not found')
  const roleScopeId = await Group.roleScopeId(group)
  if (!(await canManageContentInGroup(userId, roleScopeId))) {
    throw new GraphQLError("You don't have permission to change this board's columns")
  }
  return group
}

export async function createTaskStatus (userId, { groupId, name, category }) {
  const group = await assertCanManageBoard(userId, groupId)
  const status = await createStatus({ groupId: group.id, name, category: category || undefined })
  await pushTaskBoardUpdated({ groupIds: [group.id], actorId: userId })
  return status
}

export async function updateTaskStatus (userId, { id, name, category, order }) {
  const status = await TaskStatus.find(id)
  if (!status) throw new GraphQLError('Column not found')
  await assertCanManageBoard(userId, status.get('group_id'))
  const updated = await updateStatus({ id, name, category, order })
  // Re-categorising a column completes or reopens its tasks, which shows on their other boards too
  const postIds = category ? await tasksInColumn(id) : []
  await pushTaskBoardUpdated({ groupIds: [status.get('group_id'), ...await groupsOfTasks(postIds)], actorId: userId })
  return updated
}

export async function deleteTaskStatus (userId, { id }) {
  const status = await TaskStatus.find(id)
  if (!status) throw new GraphQLError('Column not found')
  await assertCanManageBoard(userId, status.get('group_id'))
  // Its tasks move to the first column, which can complete or reopen them on their other boards
  const postIds = await tasksInColumn(id)
  const result = await deleteStatus({ id })
  await pushTaskBoardUpdated({ groupIds: [status.get('group_id'), ...await groupsOfTasks(postIds)], actorId: userId })
  return result
}

/**
 * The post's fulfil / unfulfil switch on a task. Anyone who can work on the task can use it,
 * as on the board, and it moves the task to a matching column on each of its boards.
 */
export async function setTaskDone (userId, { postId, done }) {
  const post = await findTask(userId, postId)
  await markDone({ post, done, actorId: userId })
  Post.afterRelatedMutation(post.id, { changeContext: 'completion' })
  await pushTaskUpdated(post.id, userId)
  return { success: true }
}

/**
 * The Undo on the toast shown after completing or reopening a task: reverses the person's own
 * latest completion or reopening, putting the task back where it was on every board. The board
 * placements come from the server's record of the change, never from the client. Anyone who can
 * complete or reopen the task can undo their own change.
 */
export async function undoTaskDone (userId, { postId }) {
  const post = await findTask(userId, postId)
  await undoDone({ post, actorId: userId })
  Post.afterRelatedMutation(post.id, { changeContext: 'completion' })
  await pushTaskUpdated(post.id, userId)
  return Post.find(post.id)
}

/**
 * Moving a card on a board needs membership of that board's group: a task's column is per
 * board, and each group's members see and arrange only their own board. Whether the task is
 * done is shared, so completing it still moves it on every board.
 */
export async function moveTask (userId, { postId, groupId, taskStatusId, index }) {
  const post = await findTask(userId, postId)
  if (!groupId || !(await GroupMembership.hasActiveMembership(userId, groupId))) {
    throw new GraphQLError('Only members of this group can move tasks on its board')
  }
  await move({ post, groupId, statusId: taskStatusId, index, actorId: userId })
  Post.afterRelatedMutation(post.id, { changeContext: 'completion' })
  // Every board the task is on: moving into or out of done completes or reopens it on all of them
  await pushTaskUpdated(post.id, userId)
  return Post.find(post.id)
}

/**
 * Someone taking a task in a project space they have not joined yet joins the space as part
 * of taking it. Only spaces they could join on their own (joinSpace applies the space's
 * access rules); anything else is left to the permission check that follows.
 */
async function joinTaskSpaces (userId, postId) {
  const post = postId && await Post.find(postId)
  if (!post || post.get('type') !== Post.Type.TASK || await isInTaskGroup(userId, post)) return
  await post.load('groups')
  for (const group of post.relations.groups.models) {
    if (group.get('type') !== 'space' || !group.get('active')) continue
    try {
      await joinSpace(userId, group.id)
    } catch (e) {
      // Not a space this person can join by themselves
    }
  }
}

export async function assignTask (userId, { postId, userId: assigneeId }) {
  if (userId && (!assigneeId || String(assigneeId) === String(userId))) await joinTaskSpaces(userId, postId)
  const post = await findTask(userId, postId)
  await bookshelf.knex.transaction(transacting =>
    assign({ post, userIds: [assigneeId || userId], actorId: userId, transacting }))
  await pushTaskUpdated(post.id, userId)
  return Post.find(post.id)
}

export async function unassignTask (userId, { postId, userId: assigneeId }) {
  const post = await findTask(userId, postId)
  await bookshelf.knex.transaction(transacting =>
    unassign({ post, userIds: [assigneeId || userId], actorId: userId, transacting }))
  await pushTaskUpdated(post.id, userId)
  return Post.find(post.id)
}
