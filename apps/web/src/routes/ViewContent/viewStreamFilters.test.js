import { shouldInheritUserStreamFilters, taskViewFilters } from './viewStreamFilters'

describe('shouldInheritUserStreamFilters', () => {
  it('does not inherit leftover filters on All Activity', () => {
    expect(shouldInheritUserStreamFilters({ view: 'all' })).toBe(false)
  })

  it('does not inherit leftover filters on collection or custom views', () => {
    expect(shouldInheritUserStreamFilters({ view: 'collection' })).toBe(false)
    expect(shouldInheritUserStreamFilters({ view: 'custom' })).toBe(false)
    expect(shouldInheritUserStreamFilters({ view: 'discussions', customViewId: '12' })).toBe(false)
    expect(shouldInheritUserStreamFilters({ view: 'discussions', streamViewConfig: { type: 'collection' } })).toBe(false)
  })

  it('does not inherit leftover filters on Mentions', () => {
    expect(shouldInheritUserStreamFilters({ view: 'mentions' })).toBe(false)
  })

  it('inherits user stream filters on typed system views', () => {
    expect(shouldInheritUserStreamFilters({ view: 'discussions' })).toBe(true)
    expect(shouldInheritUserStreamFilters({ view: 'events' })).toBe(true)
    expect(shouldInheritUserStreamFilters({ view: 'projects' })).toBe(true)
  })
})

describe('taskViewFilters', () => {
  it('reads the due date filter in task views: with, without, or both when absent', () => {
    expect(taskViewFilters({ view: 'tasks', dueDate: 'with' })).toMatchObject({ showsOnlyTasks: true, dueDateFilter: 'with', hasDueDate: true })
    expect(taskViewFilters({ view: 'tasks', dueDate: 'without' })).toMatchObject({ dueDateFilter: 'without', hasDueDate: false })
    expect(taskViewFilters({ view: 'tasks' })).toMatchObject({ dueDateFilter: undefined, hasDueDate: undefined })
    expect(taskViewFilters({ view: 'tasks', dueDate: 'sometimes' })).toMatchObject({ dueDateFilter: undefined, hasDueDate: undefined })
  })

  it('treats a stream showing only tasks as a task view', () => {
    expect(taskViewFilters({ view: 'stream', postTypeFilter: 'task', dueDate: 'with' }).hasDueDate).toBe(true)
    expect(taskViewFilters({ view: 'custom', postTypesAvailable: ['task'], dueDate: 'without' }).hasDueDate).toBe(false)
  })

  it('ignores the due date anywhere else', () => {
    expect(taskViewFilters({ view: 'stream', dueDate: 'with' })).toMatchObject({ showsOnlyTasks: false, hasDueDate: undefined })
    expect(taskViewFilters({ view: 'custom', postTypesAvailable: ['task', 'event'], dueDate: 'with' }).hasDueDate).toBe(undefined)
  })

  it('hides the child groups toggle in a space\'s task views only', () => {
    expect(taskViewFilters({ view: 'tasks', groupType: 'space' }).hideChildPostToggle).toBe(true)
    expect(taskViewFilters({ view: 'tasks', groupType: 'group' }).hideChildPostToggle).toBe(false)
    expect(taskViewFilters({ view: 'tasks' }).hideChildPostToggle).toBe(false)
    expect(taskViewFilters({ view: 'stream', groupType: 'space' }).hideChildPostToggle).toBe(false)
  })
})
