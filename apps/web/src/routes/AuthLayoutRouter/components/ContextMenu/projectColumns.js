/** The columns a new project's board starts with. They can all be changed on the board later. */
export const DEFAULT_PROJECT_COLUMNS = [
  { key: 'todo', name: 'To do', category: 'todo' },
  { key: 'active', name: 'In progress', category: 'active' },
  { key: 'done', name: 'Complete', category: 'done' }
]

export const MAX_PROJECT_COLUMNS = 12

/** Translated starting columns, each with a stable key for the editor's rows. */
export function defaultProjectColumns (t) {
  return DEFAULT_PROJECT_COLUMNS.map(column => ({ ...column, name: t(column.name) }))
}

/** The columns to send when creating the space: named ones only, in order. */
export function projectColumnsForCreate (columns) {
  return columns
    .map(column => ({ name: column.name.trim(), category: column.category }))
    .filter(column => column.name)
}

/** True when the list can make a board: at least one named column that counts as done. */
export function projectColumnsValid (columns) {
  return projectColumnsForCreate(columns).some(column => column.category === 'done')
}

/**
 * A project space is a space whose home view is Tasks (Q-78): the backend takes the home
 * from the first view, so Tasks always goes first, even if the menu was reordered or Tasks removed.
 */
export function projectSpaceViewTypes (viewTypes) {
  return ['tasks', ...(viewTypes || []).filter(type => type !== 'tasks')]
}
