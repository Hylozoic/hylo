import { toast } from 'sonner'
import { fetchTaskPlacements, moveTask } from 'store/actions/taskActions'

/**
 * The notice shown when a task is completed or reopened, with an Undo button.
 * One toast per task, so toggling the same task again replaces it.
 */
export function showTaskDoneToast ({ t, task, done, onUndo }) {
  const title = task?.title || ''
  const message = done
    ? t('Marked "{{title}}" as done', { title })
    : t('Marked "{{title}}" as not done', { title })
  toast(message, {
    id: `task-done-${task?.id}`,
    action: { label: t('Undo'), onClick: onUndo }
  })
}

/**
 * Undo for a change made outside the board (the post's complete switch or its status menu):
 * moves the task back to the columns it was in before, on every board this person can move it
 * on. Moving into a done column completes it again and out of one reopens it; a task going back
 * to a done column goes to its top, as completing does, and otherwise to the bottom.
 * Returns whether any board took the move back.
 */
export async function restoreTaskPlacements (dispatch, postId, placements) {
  let restored = false
  for (const placement of (placements || []).filter(p => p.taskStatusId)) {
    try {
      const result = await dispatch(moveTask({
        postId,
        groupId: placement.groupId,
        taskStatusId: placement.taskStatusId,
        index: placement.statusCategory === 'done' ? 0 : undefined
      }))
      if (!result?.error) restored = true
    } catch (e) {
      // A board this person can't move the task on keeps the column the server gave it
    }
  }
  dispatch(fetchTaskPlacements(postId))
  return restored
}
