import centroid from '@turf/centroid'
import WebMercatorViewport from '@math.gl/web-mercator'

/**
 * Lat/lng from a Location model or a raw GraphQL locationObject.
 */
export function locationCenter (locationObject) {
  const center = locationObject?.center || locationObject?.ref?.center
  if (!center) return null
  const lat = parseFloat(center.lat)
  const lng = parseFloat(center.lng)
  if (Number.isNaN(lat) || Number.isNaN(lng)) return null
  return { lat, lng }
}

/**
 * Center of a group boundary. Used when a group has a geoShape but no location pin.
 * Accepts a GeoJSON geometry, a Feature, or a JSON string of either.
 */
export function shapeCenter (geoShape) {
  if (!geoShape) return null
  let geometry = geoShape
  if (typeof geoShape === 'string') {
    try {
      geometry = JSON.parse(geoShape)
    } catch (e) {
      return null
    }
  }
  const coordinates = geometry?.coordinates || geometry?.geometry?.coordinates
  if (!coordinates) return null
  try {
    const feature = geometry.type ? geometry : { type: 'Polygon', coordinates }
    const [lng, lat] = centroid(feature).geometry.coordinates
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
    return { lat, lng }
  } catch (e) {
    return null
  }
}

/** Positions from a Polygon, MultiPolygon, Feature, or FeatureCollection. */
function shapeVertices (geoShape) {
  if (!geoShape) return []
  let geometry = geoShape
  if (typeof geoShape === 'string') {
    try {
      geometry = JSON.parse(geoShape)
    } catch (e) {
      return []
    }
  }
  if (geometry.type === 'Feature') return shapeVertices(geometry.geometry)
  if (geometry.type === 'FeatureCollection') {
    return (geometry.features || []).flatMap(feature => shapeVertices(feature))
  }
  if (geometry.type === 'Polygon') return (geometry.coordinates || []).flat()
  if (geometry.type === 'MultiPolygon') return (geometry.coordinates || []).flat(2)
  return []
}

/** True when any vertex of a boundary lies inside [west, south, east, north]. */
export function shapeIntersectsBox (geoShape, boundingBox) {
  if (!boundingBox) return false
  const [west, south, east, north] = boundingBox
  return shapeVertices(geoShape).some(coord => (
    Array.isArray(coord) &&
    coord[0] >= west && coord[0] <= east &&
    coord[1] >= south && coord[1] <= north
  ))
}

export function locationObjectToViewport (priorViewport, locationObject) {
  const bbox = locationObject.bbox
  if (bbox) {
    const bounds = [[parseFloat(bbox[0].lng), parseFloat(bbox[0].lat)], [parseFloat(bbox[1].lng), parseFloat(bbox[1].lat)]]
    return new WebMercatorViewport(priorViewport).fitBounds(bounds)
  } else {
    return { ...priorViewport, longitude: parseFloat(locationObject.center.lng), latitude: parseFloat(locationObject.center.lat), zoom: 12 }
  }
}
