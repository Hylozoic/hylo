import React from 'react'
import orm from 'store/models'
import { AllTheProviders, render, screen } from 'util/testing/reactTestingLibraryExtended'
import { SpaceGroupSlugContext } from 'contexts/SpaceGroupContext'
import CreateMenu from './CreateMenu'

// A parent group, and a space in it; the space has no Hylo Pro of its own
function stateWith ({ parentHasRooms }) {
  const session = orm.mutableSession(orm.getEmptyState())
  session.Group.create({ id: '10', slug: 'parent-group', name: 'Parent', type: null, proState: 'active', proFeatures: { liveAudioVideo: parentHasRooms } })
  session.Group.create({ id: '11', slug: 'parent-group-garden', name: 'Garden', type: 'space', parentId: '10', proState: 'none', proFeatures: { liveAudioVideo: false } })
  return { orm: session.state }
}

function renderIn (slug, state) {
  return render(
    <SpaceGroupSlugContext.Provider value={slug}>
      <CreateMenu />
    </SpaceGroupSlugContext.Provider>,
    {},
    AllTheProviders(state)
  )
}

describe('CreateMenu', () => {
  it('offers a live room in a space when the parent group\'s plan has live rooms', () => {
    renderIn('parent-group-garden', stateWith({ parentHasRooms: true }))
    expect(screen.getByText('live_room')).toBeInTheDocument()
  })

  it('offers no live room in a space when the parent group\'s plan leaves them out', () => {
    renderIn('parent-group-garden', stateWith({ parentHasRooms: false }))
    expect(screen.queryByText('live_room')).not.toBeInTheDocument()
    expect(screen.getByText('discussion')).toBeInTheDocument()
  })

  it('goes by the group\'s own plan outside a space', () => {
    renderIn('parent-group', stateWith({ parentHasRooms: true }))
    expect(screen.getByText('live_room')).toBeInTheDocument()
  })
})
