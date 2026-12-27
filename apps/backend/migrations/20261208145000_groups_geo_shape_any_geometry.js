/**
 * Group boundaries are pasted GeoJSON, often a FeatureCollection of town polygons.
 * geometry(Polygon) rejects anything that is not a single polygon.
 */

exports.up = function (knex) {
  return knex.raw('ALTER TABLE groups ALTER COLUMN geo_shape TYPE geometry(Geometry, 4326) USING geo_shape::geometry(Geometry, 4326)')
}

exports.down = function (knex) {
  return knex.raw('ALTER TABLE groups ALTER COLUMN geo_shape TYPE geometry(Polygon, 4326) USING ST_GeometryN(ST_CollectionExtract(geo_shape, 3), 1)::geometry(Polygon, 4326)')
}
