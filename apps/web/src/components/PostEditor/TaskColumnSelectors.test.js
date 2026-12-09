import React, { useState } from 'react'
import { graphql, HttpResponse } from 'msw'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { fireEvent, render, screen, waitFor, within } from 'util/testing/reactTestingLibraryExtended'
import TaskColumnSelectors from './TaskColumnSelectors'

const garden = { id: '1', name: 'Garden' }
const kitchen = { id: '2', name: 'Kitchen' }
const unused = { id: '3', name: 'No board yet' }

const BOARDS = {
  1: [
    { id: '10', name: 'To do', category: 'todo', order: 0 },
    { id: '11', name: 'Doing', category: 'active', order: 1 },
    { id: '12', name: 'Done', category: 'done', order: 2 }
  ],
  2: [
    { id: '20', name: 'Backlog', category: 'todo', order: 0 },
    { id: '21', name: 'This week', category: 'active', order: 1 }
  ],
  3: []
}

/** Holds the choices as the post editor does, and shows them for the tests to read. */
function Harness ({ groups, preselectStatusId, onChoices }) {
  const [choices, setChoices] = useState({})
  return (
    <>
      <TaskColumnSelectors
        groups={groups}
        choices={choices}
        onChange={next => { setChoices(next); onChoices?.(next) }}
        preselectStatusId={preselectStatusId}
      />
      <div data-testid='choices'>{JSON.stringify(choices)}</div>
    </>
  )
}

const choices = () => JSON.parse(screen.getByTestId('choices').textContent)
const rows = () => screen.queryAllByTestId('task-column-select-row')
const rowFor = groupId => rows().find(row => row.getAttribute('data-group-id') === groupId)

beforeAll(() => {
  // Radix Select measures and scrolls its list, which jsdom does not implement
  window.HTMLElement.prototype.scrollIntoView = jest.fn()
  window.HTMLElement.prototype.hasPointerCapture = jest.fn()
  window.HTMLElement.prototype.releasePointerCapture = jest.fn()
})

describe('TaskColumnSelectors', () => {
  let requests

  beforeEach(() => {
    requests = []
    mockGraphqlServer.use(
      graphql.query('FetchExistingTaskStatuses', ({ variables }) => {
        requests.push(variables.id)
        return HttpResponse.json({ data: { group: { id: variables.id, taskStatuses: BOARDS[variables.id] || [] } } })
      })
    )
  })

  it('shows one column choice per group whose board has columns, starting on its first column', async () => {
    render(<Harness groups={[garden, unused, kitchen]} />)

    await waitFor(() => expect(rows()).toHaveLength(2))
    expect(rowFor('1')).toHaveTextContent('Garden')
    expect(within(rowFor('1')).getByRole('combobox')).toHaveTextContent('To do')
    expect(rowFor('2')).toHaveTextContent('Kitchen')
    expect(within(rowFor('2')).getByRole('combobox')).toHaveTextContent('Backlog')
    // A board nobody has used has no columns: no choice for it
    expect(rowFor('3')).toBeUndefined()
    expect(choices()).toEqual({ 1: '10', 2: '20' })
    // Only the existing columns are asked for, once per group
    expect(requests.sort()).toEqual(['1', '2', '3'])
  })

  it('lists the board\'s columns in order and takes the one picked', async () => {
    render(<Harness groups={[garden]} />)
    await waitFor(() => expect(rows()).toHaveLength(1))

    fireEvent.keyDown(within(rowFor('1')).getByRole('combobox'), { key: 'ArrowDown' })
    const options = await screen.findAllByRole('option')
    expect(options.map(o => o.textContent)).toEqual(['To do', 'Doing', 'Done'])
    fireEvent.keyDown(screen.getByRole('option', { name: 'Doing' }), { key: 'Enter' })

    await waitFor(() => expect(choices()).toEqual({ 1: '11' }))
    expect(within(rowFor('1')).getByRole('combobox')).toHaveTextContent('Doing')
  })

  it('preselects the column the editor was opened from, on its own board only', async () => {
    render(<Harness groups={[garden, kitchen]} preselectStatusId='21' />)

    await waitFor(() => expect(choices()).toEqual({ 1: '10', 2: '21' }))
    expect(within(rowFor('2')).getByRole('combobox')).toHaveTextContent('This week')
  })

  it('follows the To field: a group added gets a choice, a group removed loses its choice', async () => {
    const { rerender } = render(<Harness groups={[garden]} />)
    await waitFor(() => expect(choices()).toEqual({ 1: '10' }))

    rerender(<Harness groups={[garden, kitchen]} />)
    await waitFor(() => expect(rows()).toHaveLength(2))
    await waitFor(() => expect(choices()).toEqual({ 1: '10', 2: '20' }))

    rerender(<Harness groups={[kitchen]} />)
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(rowFor('2')).toBeDefined()
    await waitFor(() => expect(choices()).toEqual({ 2: '20' }))

    // Adding a group back asks for nothing new
    rerender(<Harness groups={[kitchen, garden]} />)
    await waitFor(() => expect(choices()).toEqual({ 1: '10', 2: '20' }))
    expect(requests.filter(id => id === '1')).toHaveLength(1)
  })

  it('shows nothing when no group has a board with columns', async () => {
    render(<Harness groups={[unused]} />)
    await waitFor(() => expect(requests).toEqual(['3']))
    expect(rows()).toHaveLength(0)
    expect(choices()).toEqual({})
  })
})
