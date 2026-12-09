import React from 'react'
import { graphql, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { getSocket, setSocket } from 'client/websockets'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { act, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import { toast } from 'sonner'
import TaskBoard, { TASK_BOARD_UPDATED } from './TaskBoard'

jest.mock('sonner', () => ({
  ...jest.requireActual('sonner'),
  toast: Object.assign(jest.fn(), { error: jest.fn() })
}))

const group = { id: '5', type: 'group', name: 'Garden' }
const me = { id: '1', name: 'Me', avatarUrl: '' }

const column = (id, name, category, order, tasks = []) =>
  ({ id, name, category, order, tasksTotal: tasks.length, tasks })
const card = (id, title) => ({ id, title, endTime: null, fulfilledAt: null, commentsTotal: 0, creator: { id: '1' }, members: { items: [] } })

describe('TaskBoard', () => {
  let boardRequests, columns, socketHandlers, realSocket

  beforeEach(() => {
    boardRequests = []
    columns = [
      column('10', 'To do', 'todo', 0, [card('100', 'Weed the beds')]),
      column('11', 'In progress', 'active', 1),
      column('12', 'Complete', 'done', 2)
    ]
    mockGraphqlServer.use(
      graphql.query('FetchTaskBoard', ({ variables }) => {
        boardRequests.push(variables)
        return HttpResponse.json({ data: { group: { id: group.id, taskStatuses: columns } } })
      }),
      graphql.mutation('CreateTaskStatus', ({ variables }) => {
        const added = column('13', variables.name, 'active', 2)
        columns = [...columns.slice(0, 2), added, { ...columns[2], order: 3 }]
        return HttpResponse.json({ data: { createTaskStatus: { id: '13', name: variables.name, category: 'active', order: 2 } } })
      })
    )
    socketHandlers = {}
    realSocket = getSocket()
    setSocket({
      on: (event, handler) => { socketHandlers[event] = handler },
      off: (event, handler) => { if (socketHandlers[event] === handler) delete socketHandlers[event] },
      post: jest.fn()
    })
  })

  afterEach(() => {
    toast.mockClear()
    setSocket(realSocket)
    jest.useRealTimers()
  })

  const renderBoard = (props = {}) =>
    render(<TaskBoard group={group} routeParams={{ groupSlug: 'garden' }} currentUser={me} canManageColumns {...props} />)

  it('shows a board-shaped skeleton until the columns arrive', async () => {
    renderBoard()
    expect(screen.getByTestId('task-board-skeleton')).toBeInTheDocument()
    expect(await screen.findAllByTestId('task-column')).toHaveLength(3)
    expect(screen.queryByTestId('task-board-skeleton')).not.toBeInTheDocument()
  })

  it('asks the server for the tasks matching the search', async () => {
    renderBoard({ search: ' weed ' })
    await screen.findAllByTestId('task-column')
    expect(boardRequests[0]).toMatchObject({ id: '5', search: 'weed' })
  })

  it('reloads when this board changes elsewhere, and ignores other boards', async () => {
    renderBoard()
    await screen.findAllByTestId('task-column')
    expect(boardRequests).toHaveLength(1)

    columns = [column('10', 'To do', 'todo', 0), column('11', 'In progress', 'active', 1, [card('100', 'Weed the beds')]), columns[2]]
    act(() => socketHandlers[TASK_BOARD_UPDATED]({ groupId: '99', postId: '100' }))
    act(() => socketHandlers[TASK_BOARD_UPDATED]({ groupId: '5', postId: '100' }))
    act(() => socketHandlers[TASK_BOARD_UPDATED]({ groupId: '5', postId: '100' }))

    // Several quick messages make one reload
    await waitFor(() => expect(boardRequests).toHaveLength(2))
    await waitFor(() => {
      const inProgress = screen.getAllByTestId('task-column')[1]
      expect(inProgress).toHaveTextContent('Weed the beds')
    })
    await new Promise(resolve => setTimeout(resolve, 600))
    expect(boardRequests).toHaveLength(2)
  })

  it('keeps a rename made while a reload was on its way, and loads again after saving', async () => {
    let release
    mockGraphqlServer.use(
      graphql.query('FetchTaskBoard', async ({ variables }) => {
        boardRequests.push(variables)
        const answer = { data: { group: { id: group.id, taskStatuses: columns } } }
        if (boardRequests.length === 2) await new Promise(resolve => { release = resolve })
        return HttpResponse.json(answer)
      }),
      graphql.mutation('UpdateTaskStatus', ({ variables }) => {
        columns = columns.map(c => c.id === variables.id ? { ...c, name: variables.name } : c)
        return HttpResponse.json({ data: { updateTaskStatus: { id: variables.id, name: variables.name, category: 'todo', order: 0 } } })
      })
    )
    renderBoard()
    await screen.findAllByTestId('task-column')

    // Someone else changes the board; the reload is held back while this user renames a column
    act(() => socketHandlers[TASK_BOARD_UPDATED]({ groupId: '5', postId: '100' }))
    await waitFor(() => expect(release).toBeDefined())
    await userEvent.click(screen.getAllByText('To do')[0])
    const input = await screen.findByTestId('task-column-name-input')
    await userEvent.clear(input)
    await userEvent.type(input, 'Doing now{Enter}')
    await waitFor(() => expect(columns[0].name).toBe('Doing now'))

    // The held reload answers with the old name: it is dropped, and a fresh one follows
    release()
    await waitFor(() => expect(boardRequests).toHaveLength(3))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(screen.getAllByTestId('task-column')[0]).toHaveAttribute('data-column-name', 'Doing now')
  })

  it('opens a new column with its name ready to type', async () => {
    renderBoard()
    await screen.findAllByTestId('task-column')
    await userEvent.click(screen.getByTestId('task-board-add-column'))

    const input = await screen.findByTestId('task-column-name-input')
    expect(input).toHaveValue('New column')
    expect(input).toHaveFocus()
    expect(screen.getAllByTestId('task-column')).toHaveLength(4)
  })

  describe('renaming a column', () => {
    let renames

    beforeEach(() => {
      renames = []
      mockGraphqlServer.use(
        graphql.mutation('UpdateTaskStatus', ({ variables }) => {
          renames.push(variables)
          columns = columns.map(c => c.id === variables.id ? { ...c, name: variables.name } : c)
          return HttpResponse.json({ data: { updateTaskStatus: { id: variables.id, name: variables.name, category: 'active', order: 2 } } })
        })
      )
    })

    it('renames a new column after leaving its name, by clicking the name', async () => {
      renderBoard()
      await screen.findAllByTestId('task-column')
      await userEvent.click(screen.getByTestId('task-board-add-column'))
      await screen.findByTestId('task-column-name-input')
      // Leave the name as it is, then come back to it
      await userEvent.click(document.body)
      await waitFor(() => expect(screen.queryByTestId('task-column-name-input')).not.toBeInTheDocument())

      await userEvent.click(screen.getByText('New column'))
      const input = await screen.findByTestId('task-column-name-input')
      expect(input).toHaveFocus()
      await userEvent.clear(input)
      await userEvent.type(input, 'Blocked{Enter}')
      await waitFor(() => expect(renames).toEqual([{ id: '13', name: 'Blocked' }]))
      expect(screen.getAllByTestId('task-column')[2]).toHaveAttribute('data-column-name', 'Blocked')
    })

    it('keeps the name field open when Rename is chosen from the column menu', async () => {
      renderBoard()
      await screen.findAllByTestId('task-column')
      await userEvent.click(screen.getAllByTestId('task-column-menu')[0])
      await userEvent.click(await screen.findByTestId('task-column-rename'))

      // The closing menu hands focus back to its button; the field must stay open and focused
      const input = await screen.findByTestId('task-column-name-input')
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(screen.getByTestId('task-column-name-input')).toBe(input)
      expect(input).toHaveFocus()
      await userEvent.clear(input)
      await userEvent.type(input, 'Someday{Enter}')
      await waitFor(() => expect(renames).toEqual([{ id: '10', name: 'Someday' }]))
    })
  })

  describe('completing a task', () => {
    let moves

    beforeEach(() => {
      moves = []
      mockGraphqlServer.use(
        graphql.mutation('MoveTask', ({ variables }) => {
          moves.push(variables)
          return HttpResponse.json({ data: { moveTask: { id: variables.postId, fulfilledAt: null, taskPlacements: [] } } })
        })
      )
    })

    it('says so with an Undo that puts the card back where it was', async () => {
      columns = [
        column('10', 'To do', 'todo', 0, [card('99', 'Water'), card('100', 'Weed the beds')]),
        column('11', 'In progress', 'active', 1),
        column('12', 'Complete', 'done', 2, [card('101', 'Mulch')])
      ]
      renderBoard()
      await screen.findAllByTestId('task-column')
      await userEvent.click(screen.getAllByTestId('task-card-done-toggle')[1])

      await waitFor(() => expect(moves).toEqual([{ postId: '100', groupId: '5', taskStatusId: '12', index: 0 }]))
      expect(toast).toHaveBeenCalledWith('Marked "Weed the beds" as done', expect.objectContaining({
        id: 'task-done-100',
        action: expect.objectContaining({ label: 'Undo' })
      }))
      expect(screen.getAllByTestId('task-column')[2]).toHaveTextContent('Weed the beds')

      const [, { action: undo }] = toast.mock.calls[0]
      act(() => undo.onClick())
      await waitFor(() => expect(moves[1]).toEqual({ postId: '100', groupId: '5', taskStatusId: '10', index: 1 }))
      const todo = screen.getAllByTestId('task-column')[0]
      expect(todo).toHaveTextContent('Weed the beds')
      expect(screen.getAllByTestId('task-column')[2]).not.toHaveTextContent('Weed the beds')
    })

    it('says a reopened task is not done, and Undo completes it again', async () => {
      columns = [
        column('10', 'To do', 'todo', 0),
        column('11', 'In progress', 'active', 1),
        column('12', 'Complete', 'done', 2, [card('101', 'Mulch'), card('100', 'Weed the beds')])
      ]
      renderBoard()
      await screen.findAllByTestId('task-column')
      await userEvent.click(screen.getAllByTestId('task-card-done-toggle')[1])

      await waitFor(() => expect(moves[0]).toMatchObject({ postId: '100', taskStatusId: '10' }))
      expect(toast).toHaveBeenCalledWith('Marked "Weed the beds" as not done', expect.anything())
      const [, { action: undo }] = toast.mock.calls[0]
      act(() => undo.onClick())
      await waitFor(() => expect(moves[1]).toEqual({ postId: '100', groupId: '5', taskStatusId: '12', index: 1 }))
    })
  })

  it('shows that a search is running while the board reloads for it', async () => {
    let release
    const { rerender } = renderBoard()
    await screen.findAllByTestId('task-column')
    expect(screen.queryByTestId('task-board-searching')).not.toBeInTheDocument()

    mockGraphqlServer.use(
      graphql.query('FetchTaskBoard', async ({ variables }) => {
        boardRequests.push(variables)
        await new Promise(resolve => { release = resolve })
        return HttpResponse.json({ data: { group: { id: group.id, taskStatuses: columns } } })
      })
    )
    rerender(<TaskBoard group={group} routeParams={{ groupSlug: 'garden' }} currentUser={me} canManageColumns search='weed' />)
    expect(await screen.findByTestId('task-board-searching')).toHaveTextContent('Searching...')
    // The board stays on screen meanwhile
    expect(screen.getAllByTestId('task-column')).toHaveLength(3)
    await waitFor(() => expect(release).toBeDefined())
    release()
    await waitFor(() => expect(screen.queryByTestId('task-board-searching')).not.toBeInTheDocument())
    expect(boardRequests[boardRequests.length - 1]).toMatchObject({ search: 'weed' })
  })

  it('offers a drag handle on each column only to people who manage the board', async () => {
    const { unmount } = renderBoard()
    expect(await screen.findAllByTestId('task-column-drag-handle')).toHaveLength(3)
    unmount()

    renderBoard({ canManageColumns: false })
    await screen.findAllByTestId('task-column')
    expect(screen.queryByTestId('task-column-drag-handle')).not.toBeInTheDocument()
  })
})
