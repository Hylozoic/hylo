/**
 * Turns project off as an accepted post type for the groups and spaces whose
 * Projects view was removed by 20261208000000_remove_stale_projects_views.
 * A null list accepts every type, so it is written out without project.
 * `down` adds project back to all of them, even where it was already off.
 */

const ALL_TYPES_BUT_PROJECT = ['discussion', 'event', 'resource', 'task', 'proposal', 'request', 'offer']

exports.up = async function (knex) {
  await knex.raw(`
    UPDATE groups g SET accepted_post_types = COALESCE(g.accepted_post_types, ?::jsonb) - 'project'
    WHERE g.id IN (SELECT group_id FROM group_views_removed_projects)
      AND NOT EXISTS (SELECT 1 FROM group_views v WHERE v.group_id = g.id AND v.type = 'projects')
  `, [JSON.stringify(ALL_TYPES_BUT_PROJECT)])
}

exports.down = async function (knex) {
  await knex.raw(`
    UPDATE groups SET accepted_post_types = accepted_post_types || '["project"]'
    WHERE id IN (SELECT group_id FROM group_views_removed_projects)
      AND NOT accepted_post_types @> '["project"]'
  `)
}
