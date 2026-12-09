import React from 'react'
import { graphql, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { getSocket, setSocket } from 'client/websockets'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { act, render, screen, waitFor, within } from 'util/testing/reactTestingLibraryExtended'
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
    toast.error.mockClear()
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

  it('asks the server for the tasks with or without a due date, and reloads when the filter changes', async () => {
    const { rerender } = renderBoard({ hasDueDate: true })
    await screen.findAllByTestId('task-column')
    expect(boardRequests[0]).toMatchObject({ id: '5', hasDueDate: true })
    rerender(<TaskBoard group={group} routeParams={{ groupSlug: 'garden' }} currentUser={me} canManageColumns hasDueDate={false} />)
    await waitFor(() => expect(boardRequests).toHaveLength(2))
    expect(boardRequests[1]).toMatchObject({ hasDueDate: false })
    rerender(<TaskBoard group={group} routeParams={{ groupSlug: 'garden' }} currentUser={me} canManageColumns />)
    await waitFor(() => expect(boardRequests).toHaveLength(3))
    expect(boardRequests[2].hasDueDate).toBe(null)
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
    let moves, undos, calls, undoResult, holdMove

    const cardsIn = index => screen.getAllByTestId('task-column')[index].querySelectorAll('[data-testid="task-card"]')
    const titlesIn = index => [...cardsIn(index)].map(el => el.textContent)

    beforeEach(() => {
      moves = []
      undos = []
      calls = []
      holdMove = null
      undoResult = () => HttpResponse.json({ data: { undoTaskDone: { id: '100', fulfilledAt: null, taskPlacements: [] } } })
      mockGraphqlServer.use(
        graphql.mutation('MoveTask', async ({ variables }) => {
          moves.push(variables)
          if (holdMove) await holdMove
          calls.push('move')
          return HttpResponse.json({ data: { moveTask: { id: variables.postId, fulfilledAt: null, taskPlacements: [] } } })
        }),
        graphql.mutation('UndoTaskDone', ({ variables }) => {
          undos.push(variables)
          calls.push('undo')
          return undoResult()
        })
      )
    })

    it('says so with an Undo that puts the card back where it was and asks the server to undo it', async () => {
      columns = [
        column('10', 'To do', 'todo', 0, [card('99', 'Water'), card('100', 'Weed the beds'), card('98', 'Prune')]),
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
      // Back in its place straight away; the server restores every board from its own record
      expect(titlesIn(0)).toEqual([expect.stringContaining('Water'), expect.stringContaining('Weed the beds'), expect.stringContaining('Prune')])
      expect(screen.getAllByTestId('task-column')[2]).not.toHaveTextContent('Weed the beds')
      await waitFor(() => expect(undos).toEqual([{ postId: '100' }]))
      expect(moves).toHaveLength(1)
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('says a reopened task is not done, and Undo puts it back in its place in the done column', async () => {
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
      expect(titlesIn(2)).toEqual([expect.stringContaining('Mulch'), expect.stringContaining('Weed the beds')])
      await waitFor(() => expect(undos).toEqual([{ postId: '100' }]))
    })

    it('waits for the change to be saved before undoing it', async () => {
      let release
      holdMove = new Promise(resolve => { release = resolve })
      columns = [
        column('10', 'To do', 'todo', 0, [card('100', 'Weed the beds')]),
        column('11', 'In progress', 'active', 1),
        column('12', 'Complete', 'done', 2)
      ]
      renderBoard()
      await screen.findAllByTestId('task-column')
      await userEvent.click(screen.getAllByTestId('task-card-done-toggle')[0])
      await waitFor(() => expect(moves).toHaveLength(1))

      const [, { action: undo }] = toast.mock.calls[0]
      act(() => undo.onClick())
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
      expect(undos).toEqual([])

      release()
      await waitFor(() => expect(calls).toEqual(['move', 'undo']))
    })

    it('says when the change can no longer be undone, and reloads the board', async () => {
      undoResult = () => HttpResponse.json({ errors: [{ message: 'This change can no longer be undone' }] })
      renderBoard()
      await screen.findAllByTestId('task-column')
      await userEvent.click(screen.getAllByTestId('task-card-done-toggle')[0])
      await waitFor(() => expect(moves).toHaveLength(1))
      const loads = boardRequests.length

      const [, { action: undo }] = toast.mock.calls[0]
      act(() => undo.onClick())
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This change can no longer be undone'))
      await waitFor(() => expect(boardRequests.length).toBeGreaterThan(loads))
    })
  })

  it('offers a drag handle on each column only to people who manage the board', async () => {
    const { unmount } = renderBoard()
    expect(await screen.findAllByTestId('task-column-drag-handle')).toHaveLength(3)
    unmount()

    renderBoard({ canManageColumns: false })
    await screen.findAllByTestId('task-column')
    expect(screen.queryByTestId('task-column-drag-handle')).not.toBeInTheDocument()
  })

  describe("a column's New", () => {
    let navigate, routerLocation

    beforeEach(() => {
      navigate = jest.fn()
      routerLocation = { pathname: '/groups/garden/tasks', search: '?v=kanban' }
      const router = require('react-router-dom')
      jest.spyOn(router, 'useNavigate').mockReturnValue(navigate)
      router.useLocation.mockImplementation(() => routerLocation)
    })

    afterEach(() => {
      jest.restoreAllMocks()
      require('react-router-dom').useLocation.mockImplementation(() => ({ pathname: '', search: '' }))
    })

    const secondColumn = async () => (await screen.findAllByTestId('task-column'))[1]
    const openedUrl = () => {
      const [url] = navigate.mock.calls[0]
      return new URL(url, 'http://localhost')
    }

    it('opens the post editor for a new task in that column, taking the typed text and clearing it', async () => {
      const user = userEvent.setup()
      renderBoard()
      const column = await secondColumn()
      await user.click(within(column).getByTestId('task-column-add'))
      await user.type(within(column).getByTestId('task-column-add-input'), 'Water the roses')
      await user.click(within(column).getByLabelText('New task in this column'))

      expect(navigate).toHaveBeenCalledTimes(1)
      const url = openedUrl()
      expect(url.searchParams.get('create')).toBe('post')
      expect(url.searchParams.get('newPostType')).toBe('task')
      expect(url.searchParams.get('newTaskStatusId')).toBe('11')
      // The board's own settings stay in the URL, so closing the editor comes back to the same board
      expect(url.searchParams.get('v')).toBe('kanban')
      expect(navigate.mock.calls[0][1]).toEqual({ state: { newPostTitle: 'Water the roses' } })
      // Cleared, so the task can't be added twice
      expect(within(column).queryByTestId('task-column-add-input')).not.toBeInTheDocument()
      expect(within(column).getByTestId('task-column-add')).toBeInTheDocument()
    })

    it('opens an empty editor when nothing was typed', async () => {
      const user = userEvent.setup()
      renderBoard()
      const column = await secondColumn()
      await user.click(within(column).getByTestId('task-column-new'))
      expect(openedUrl().searchParams.get('newTaskStatusId')).toBe('11')
      expect(navigate.mock.calls[0][1]).toEqual({ state: undefined })
    })

    it('is offered to whoever can add tasks', async () => {
      renderBoard({ canManageColumns: false })
      expect(await screen.findAllByTestId('task-column-new')).toHaveLength(3)
    })

    it('is not offered to someone not logged in', async () => {
      renderBoard({ currentUser: null })
      await screen.findAllByTestId('task-column')
      expect(screen.queryByTestId('task-column-new')).not.toBeInTheDocument()
    })

    const openAndClose = async (closedState) => {
      const user = userEvent.setup()
      const view = renderBoard()
      const column = await secondColumn()
      await user.click(within(column).getByTestId('task-column-add'))
      await user.type(within(column).getByTestId('task-column-add-input'), 'Water the roses')
      await user.click(within(column).getByTestId('task-column-new'))
      // The editor opens over the board, then closes again
      routerLocation = { pathname: '/groups/garden/tasks', search: '?v=kanban&create=post&newPostType=task&newTaskStatusId=11' }
      view.rerender(<TaskBoard group={group} routeParams={{ groupSlug: 'garden' }} currentUser={me} canManageColumns />)
      routerLocation = { pathname: '/groups/garden/tasks', search: '?v=kanban', state: closedState }
      const requestsBefore = boardRequests.length
      view.rerender(<TaskBoard group={group} routeParams={{ groupSlug: 'garden' }} currentUser={me} canManageColumns />)
      // The board reloads when the editor closes
      await waitFor(() => expect(boardRequests.length).toBeGreaterThan(requestsBefore))
      return column
    }

    it('puts the text back in the column when the editor is closed without posting', async () => {
      const column = await openAndClose(undefined)
      expect(await within(column).findByTestId('task-column-add-input')).toHaveValue('Water the roses')
    })

    it('leaves the column empty once the task is posted', async () => {
      const column = await openAndClose({ postSaved: true })
      expect(within(column).queryByTestId('task-column-add-input')).not.toBeInTheDocument()
    })
  })
})
