import { locationCenter, shapeCenter, shapeIntersectsBox } from './geo'

describe('locationCenter', () => {
  it('returns lat/lng from a GraphQL locationObject', () => {
    expect(locationCenter({
      center: { lat: 37.8044, lng: -122.2712 }
    })).toEqual({ lat: 37.8044, lng: -122.2712 })
  })

  it('returns null when center is missing', () => {
    expect(locationCenter(null)).toBe(null)
    expect(locationCenter({})).toBe(null)
  })
})

describe('shapeCenter', () => {
  const polygon = {
    type: 'Polygon',
    coordinates: [[
      [-121.498, 38.535],
      [-121.448, 38.535],
      [-121.448, 38.562],
      [-121.498, 38.562],
      [-121.498, 38.535]
    ]]
  }

  it('returns the center of a polygon boundary', () => {
    const center = shapeCenter(polygon)
    expect(center.lng).toBeCloseTo(-121.473, 3)
    expect(center.lat).toBeCloseTo(38.5485, 3)
  })

  it('accepts a JSON string', () => {
    expect(shapeCenter(JSON.stringify(polygon)).lat).toBeCloseTo(38.5485, 3)
  })

  it('returns null when there is no boundary', () => {
    expect(shapeCenter(null)).toBe(null)
    expect(shapeCenter('')).toBe(null)
    expect(shapeCenter({})).toBe(null)
    expect(shapeCenter('not json')).toBe(null)
  })

  it('returns the center of a multipolygon boundary', () => {
    const center = shapeCenter({
      type: 'MultiPolygon',
      coordinates: [polygon.coordinates, [[
        [-121.2, 38.7],
        [-121.1, 38.7],
        [-121.1, 38.8],
        [-121.2, 38.8],
        [-121.2, 38.7]
      ]]]
    })
    expect(center.lng).toBeGreaterThan(-121.5)
    expect(center.lng).toBeLessThan(-121.1)
    expect(center.lat).toBeGreaterThan(38.5)
  })
})

describe('shapeIntersectsBox', () => {
  const box = [-121.5, 38.5, -121.4, 38.6]

  it('matches a polygon vertex inside the box', () => {
    expect(shapeIntersectsBox({
      type: 'Polygon',
      coordinates: [[
        [-121.45, 38.55],
        [-121.44, 38.55],
        [-121.44, 38.56],
        [-121.45, 38.55]
      ]]
    }, box)).toBe(true)
  })

  it('matches a later polygon in a multipolygon', () => {
    expect(shapeIntersectsBox({
      type: 'MultiPolygon',
      coordinates: [
        [[[-70, 40], [-69, 40], [-69, 41], [-70, 40]]],
        [[[-121.45, 38.55], [-121.44, 38.55], [-121.44, 38.56], [-121.45, 38.55]]]
      ]
    }, box)).toBe(true)
  })

  it('returns false when every vertex is outside the box', () => {
    expect(shapeIntersectsBox({
      type: 'Polygon',
      coordinates: [[[-70, 40], [-69, 40], [-69, 41], [-70, 40]]]
    }, box)).toBe(false)
  })
})
