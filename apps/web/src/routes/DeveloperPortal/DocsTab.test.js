import React from 'react'
import { fireEvent, render, screen } from 'util/testing/reactTestingLibraryExtended'
import DocsTab from './DocsTab'

const schemaUrl = 'https://github.com/Hylozoic/hylo/blob/dev/apps/backend/api/graphql/schema.graphql'

describe('DocsTab', () => {
  it('shows the GraphQL endpoint, examples, and a link to the schema', async () => {
    Object.assign(navigator, { clipboard: { writeText: jest.fn().mockResolvedValue() } })
    render(<DocsTab />)
    const endpoint = `${window.location.origin}/noo/graphql`
    expect(screen.getByText(endpoint)).toHaveClass('text-foreground')
    expect(screen.getByRole('heading', { name: 'Sign in with Hylo' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Query a group' })).toBeInTheDocument()
    expect(screen.getByText(/createPost/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'schema.graphql' })).toHaveAttribute('href', schemaUrl)
    expect(screen.getByRole('link', { name: 'Authorized apps' })).toHaveAttribute('href', '/my/authorized-apps')

    fireEvent.click(screen.getByRole('button', { name: 'Copy GraphQL endpoint' }))
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/noo/graphql`)
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
  })
})
