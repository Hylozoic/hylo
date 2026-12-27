import React from 'react'
import { graphql, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import TaskAssignPicker from './TaskAssignPicker'

const me = { id: '1', name: 'Sam Me', avatarUrl: '' }
const ada = { id: '2', name: 'Ada Lovelace', avatarUrl: '' }
const bo = { id: '3', name: 'Bo Diddley', avatarUrl: '' }

describe('TaskAssignPicker', () => {
  let searches

  beforeEach(() => {
    searches = []
    mockGraphqlServer.use(
      graphql.query('TaskAssignCandidates', ({ variables }) => {
        searches.push(variables)
        const term = (variables.autocomplete || '').toLowerCase()
        const items = [me, ada, bo].filter(p => p.name.toLowerCase().startsWith(term))
        return HttpResponse.json({ data: { people: { items } } })
      })
    )
  })

  const renderPicker = (props = {}) => {
    const onAssign = jest.fn()
    const onUnassign = jest.fn()
    render(
      <TaskAssignPicker groupIds={['10', '11']} members={[]} currentUser={me} onAssign={onAssign} onUnassign={onUnassign} {...props} />
    )
    return { onAssign, onUnassign }
  }

  it('is a button with the person-plus icon', () => {
    renderPicker()
    expect(screen.getByRole('button', { name: 'Assign' }).querySelector('svg.lucide-user-plus')).toBeInTheDocument()
  })

  it('lists the current user first as "Me", then the task\'s group members', async () => {
    renderPicker()
    await userEvent.click(screen.getByRole('button', { name: 'Assign' }))

    await waitFor(() => expect(screen.getAllByTestId('task-assign-option')).toHaveLength(3))
    const options = screen.getAllByTestId('task-assign-option')
    expect(options.map(o => o.textContent)).toEqual(['Me', 'Ada Lovelace', 'Bo Diddley'])
    expect(options[0]).toHaveAttribute('data-person-id', '1')
    expect(searches[0].groupIds).toEqual(['10', '11'])
  })

  it('assigns the person chosen, and takes off someone who is already on the task', async () => {
    const { onAssign, onUnassign } = renderPicker({ members: [ada] })
    await userEvent.click(screen.getByRole('button', { name: 'Assign' }))
    await waitFor(() => expect(screen.getAllByTestId('task-assign-option')).toHaveLength(3))

    const adaOption = screen.getAllByTestId('task-assign-option')[1]
    expect(adaOption).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(adaOption)
    expect(onUnassign).toHaveBeenCalledWith(expect.objectContaining({ id: '2' }))

    await userEvent.click(screen.getByRole('button', { name: 'Assign' }))
    await waitFor(() => expect(screen.getAllByTestId('task-assign-option')).toHaveLength(3))
    await userEvent.click(screen.getAllByTestId('task-assign-option')[0])
    expect(onAssign).toHaveBeenCalledWith(expect.objectContaining({ id: '1', isMe: true }))
  })

  it('searches people by name', async () => {
    renderPicker()
    await userEvent.click(screen.getByRole('button', { name: 'Assign' }))
    await userEvent.type(screen.getByTestId('task-assign-search'), 'bo')

    await waitFor(() => expect(screen.getAllByTestId('task-assign-option').map(o => o.textContent)).toEqual(['Bo Diddley']))
    expect(searches[searches.length - 1].autocomplete).toBe('bo')
  })
})
