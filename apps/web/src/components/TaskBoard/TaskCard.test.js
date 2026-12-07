import React from 'react'
import userEvent from '@testing-library/user-event'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'
import { TaskCardFace } from './TaskCard'

const task = (attrs = {}) => ({ id: '1', title: 'Water the plants', commentsTotal: 0, members: { items: [] }, ...attrs })

describe('TaskCardFace', () => {
  it('lets someone take an unassigned task with the plus, without opening it', async () => {
    const onTake = jest.fn()
    const onOpen = jest.fn()
    render(<TaskCardFace task={task()} onTake={onTake} onOpen={onOpen} />)

    const plus = screen.getByTestId('task-card-take')
    expect(plus).toHaveAttribute('aria-label', 'Assign to me')
    await userEvent.click(plus)
    expect(onTake).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('shows "Assign to me" when hovering the plus', async () => {
    render(<TaskCardFace task={task()} onTake={jest.fn()} />)
    await userEvent.hover(screen.getByTestId('task-card-take'))
    expect((await screen.findAllByText('Assign to me')).length).toBeGreaterThan(0)
  })

  it('has no plus on a task someone is on, a done task, or without a signed-in person', () => {
    const { rerender } = render(<TaskCardFace task={task({ members: { items: [{ id: '2', name: 'Al', avatarUrl: '' }] } })} onTake={jest.fn()} />)
    expect(screen.queryByTestId('task-card-take')).not.toBeInTheDocument()
    rerender(<TaskCardFace task={task()} isDone onTake={jest.fn()} />)
    expect(screen.queryByTestId('task-card-take')).not.toBeInTheDocument()
    rerender(<TaskCardFace task={task()} />)
    expect(screen.queryByTestId('task-card-take')).not.toBeInTheDocument()
  })
})
