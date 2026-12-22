import React from 'react'
import { graphql, HttpResponse } from 'msw'
import orm from 'store/models'
import mockGraphqlServer from 'util/testing/mockGraphqlServer'
import { AllTheProviders, fireEvent, render, screen, waitFor } from 'util/testing/reactTestingLibraryExtended'
import GroupAboutView from './GroupAboutView'

jest.mock('routes/Members', () => () => null)
jest.mock('routes/Groups', () => () => null)
jest.mock('routes/Moderation', () => () => null)
jest.mock('routes/AuthLayoutRouter/components/ContextMenu/MenuRowBackground', () => () => null)
jest.mock('routes/AuthLayoutRouter/components/ContextMenu/SpaceSettingsModal', () => () => null)

function stateWithMemberships ({ spaceNavOrder = null, withSpaceMembership = true } = {}) {
  const session = orm.mutableSession(orm.getEmptyState())
  const me = session.Me.create({ id: 'user-1' })
  session.Person.create({ id: me.id, name: 'Test User' })
  const parent = session.Group.create({ id: 'parent-id', name: 'Parent', slug: 'parent' })
  const space = session.Group.create({
    id: 'space-id',
    name: 'Space',
    slug: 'parent-space',
    type: 'space',
    parentId: parent.id,
    memberCount: 3
  })
  session.Membership.create({ id: 'parent-membership-id', group: parent.id, person: me.id, navOrder: null })
  if (withSpaceMembership) {
    session.Membership.create({ id: 'membership-id', group: space.id, person: me.id, navOrder: spaceNavOrder })
  }
  return { orm: session.state, parent: session.Group.withId(parent.id), space: session.Group.withId(space.id) }
}

function mockNavOrderMutation () {
  mockGraphqlServer.use(
    graphql.mutation('UpdateMembershipNavOrder', ({ variables }) => HttpResponse.json({
      data: {
        updateMembership: {
          id: 'membership-id',
          navOrder: variables.navOrder,
          group: { id: 'space-id' }
        }
      }
    })),
    graphql.query('FetchGroupRelationships', () => HttpResponse.json({ data: { group: null } }))
  )
}

describe('GroupAboutView global nav pin', () => {
  it('lets a space member pin and unpin the space from the bottom of the About page', async () => {
    mockNavOrderMutation()
    const state = stateWithMemberships()
    render(
      <GroupAboutView group={state.space} parentGroup={state.parent} isSpace />,
      { wrapper: AllTheProviders({ orm: state.orm }, ['/groups/parent/spaces/space/about']) }
    )

    const pinButton = screen.getByRole('button', { name: 'Pin space to global navigation' })
    expect(pinButton).toHaveAttribute('aria-pressed', 'false')
    // Shares the bottom row with Leave Space, below the About cards
    expect(pinButton.parentElement).toContainElement(screen.getByRole('button', { name: 'Leave Space' }))

    fireEvent.click(pinButton)
    const unpinButton = await screen.findByRole('button', { name: 'Unpin space from global navigation' })
    await waitFor(() => expect(unpinButton).toHaveAttribute('aria-pressed', 'true'))

    fireEvent.click(unpinButton)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Pin space to global navigation' })).toHaveAttribute('aria-pressed', 'false')
    })
  })

  it('shows unpin for a space that is already pinned', () => {
    const state = stateWithMemberships({ spaceNavOrder: 0 })
    render(
      <GroupAboutView group={state.space} parentGroup={state.parent} isSpace />,
      { wrapper: AllTheProviders({ orm: state.orm }, ['/groups/parent/spaces/space/about']) }
    )

    expect(screen.getByRole('button', { name: 'Unpin space from global navigation' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('does not show the pin control without a space membership', () => {
    const state = stateWithMemberships({ withSpaceMembership: false })
    render(
      <GroupAboutView group={state.space} parentGroup={state.parent} isSpace />,
      { wrapper: AllTheProviders({ orm: state.orm }, ['/groups/parent/spaces/space/about']) }
    )

    expect(screen.queryByTestId('space-global-nav-pin')).not.toBeInTheDocument()
  })

  it('does not show the space pin control on a group About page', () => {
    mockNavOrderMutation()
    const state = stateWithMemberships()
    render(
      <GroupAboutView group={state.parent} />,
      { wrapper: AllTheProviders({ orm: state.orm }, ['/groups/parent/about']) }
    )

    expect(screen.getByRole('button', { name: 'Leave Parent' })).toBeInTheDocument()
    expect(screen.queryByTestId('space-global-nav-pin')).not.toBeInTheDocument()
  })
})

describe('GroupAboutView description and purpose', () => {
  function renderAbout (attrs) {
    const session = orm.mutableSession(orm.getEmptyState())
    session.Me.create({ id: 'user-1' })
    session.Group.create({ id: 'group-id', name: 'Group', slug: 'group', ...attrs })
    mockGraphqlServer.use(
      graphql.query('FetchGroupRelationships', () => HttpResponse.json({ data: { group: null } }))
    )
    const { container } = render(
      <GroupAboutView group={session.Group.withId('group-id')} />,
      { wrapper: AllTheProviders({ orm: session.state }, ['/groups/group/about']) }
    )
    return container
  }

  function card (container, title) {
    return [...container.querySelectorAll('section')].find(section => section.querySelector('h2')?.textContent === title)
  }

  it('keeps the paragraphs and line breaks of a plain-text description', () => {
    const container = renderAbout({
      description: 'First paragraph.\n\nSecond paragraph,\nwith a line of its own.'
    })

    const paragraphs = card(container, 'Description').querySelectorAll('p')
    expect(paragraphs).toHaveLength(2)
    expect(paragraphs[0]).toHaveTextContent('First paragraph.')
    expect(paragraphs[1].innerHTML).toMatch(/^Second paragraph,<br>\s*with a line of its own\.$/)
  })

  it('keeps the line breaks of the purpose', () => {
    const container = renderAbout({ purpose: 'Grow the coalition.\nWelcome new members.' })

    const purpose = card(container, 'Purpose')
    expect(purpose.querySelector('p').innerHTML).toMatch(/^Grow the coalition\.<br>\s*Welcome new members\.$/)
  })

  it('still renders links and strips unsafe HTML', () => {
    const container = renderAbout({
      description: 'Visit https://hylo.com\n\n<img src="x" onerror="alert(1)"><script>alert(2)</script>'
    })

    const description = card(container, 'Description')
    expect(description.querySelector('a[href="https://hylo.com"]')).toBeInTheDocument()
    expect(description.querySelector('script')).not.toBeInTheDocument()
    expect(description.querySelector('[onerror]')).not.toBeInTheDocument()
  })
})
