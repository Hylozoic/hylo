import { toast } from 'sonner'
import { MOVE_TASK, FETCH_TASK_PLACEMENTS } from 'store/constants'
import { restoreTaskPlacements, showTaskDoneToast } from './taskDoneToast'

jest.mock('sonner', () => ({
  ...jest.requireActual('sonner'),
  toast: Object.assign(jest.fn(), { error: jest.fn() })
}))

const t = (key, values) => key.replace('{{title}}', values?.title)

describe('showTaskDoneToast', () => {
  afterEach(() => toast.mockClear())

  it('says the task is done, with Undo, one toast per task', () => {
    const onUndo = jest.fn()
    showTaskDoneToast({ t, task: { id: '7', title: 'Weed' }, done: true, onUndo })
    expect(toast).toHaveBeenCalledWith('Marked "Weed" as done', { id: 'task-done-7', action: { label: 'Undo', onClick: onUndo } })
  })

  it('says the task is not done', () => {
    showTaskDoneToast({ t, task: { id: '7', title: 'Weed' }, done: false, onUndo: jest.fn() })
    expect(toast.mock.calls[0][0]).toBe('Marked "Weed" as not done')
  })
})

describe('restoreTaskPlacements', () => {
  it('moves the task back to each column it was in: the top of a done column, the bottom of others', async () => {
    const actions = []
    const dispatch = jest.fn(async action => { actions.push(action); return {} })
    const restored = await restoreTaskPlacements(dispatch, '7', [
      { groupId: '1', taskStatusId: '10', statusCategory: 'active' },
      { groupId: '2', taskStatusId: '20', statusCategory: 'done' },
      { groupId: '3', taskStatusId: null }
    ])
    expect(restored).toBe(true)
    const moves = actions.filter(a => a.type === MOVE_TASK).map(a => a.graphql.variables)
    expect(moves).toEqual([
      { postId: '7', groupId: '1', taskStatusId: '10', index: undefined },
      { postId: '7', groupId: '2', taskStatusId: '20', index: 0 }
    ])
    expect(actions[actions.length - 1].type).toBe(FETCH_TASK_PLACEMENTS)
  })

  it('carries on past a board that refuses, and says when none took the move', async () => {
    const dispatch = jest.fn(async action => {
      if (action.type === MOVE_TASK) throw new Error('not a member')
      return {}
    })
    expect(await restoreTaskPlacements(dispatch, '7', [
      { groupId: '1', taskStatusId: '10', statusCategory: 'todo' },
      { groupId: '2', taskStatusId: '20', statusCategory: 'todo' }
    ])).toBe(false)
    expect(dispatch.mock.calls.filter(([a]) => a.type === MOVE_TASK)).toHaveLength(2)
    expect(await restoreTaskPlacements(jest.fn(async () => ({})), '7', [])).toBe(false)
  })
})
