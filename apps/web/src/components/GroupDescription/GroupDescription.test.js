import React from 'react'
import { graphql, HttpResponse } from 'msw'
import { useSelector } from 'react-redux'
import orm from 'store/models'
import getGroupForSlug from 'store/selectors/getGroupForSlug'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { act, AllTheProviders, fireEvent, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import GroupDescription, { descriptionHasContent } from './index'

const HTML = '<h2>About</h2><p>We are <strong>open</strong></p>'

function renderDescription (props) {
  return render(<GroupDescription group={{ id: '1', slug: 'group', description: HTML }} {...props} />, { wrapper: AllTheProviders() })
}

describe('GroupDescription', () => {
  it('shows the formatted description without an Edit button to people who cannot edit it', () => {
    const { container } = renderDescription({ canEdit: false })

    expect(container.querySelector('h2')).toHaveTextContent('About')
    expect(container.querySelector('strong')).toHaveTextContent('open')
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  })

  it('renders nothing for an empty description when it cannot be edited', () => {
    const { container } = renderDescription({ canEdit: false, group: { id: '1', slug: 'group', description: '<p></p>' } })

    expect(container).toBeEmptyDOMElement()
  })

  it('lets an admin open the editor and cancel', () => {
    const { container } = renderDescription({ canEdit: true })

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(container.querySelector('.ProseMirror')).toHaveTextContent('AboutWe are open')

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(container.querySelector('.ProseMirror')).not.toBeInTheDocument()
    expect(container.querySelector('h2')).toHaveTextContent('About')
  })

  it('opens the editor straight away for an admin when there is no description', () => {
    const { container } = renderDescription({ canEdit: true, group: { id: '1', slug: 'group', description: '' } })

    expect(container.querySelector('.ProseMirror')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  })
})

describe('GroupDescription when a save fails', () => {
  function StoredGroupDescription () {
    const group = useSelector(state => getGroupForSlug(state, 'group'))
    return <GroupDescription group={group} canEdit />
  }

  it.each([['an existing', '<p>Old text</p>'], ['a new', '']])('keeps what was typed in %s description', async (_, description) => {
    let attempts = 0
    mockGraphqlServer.use(graphql.operation(({ query }) => {
      if (!query.includes('updateGroupSettings')) return undefined
      attempts++
      return HttpResponse.json({ data: { updateGroupSettings: null }, errors: [{ message: 'nope' }] })
    }))
    const session = orm.mutableSession(orm.getEmptyState())
    session.Me.create({ id: 'user-1' })
    session.Group.create({ id: '1', name: 'Group', slug: 'group', description })
    const { container } = render(<StoredGroupDescription />, { wrapper: AllTheProviders({ orm: session.state }) })

    if (description) fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const { editor } = container.querySelector('.ProseMirror')
    await waitFor(() => expect(editor.isInitialized).toBe(true))
    act(() => { editor.commands.setContent('<p>New text</p>', true) })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(attempts).toBe(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled())
    expect(container.querySelector('.ProseMirror')).toHaveTextContent('New text')
  })
})

describe('descriptionHasContent', () => {
  it('is false for empty editor output and true for text or media', () => {
    expect(descriptionHasContent('')).toBe(false)
    expect(descriptionHasContent('<p></p>')).toBe(false)
    expect(descriptionHasContent('<p>&nbsp;</p>')).toBe(false)
    expect(descriptionHasContent('<p>Hi</p>')).toBe(true)
    expect(descriptionHasContent('<img src="https://example.org/a.png"/>')).toBe(true)
  })
})
