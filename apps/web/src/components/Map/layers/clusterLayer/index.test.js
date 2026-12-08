import mapSpriteData from './mapIconAtlas'
import { buildClusterLayerData, markerSprite } from './index'

describe('buildClusterLayerData', () => {
  it('includes posts that have a location center', () => {
    const data = buildClusterLayerData({
      posts: [
        { id: 1, type: 'request', title: 'Has a place', locationObject: { center: { lat: 37.7, lng: -122.4 } } },
        { id: 2, type: 'offer', title: 'No place', locationObject: null }
      ],
      members: []
    })
    expect(data).toEqual([
      expect.objectContaining({ id: 1, type: 'request', coordinates: [-122.4, 37.7] })
    ])
  })

  it('appends newly fetched located posts', () => {
    const first = buildClusterLayerData({
      posts: [
        { id: 1, type: 'request', title: 'Near', locationObject: { center: { lat: 37.7, lng: -122.4 } } }
      ],
      members: []
    })
    const afterZoomOut = buildClusterLayerData({
      posts: [
        { id: 1, type: 'request', title: 'Near', locationObject: { center: { lat: 37.7, lng: -122.4 } } },
        { id: 9, type: 'offer', title: 'Far', locationObject: { center: { lat: 38.1, lng: -122.0 } } }
      ],
      members: []
    })
    expect(first).toHaveLength(1)
    expect(afterZoomOut).toHaveLength(2)
    expect(afterZoomOut.map(d => d.id)).toEqual([1, 9])
  })
})

describe('markerSprite', () => {
  it('gives a task the orange project marker, alone or in a cluster', () => {
    expect(markerSprite(['task'])).toBe('project.png')
    expect(markerSprite(['project'])).toBe('project.png')
    expect(markerSprite(['task', 'project', 'task'], { cluster: true })).toBe('projects.png')
    expect(markerSprite(['discussion', 'task', 'event'], { cluster: true })).toBe('events-projects-discussions.png')
  })

  it('gives a proposal the discussion marker', () => {
    expect(markerSprite(['proposal'])).toBe('discussion.png')
    expect(markerSprite(['proposal', 'offer'], { cluster: true })).toBe('offers-discussions.png')
  })

  it('only names sprites that are in the atlas', () => {
    const types = ['discussion', 'event', 'member', 'offer', 'project', 'proposal', 'request', 'resource', 'task']
    types.forEach(type => expect(mapSpriteData[markerSprite([type])]).toBeDefined())
    expect(mapSpriteData[markerSprite(['task', 'request', 'member'], { cluster: true })]).toBeDefined()
  })
})
