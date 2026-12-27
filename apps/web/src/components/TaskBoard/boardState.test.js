import { appendColumnPage, assignOnBoard, boardProgress, columnPageOffset, dueInfo, isProjectSpace, locateTask, moveColumnOnBoard, moveTaskOnBoard, setAssigneesOnBoard, splitLongTaskTitle, toggleDoneTarget, unassignOnBoard } from './boardState'

const task = id => ({ id: String(id), title: `Task ${id}` })
const board = () => [
  { id: 'todo', category: 'todo', tasksTotal: 3, tasks: [task(1), task(2), task(3)] },
  { id: 'doing', category: 'active', tasksTotal: 1, tasks: [task(4)] },
  { id: 'done', category: 'done', tasksTotal: 0, tasks: [] }
]
const ids = (columns, columnId) => columns.find(c => c.id === columnId).tasks.map(t => t.id)

describe('moveTaskOnBoard', () => {
  it('reorders within a column', () => {
    const next = moveTaskOnBoard(board(), '3', 'todo', 0)
    expect(ids(next, 'todo')).toEqual(['3', '1', '2'])
    expect(next[0].tasksTotal).toBe(3)
  })

  it('moves to an index in another column and updates both totals', () => {
    const next = moveTaskOnBoard(board(), '2', 'doing', 0)
    expect(ids(next, 'todo')).toEqual(['1', '3'])
    expect(ids(next, 'doing')).toEqual(['2', '4'])
    expect(next.map(c => c.tasksTotal)).toEqual([2, 2, 0])
  })

  it('puts the task at the bottom when no index is given or it is past the end', () => {
    expect(ids(moveTaskOnBoard(board(), '1', 'doing'), 'doing')).toEqual(['4', '1'])
    expect(ids(moveTaskOnBoard(board(), '1', 'doing', 99), 'doing')).toEqual(['4', '1'])
  })

  it('leaves the board alone for an unknown task or column', () => {
    const columns = board()
    expect(moveTaskOnBoard(columns, '99', 'doing', 0)).toBe(columns)
    expect(moveTaskOnBoard(columns, '1', 'nope', 0)).toBe(columns)
  })

  it('does not mutate the board it was given', () => {
    const columns = board()
    moveTaskOnBoard(columns, '1', 'done', 0)
    expect(ids(columns, 'todo')).toEqual(['1', '2', '3'])
  })
})

describe('locateTask', () => {
  it('finds a task\'s column and index', () => {
    expect(locateTask(board(), '2')).toEqual({ columnId: 'todo', index: 1 })
    expect(locateTask(board(), '99')).toBeNull()
  })
})

describe('boardProgress', () => {
  it('counts tasks in done columns, using totals so unloaded cards still count', () => {
    const columns = board()
    columns[2] = { ...columns[2], tasksTotal: 150, tasks: [task(9)] }
    expect(boardProgress(columns)).toEqual({ done: 150, total: 154 })
  })
})

describe('toggleDoneTarget', () => {
  it('sends an open task to the first done column and a done task back to the first column', () => {
    const columns = moveTaskOnBoard(board(), '4', 'done', 0)
    expect(toggleDoneTarget(columns, '1').id).toBe('done')
    expect(toggleDoneTarget(columns, '4').id).toBe('todo')
  })
})

describe('dueInfo', () => {
  const now = new Date(2026, 10, 17, 12)
  it('marks past dates late, the next three days soon, and later dates normal', () => {
    expect(dueInfo(new Date(2026, 10, 16, 9), { now }).tone).toBe('late')
    expect(dueInfo(new Date(2026, 10, 17, 23), { now })).toMatchObject({ tone: 'soon', days: 0 })
    expect(dueInfo(new Date(2026, 10, 20, 9), { now }).tone).toBe('soon')
    expect(dueInfo(new Date(2026, 10, 21, 9), { now }).tone).toBe('normal')
  })

  it('never marks a completed task late, and handles a missing date', () => {
    expect(dueInfo(new Date(2026, 10, 1), { now, done: true }).tone).toBe('normal')
    expect(dueInfo(null)).toBeNull()
  })
})

describe('isProjectSpace', () => {
  it('is a space whose home is its task board', () => {
    expect(isProjectSpace({ type: 'space', homeRoute: '/tasks' })).toBe(true)
    expect(isProjectSpace({ type: 'space', homeRoute: 'tasks' })).toBe(true)
    expect(isProjectSpace({ type: 'space', homeRoute: '/chat' })).toBe(false)
    expect(isProjectSpace({ type: 'group', homeRoute: '/tasks' })).toBe(false)
    expect(isProjectSpace(null)).toBe(false)
  })
})

describe('paging a column', () => {
  // A column of 5 with 2 loaded, plus a card added while the rest wasn't loaded yet
  const partial = () => [
    { id: 'todo', category: 'todo', tasksTotal: 6, tasks: [task(1), task(2), { ...task(9), addedBelow: true }] },
    { id: 'done', category: 'done', tasksTotal: 0, tasks: [] }
  ]

  it('counts only the loaded cards towards the next page', () => {
    expect(columnPageOffset(partial()[0])).toBe(2)
  })

  it('adds the next page after the loaded cards and before the added ones, without repeats', () => {
    const next = appendColumnPage(partial(), 'todo', { tasks: [task(2), task(3), task(4)], tasksTotal: 6 })
    expect(ids(next, 'todo')).toEqual(['1', '2', '3', '4', '9'])
    expect(next[0].tasksTotal).toBe(6)
  })

  it('treats a moved card as loaded where it was dropped', () => {
    const next = moveTaskOnBoard(partial(), '9', 'todo', 0)
    expect(ids(next, 'todo')).toEqual(['9', '1', '2'])
    expect(columnPageOffset(next[0])).toBe(3)
  })
})

describe('assignOnBoard', () => {
  const me = { id: '7', name: 'Me', avatarUrl: 'me.png' }

  it('adds the person to the task\'s assignees, once', () => {
    const next = assignOnBoard(board(), '2', me)
    const card = next[0].tasks.find(t => t.id === '2')
    expect(card.members.items).toEqual([me])
    expect(assignOnBoard(next, '2', me)[0].tasks.find(t => t.id === '2').members.items).toEqual([me])
  })

  it('leaves the other cards and columns as they were', () => {
    const columns = board()
    const next = assignOnBoard(columns, '2', me)
    expect(next[1]).toBe(columns[1])
    expect(next[0].tasks[0]).toBe(columns[0].tasks[0])
    expect(columns[0].tasks[1].members).toBeUndefined()
  })
})

describe('moveColumnOnBoard', () => {
  const board = () => ['a', 'b', 'c', 'd'].map((id, order) => ({ id, order, tasks: [] }))
  const ids = columns => columns.map(c => `${c.id}${c.order}`).join(' ')

  it('moves a column left or right and renumbers the order', () => {
    expect(ids(moveColumnOnBoard(board(), 'c', 0))).toBe('c0 a1 b2 d3')
    expect(ids(moveColumnOnBoard(board(), 'a', 2))).toBe('b0 c1 a2 d3')
  })

  it('clamps the index to the board and ignores unknown columns or no-op moves', () => {
    expect(ids(moveColumnOnBoard(board(), 'b', 99))).toBe('a0 c1 d2 b3')
    const columns = board()
    expect(moveColumnOnBoard(columns, 'zz', 1)).toBe(columns)
    expect(moveColumnOnBoard(columns, 'b', 1)).toBe(columns)
  })
})

describe('unassignOnBoard and setAssigneesOnBoard', () => {
  const al = { id: '2', name: 'Al' }
  const bo = { id: '3', name: 'Bo' }
  const withPeople = () => board().map(c => c.id === 'doing' ? { ...c, tasks: [{ ...task(4), members: { items: [al, bo] } }] } : c)
  const people = (columns) => columns.find(c => c.id === 'doing').tasks[0].members.items

  it('takes one person off a task', () => {
    expect(people(unassignOnBoard(withPeople(), '4', { id: 2 }))).toEqual([bo])
  })

  it('leaves the board alone for a task not on it', () => {
    const columns = withPeople()
    expect(unassignOnBoard(columns, '99', al)).toBe(columns)
  })

  it('replaces a task\'s assignees', () => {
    expect(people(setAssigneesOnBoard(withPeople(), '4', [bo]))).toEqual([bo])
  })
})

describe('splitLongTaskTitle', () => {
  it('leaves text that fits as the title', () => {
    expect(splitLongTaskTitle('  Water the roses  ')).toEqual({ title: 'Water the roses' })
    expect(splitLongTaskTitle('a'.repeat(144))).toEqual({ title: 'a'.repeat(144) })
  })

  it('ends the title on a whole word with "...", and carries on in the details with "..."', () => {
    const text = 'Water the roses and then the tulips'
    const { title, details } = splitLongTaskTitle(text, 20)
    expect(title).toBe('Water the roses...')
    expect(title.length).toBeLessThanOrEqual(20)
    expect(details).toBe('...and then the tulips')
  })

  it('keeps a word that ends right at the cut', () => {
    // 17 characters fit before "...": "Water the roses x" ends on a whole word
    expect(splitLongTaskTitle('Water the roses x tulips', 20)).toEqual({ title: 'Water the roses x...', details: '...tulips' })
  })

  it('cuts mid-word when the first word is too long', () => {
    const { title, details } = splitLongTaskTitle('a'.repeat(150))
    expect(title).toBe('a'.repeat(141) + '...')
    expect(title).toHaveLength(144)
    expect(details).toBe('...' + 'a'.repeat(9))
  })

  it('is at most 144 characters by default', () => {
    const text = Array.from({ length: 60 }, (_, i) => `w${i}`).join(' ')
    const { title, details } = splitLongTaskTitle(text)
    expect(title.length).toBeLessThanOrEqual(144)
    expect(title.slice(0, -3) + ' ' + details.slice(3)).toBe(text)
  })
})
