import React from 'react'
import { AllTheProviders, fireEvent, render, screen } from 'util/testing/reactTestingLibraryExtended'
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

describe('descriptionHasContent', () => {
  it('is false for empty editor output and true for text or media', () => {
    expect(descriptionHasContent('')).toBe(false)
    expect(descriptionHasContent('<p></p>')).toBe(false)
    expect(descriptionHasContent('<p>&nbsp;</p>')).toBe(false)
    expect(descriptionHasContent('<p>Hi</p>')).toBe(true)
    expect(descriptionHasContent('<img src="https://example.org/a.png"/>')).toBe(true)
  })
})
