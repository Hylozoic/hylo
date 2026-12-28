import React from 'react'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'
import ProjectColumnsFields from './ProjectColumnsFields'
import { defaultProjectColumns, projectColumnsForCreate, projectColumnsValid, projectSpaceViewTypes } from './projectColumns'

const t = key => key

describe('project starting columns', () => {
  it('starts with the three default columns, ending in a done column', () => {
    const columns = defaultProjectColumns(t)
    expect(columns.map(c => c.category)).toEqual(['todo', 'active', 'done'])
    expect(projectColumnsValid(columns)).toBe(true)
  })

  it('sends named columns only, trimmed, in order', () => {
    expect(projectColumnsForCreate([
      { key: 'a', name: ' Ideas ', category: 'todo' },
      { key: 'b', name: '  ', category: 'active' },
      { key: 'c', name: 'Shipped', category: 'done' }
    ])).toEqual([{ name: 'Ideas', category: 'todo' }, { name: 'Shipped', category: 'done' }])
  })

  it('needs a named done column', () => {
    expect(projectColumnsValid([{ key: 'a', name: 'Ideas', category: 'todo' }])).toBe(false)
    expect(projectColumnsValid([{ key: 'a', name: '', category: 'done' }])).toBe(false)
  })
})

describe('project space views', () => {
  it('always opens on Tasks', () => {
    expect(projectSpaceViewTypes(['tasks', 'chat', 'members'])).toEqual(['tasks', 'chat', 'members'])
    expect(projectSpaceViewTypes(['chat', 'tasks', 'members'])).toEqual(['tasks', 'chat', 'members'])
    expect(projectSpaceViewTypes(['chat', 'members'])).toEqual(['tasks', 'chat', 'members'])
    expect(projectSpaceViewTypes(undefined)).toEqual(['tasks'])
  })
})

describe('ProjectColumnsFields', () => {
  it('gives each status selector a fixed width of its own, so the column name keeps its room', () => {
    render(<ProjectColumnsFields columns={defaultProjectColumns(t)} onChange={jest.fn()} />)
    const selects = screen.getAllByTestId('project-column-category')
    expect(selects).toHaveLength(3)
    selects.forEach(select => {
      expect(select).toHaveClass('appearance-none', 'truncate')
      expect(select.parentElement).toHaveClass('shrink-0', 'w-36', 'sm:w-44')
    })
    screen.getAllByTestId('project-column-name').forEach(input => expect(input).toHaveClass('flex-1', 'min-w-0'))
  })
})
