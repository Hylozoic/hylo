import React from 'react'
import { graphql, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { render, screen, within } from 'util/testing/reactTestingLibraryExtended'
import { TaskCardFace } from './TaskCard'

const me = { id: '1', name: 'Me Myself', avatarUrl: '' }
const al = { id: '2', name: 'Al', avatarUrl: '' }
const task = (attrs = {}) => ({ id: '9', title: 'Water the plants', commentsTotal: 0, members: { items: [] }, ...attrs })

describe('TaskCardFace', () => {
  let assign, candidateRequests

  beforeEach(() => {
    candidateRequests = []
    assign = { currentUser: me, groupIds: ['5'], onAssign: jest.fn(), onUnassign: jest.fn() }
    mockGraphqlServer.use(
      graphql.query('TaskAssignCandidates', ({ variables }) => {
        candidateRequests.push(variables)
        return HttpResponse.json({ data: { people: { items: [me, al] } } })
      })
    )
  })

  it('opens the Assign list from the person-plus on an unassigned task, without opening the task', async () => {
    const user = userEvent.setup()
    const onOpen = jest.fn()
    render(<TaskCardFace task={task()} assign={assign} onOpen={onOpen} />)

    const plus = screen.getByTestId('task-card-take')
    expect(plus).toHaveAttribute('aria-label', 'Assign')
    // The Lucide person-plus icon
    expect(plus.querySelector('svg.lucide-user-plus')).toBeInTheDocument()
    await user.click(plus)
    const picker = await screen.findByTestId('task-assign-picker')
    expect(onOpen).not.toHaveBeenCalled()
    expect(await within(picker).findByText('Al')).toBeInTheDocument()
    expect(within(picker).getByText('Me')).toBeInTheDocument()
    expect(candidateRequests[0]).toMatchObject({ groupIds: ['5'] })

    // Choosing someone puts them on the task; clicks in the list don't open the task either
    await user.click(within(picker).getByText('Al'))
    expect(assign.onAssign).toHaveBeenCalledWith(expect.objectContaining({ id: '9' }), expect.objectContaining({ id: '2' }))
    expect(assign.onUnassign).not.toHaveBeenCalled()
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('opens the same list from the avatars of those on a task, where choosing someone on it takes them off', async () => {
    const user = userEvent.setup()
    const onOpen = jest.fn()
    render(<TaskCardFace task={task({ members: { items: [al] } })} assign={assign} onOpen={onOpen} />)

    expect(screen.queryByTestId('task-card-take')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('task-card-assignees'))
    const picker = await screen.findByTestId('task-assign-picker')
    expect(onOpen).not.toHaveBeenCalled()
    const alOption = await within(picker).findByText('Al')
    expect(alOption.closest('button')).toHaveAttribute('aria-pressed', 'true')
    await user.click(alOption)
    expect(assign.onUnassign).toHaveBeenCalledWith(expect.objectContaining({ id: '9' }), expect.objectContaining({ id: '2' }))
  })

  it('shows only the names of those on it when hovering the avatars', async () => {
    render(<TaskCardFace task={task({ members: { items: [al, me] } })} assign={assign} />)
    await userEvent.hover(screen.getByTestId('task-card-assignees'))
    expect((await screen.findAllByText('Al, Me Myself')).length).toBeGreaterThan(0)
    expect(screen.queryByTestId('task-assign-picker')).not.toBeInTheDocument()
  })

  it('shows "Assign" when hovering the plus', async () => {
    render(<TaskCardFace task={task()} assign={assign} />)
    await userEvent.hover(screen.getByTestId('task-card-take'))
    expect((await screen.findAllByText('Assign')).length).toBeGreaterThan(0)
  })

  it('has no plus on a done task or without a signed-in person, and plain avatars when signed out', () => {
    const { rerender } = render(<TaskCardFace task={task()} isDone assign={assign} />)
    expect(screen.queryByTestId('task-card-take')).not.toBeInTheDocument()
    rerender(<TaskCardFace task={task()} />)
    expect(screen.queryByTestId('task-card-take')).not.toBeInTheDocument()
    rerender(<TaskCardFace task={task({ members: { items: [al] } })} />)
    expect(screen.queryByTestId('task-card-assignees')).not.toBeInTheDocument()
  })
})
