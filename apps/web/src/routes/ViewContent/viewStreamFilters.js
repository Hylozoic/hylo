import { VIEW_MENTIONS } from 'store/constants'

/**
 * User stream type / "active only" settings are shared across views.
 * Collections and custom views must not inherit them — that leftover filter
 * hides curated posts and shows "Nothing here yet". Mentions must show every
 * mention, whatever filter was last used on another stream.
 */
export function shouldInheritUserStreamFilters ({ view, customViewId, streamViewConfig }) {
  if (view === 'all' || view === 'custom' || view === 'collection' || view === VIEW_MENTIONS) return false
  if (customViewId || streamViewConfig) return false
  return true
}

/** The dueDate values in the URL of a task view. Neither means both. */
export const DUE_DATE_FILTERS = ['with', 'without']

/**
 * The task-only filters of a view. A view that shows only tasks (the Tasks view as a board or a
 * list, or a stream limited to tasks) offers the due date filter, read from the URL's dueDate
 * ('with' or 'without'; both when absent), as hasDueDate for the server. In a space, whose posts
 * have no child groups or spaces to come from, it doesn't offer to show or hide their posts.
 */
export function taskViewFilters ({ view, postTypeFilter, postTypesAvailable, groupType, dueDate }) {
  const showsOnlyTasks = view === 'tasks' || postTypeFilter === 'task' ||
    (postTypesAvailable?.length === 1 && postTypesAvailable[0] === 'task')
  const dueDateFilter = showsOnlyTasks && DUE_DATE_FILTERS.includes(dueDate) ? dueDate : undefined
  return {
    showsOnlyTasks,
    dueDateFilter,
    hasDueDate: dueDateFilter === 'with' ? true : dueDateFilter === 'without' ? false : undefined,
    hideChildPostToggle: showsOnlyTasks && groupType === 'space'
  }
}
