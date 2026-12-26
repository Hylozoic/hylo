import {
  ASSIGN_TASK,
  CONVERT_PROJECT_TO_SPACE,
  CREATE_TASK,
  CREATE_TASK_STATUS,
  DELETE_TASK_STATUS,
  FETCH_TASK_ASSIGN_CANDIDATES,
  FETCH_TASK_BOARD,
  FETCH_TASK_COLUMN_PAGE,
  FETCH_TASK_EVENTS,
  FETCH_TASK_PLACEMENTS,
  FETCH_TASK_STATUSES,
  JOIN_PROJECT,
  MOVE_TASK,
  UNASSIGN_TASK,
  UNDO_TASK_DONE,
  UPDATE_TASK_STATUS
} from 'store/constants'

const taskStatusFields = `
  id
  fulfilledAt
  taskPlacements {
    id
    groupId
    taskStatusId
    statusName
    statusCategory
    position
  }
`

/** Loads the columns of a group's (or space's) Tasks board. Resolves with them on `payload.data.group.taskStatuses`. */
export function fetchTaskStatuses (groupId) {
  return {
    type: FETCH_TASK_STATUSES,
    graphql: {
      query: `query FetchTaskStatuses ($id: ID) {
        group (id: $id) {
          id
          taskStatuses {
            id
            name
            category
            order
          }
        }
      }`,
      variables: { id: groupId }
    }
  }
}

/**
 * Loads the columns a group's (or space's) board already has, for the post editor's column choice.
 * A board nobody has used has none, and none are created. Resolves with them on `payload.data.group.taskStatuses`.
 */
export function fetchExistingTaskStatuses (groupId) {
  return {
    type: FETCH_TASK_STATUSES,
    graphql: {
      query: `query FetchExistingTaskStatuses ($id: ID) {
        group (id: $id) {
          id
          taskStatuses (existingOnly: true) {
            id
            name
            category
            order
          }
        }
      }`,
      variables: { id: groupId }
    }
  }
}

/** Loads a group's recent task activity for the daily summary card. Resolves with it on `payload.data.group.taskEvents`. */
export function fetchTaskEvents (groupId, sinceDaysAgo = 1) {
  return {
    type: FETCH_TASK_EVENTS,
    graphql: {
      query: `query FetchTaskEvents ($id: ID, $sinceDaysAgo: Int) {
        group (id: $id) {
          id
          taskEvents (sinceDaysAgo: $sinceDaysAgo) {
            id
            type
            createdAt
            meta
            actor {
              id
              name
              avatarUrl
            }
            post {
              id
              title
            }
          }
        }
      }`,
      variables: { id: groupId, sinceDaysAgo }
    }
  }
}

/**
 * Reloads a task's done state and where it sits on each board, after something other than a
 * move changed them (the post's fulfil switch).
 */
export function fetchTaskPlacements (postId) {
  return {
    type: FETCH_TASK_PLACEMENTS,
    graphql: {
      query: `query FetchTaskPlacements ($id: ID) {
        post (id: $id) {
          ${taskStatusFields}
        }
      }`,
      variables: { id: postId }
    },
    meta: {
      postId,
      extractModel: 'Post'
    }
  }
}

/** Moves a task to a column on one group's board. Omit index to put it at the bottom. */
export function moveTask ({ postId, groupId, taskStatusId, index }) {
  return {
    type: MOVE_TASK,
    graphql: {
      query: `mutation MoveTask ($postId: ID, $groupId: ID, $taskStatusId: ID, $index: Int) {
        moveTask (postId: $postId, groupId: $groupId, taskStatusId: $taskStatusId, index: $index) {
          ${taskStatusFields}
        }
      }`,
      variables: { postId, groupId, taskStatusId, index }
    },
    meta: {
      postId,
      extractModel: 'Post'
    }
  }
}

/**
 * Undoes the current user's latest completion or reopening of a task (the Undo on the toast that
 * announces it). The server puts the task back as it was before, on every board it is on, from
 * its own record of the change.
 */
export function undoTaskDone (postId) {
  return {
    type: UNDO_TASK_DONE,
    graphql: {
      query: `mutation UndoTaskDone ($postId: ID) {
        undoTaskDone (postId: $postId) {
          ${taskStatusFields}
        }
      }`,
      variables: { postId }
    },
    meta: {
      postId,
      extractModel: 'Post'
    }
  }
}

// Taking a task and stepping off it reuse the project member reducers, which add or
// remove the current user from the post's members straight away.

/** Puts the current user on a task ("I'll take this"). */
export function takeTask (postId) {
  return {
    type: JOIN_PROJECT,
    graphql: {
      query: `mutation AssignTask ($postId: ID) {
        assignTask (postId: $postId) {
          id
        }
      }`,
      variables: { postId }
    },
    meta: { id: postId }
  }
}

// The post's Assign picker: assigning or unassigning anyone returns the task's members,
// which replace the post's members in the store

const taskMemberFields = `
  id
  members {
    total
    hasMore
    items {
      id
      name
      avatarUrl
    }
  }
`

/** Puts someone on a task: yourself when userId is omitted. They must be in one of the task's groups. */
export function assignTask ({ postId, userId }) {
  return {
    type: ASSIGN_TASK,
    graphql: {
      query: `mutation AssignTaskTo ($postId: ID, $userId: ID) {
        assignTask (postId: $postId, userId: $userId) {
          ${taskMemberFields}
        }
      }`,
      variables: { postId, userId }
    },
    // Replace the post's members rather than add to them
    meta: { postId, extractModel: { modelName: 'Post', getRoot: data => data.assignTask, append: false } }
  }
}

/** Takes someone off a task: yourself when userId is omitted. */
export function unassignTask ({ postId, userId }) {
  return {
    type: UNASSIGN_TASK,
    graphql: {
      query: `mutation UnassignTaskFrom ($postId: ID, $userId: ID) {
        unassignTask (postId: $postId, userId: $userId) {
          ${taskMemberFields}
        }
      }`,
      variables: { postId, userId }
    },
    meta: { postId, extractModel: { modelName: 'Post', getRoot: data => data.unassignTask, append: false } }
  }
}

/** People who can be put on a task: members of its groups whose name starts with autocomplete. */
export function fetchTaskAssignCandidates ({ groupIds, autocomplete }) {
  return {
    type: FETCH_TASK_ASSIGN_CANDIDATES,
    graphql: {
      query: `query TaskAssignCandidates ($groupIds: [ID], $autocomplete: String) {
        people (groupIds: $groupIds, autocomplete: $autocomplete, first: 20) {
          items {
            id
            name
            avatarUrl
          }
        }
      }`,
      variables: { groupIds, autocomplete: autocomplete || undefined }
    }
  }
}

// The kanban board keeps its own copy of the columns and cards (see components/TaskBoard),
// so these actions return plain data on `payload.data` rather than writing to the ORM.

const boardCardFields = `
  id
  title
  endTime
  fulfilledAt
  commentsTotal
  creator {
    id
  }
  members {
    items {
      id
      name
      avatarUrl
    }
  }
`

/** How many cards a column loads at once. Longer columns show how many more there are. */
export const BOARD_COLUMN_PAGE_SIZE = 100

/**
 * Loads a group's board: its columns, each with its tasks in order. assigneeId limits it to one
 * person's tasks, hasDueDate to tasks with (true) or without (false) a due date, and search to
 * tasks whose title, details or creator's name contain it.
 */
export function fetchTaskBoard (groupId, { assigneeId, hasDueDate, search } = {}) {
  return {
    type: FETCH_TASK_BOARD,
    graphql: {
      query: `query FetchTaskBoard ($id: ID, $first: Int, $assigneeId: ID, $hasDueDate: Boolean, $search: String) {
        group (id: $id) {
          id
          taskStatuses {
            id
            name
            category
            order
            tasksTotal (assigneeId: $assigneeId, hasDueDate: $hasDueDate, search: $search)
            tasks (first: $first, assigneeId: $assigneeId, hasDueDate: $hasDueDate, search: $search) {
              ${boardCardFields}
            }
          }
        }
      }`,
      variables: { id: groupId, first: BOARD_COLUMN_PAGE_SIZE, assigneeId: assigneeId || null, hasDueDate: hasDueDate ?? null, search: search || null }
    }
  }
}

/**
 * Loads the next page of one column ("Load more"): `first` tasks after the first `offset`.
 * Resolves with the column on `payload.data.group.taskStatus`.
 */
export function fetchTaskColumnPage ({ groupId, taskStatusId, offset, assigneeId, hasDueDate, search }) {
  return {
    type: FETCH_TASK_COLUMN_PAGE,
    graphql: {
      query: `query FetchTaskColumnPage ($id: ID, $taskStatusId: ID, $first: Int, $offset: Int, $assigneeId: ID, $hasDueDate: Boolean, $search: String) {
        group (id: $id) {
          id
          taskStatus (id: $taskStatusId) {
            id
            tasksTotal (assigneeId: $assigneeId, hasDueDate: $hasDueDate, search: $search)
            tasks (first: $first, offset: $offset, assigneeId: $assigneeId, hasDueDate: $hasDueDate, search: $search) {
              ${boardCardFields}
            }
          }
        }
      }`,
      variables: { id: groupId, taskStatusId, first: BOARD_COLUMN_PAGE_SIZE, offset, assigneeId: assigneeId || null, hasDueDate: hasDueDate ?? null, search: search || null }
    }
  }
}

/** Adds a task with just a title to the bottom of a column. */
export function createTask ({ groupId, title, taskStatusId }) {
  return {
    type: CREATE_TASK,
    graphql: {
      query: `mutation CreateTask ($data: PostInput) {
        createPost (data: $data) {
          ${boardCardFields}
        }
      }`,
      variables: { data: { type: 'task', title, groupIds: [groupId], taskStatusId } }
    }
  }
}

const columnFields = `
  id
  name
  category
  order
`

export function createTaskStatus ({ groupId, name, category }) {
  return {
    type: CREATE_TASK_STATUS,
    graphql: {
      query: `mutation CreateTaskStatus ($groupId: ID, $name: String, $category: String) {
        createTaskStatus (groupId: $groupId, name: $name, category: $category) {
          ${columnFields}
        }
      }`,
      variables: { groupId, name, category }
    }
  }
}

export function updateTaskStatus ({ id, name, category, order }) {
  return {
    type: UPDATE_TASK_STATUS,
    graphql: {
      query: `mutation UpdateTaskStatus ($id: ID, $name: String, $category: String, $order: Int) {
        updateTaskStatus (id: $id, name: $name, category: $category, order: $order) {
          ${columnFields}
        }
      }`,
      variables: { id, name, category, order }
    }
  }
}

export function deleteTaskStatus (id) {
  return {
    type: DELETE_TASK_STATUS,
    graphql: {
      query: `mutation DeleteTaskStatus ($id: ID) {
        deleteTaskStatus (id: $id) {
          success
        }
      }`,
      variables: { id }
    }
  }
}

/**
 * Turns a legacy project post into a project space under `groupId`. Only the post's creator
 * can do this, and only where they may create spaces. Resolves with the new space on
 * `payload.data.convertProjectToSpace`.
 */
export function convertProjectToSpace ({ postId, groupId }) {
  return {
    type: CONVERT_PROJECT_TO_SPACE,
    graphql: {
      query: `mutation ConvertProjectToSpace ($postId: ID!, $groupId: ID) {
        convertProjectToSpace (postId: $postId, groupId: $groupId) {
          id
          name
          slug
          homeRoute
          menuViewCount
        }
      }`,
      variables: { postId, groupId }
    },
    meta: {
      postId,
      groupId,
      extractModel: [
        { getRoot: data => data?.convertProjectToSpace, modelName: 'Group' }
      ]
    }
  }
}
