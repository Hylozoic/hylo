import { toast } from 'sonner'
import { undoTaskDone } from 'store/actions/taskActions'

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
 * The toast's Undo: the server reverses the change, putting the task back in the column and
 * place it had on every board it is on (including boards this person can't see). Says so when
 * it can't, because the task has changed since or it's too late. Returns whether it was undone.
 */
export async function undoTaskDoneChange ({ dispatch, t, postId }) {
  try {
    const result = await dispatch(undoTaskDone(postId))
    if (result?.error) throw new Error('undo failed')
    return true
  } catch (e) {
    toast.error(t('This change can no longer be undone'))
    return false
  }
}
