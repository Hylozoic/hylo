import { toast } from 'sonner'
import { UNDO_TASK_DONE } from 'store/constants'
import { showTaskDoneToast, undoTaskDoneChange } from './taskDoneToast'

jest.mock('sonner', () => ({
  ...jest.requireActual('sonner'),
  toast: Object.assign(jest.fn(), { error: jest.fn() })
}))

const t = (key, values) => key.replace('{{title}}', values?.title)

afterEach(() => {
  toast.mockClear()
  toast.error.mockClear()
})

describe('showTaskDoneToast', () => {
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

describe('undoTaskDoneChange', () => {
  it('asks the server to undo the change, sending only the task', async () => {
    const dispatch = jest.fn(async () => ({}))
    expect(await undoTaskDoneChange({ dispatch, t, postId: '7' })).toBe(true)
    const [[action]] = dispatch.mock.calls
    expect(action.type).toBe(UNDO_TASK_DONE)
    expect(action.graphql.variables).toEqual({ postId: '7' })
    expect(action.meta).toEqual({ postId: '7', extractModel: 'Post' })
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('says so when the server refuses, whether the action rejects or resolves with an error', async () => {
    expect(await undoTaskDoneChange({ dispatch: jest.fn(async () => { throw new Error('too late') }), t, postId: '7' })).toBe(false)
    expect(await undoTaskDoneChange({ dispatch: jest.fn(async () => ({ error: true })), t, postId: '7' })).toBe(false)
    expect(toast.error).toHaveBeenCalledTimes(2)
    expect(toast.error).toHaveBeenCalledWith('This change can no longer be undone')
  })
})
