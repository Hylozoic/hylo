/**
 * Removes the Projects view from groups and spaces that have no active project
 * posts. New projects can't be created any more (tasks replace them), so those
 * views can only ever be empty. A Projects view stays where the group still has a
 * project post, and where it is the home view (order 0), because removing that
 * would change where the group opens.
 *
 * Every removed row is kept in group_views_removed_projects, so `down` can put
 * it back. Deleting a view also deletes its group_views_users (badge) rows and
 * pins through the existing cascades; `down` doesn't restore those.
 *
 * The views after a removed one move up one place, so the menu has no gap, and
 * groups.menu_view_count is recounted. `down` puts each removed view back at its
 * old place, moving the views from there on down one place, in order of the old
 * places, so a group that lost more than one view gets each back where it was. If
 * a group's menu was reordered in the meantime, the other views keep their new
 * order around the restored view.
 */

const BACKUP = 'group_views_removed_projects'

exports.up = async function (knex) {
  await knex.raw(`CREATE TABLE IF NOT EXISTS ${BACKUP} AS SELECT * FROM group_views WHERE false`)

  // Only this run's removals: a second run finds nothing to remove and changes nothing
  await knex.raw('DROP TABLE IF EXISTS pg_temp.stale_projects_views')
  await knex.raw(`
    CREATE TEMPORARY TABLE stale_projects_views AS
    SELECT gv.* FROM group_views gv
    WHERE gv.type = 'projects'
      AND gv."order" IS DISTINCT FROM 0
      AND NOT EXISTS (
        SELECT 1 FROM groups_posts gp JOIN posts p ON p.id = gp.post_id
        WHERE gp.group_id = gv.group_id AND p.type = 'project' AND p.active
      )
  `)

  await knex.raw(`INSERT INTO ${BACKUP} SELECT * FROM stale_projects_views`)
  await knex.raw('DELETE FROM group_views WHERE id IN (SELECT id FROM stale_projects_views)')

  // Close the gaps: each remaining view moves up one place per removed view before it
  await knex.raw(`
    UPDATE group_views gv SET "order" = gv."order" - s.removed_before
    FROM (
      SELECT v.id, count(*) AS removed_before
      FROM group_views v
      JOIN stale_projects_views r ON r.group_id = v.group_id AND r."order" < v."order"
      WHERE v."order" IS NOT NULL
      GROUP BY v.id
    ) s
    WHERE gv.id = s.id
  `)

  await recountMenuViews(knex, 'SELECT DISTINCT group_id FROM stale_projects_views')
  await knex.raw('DROP TABLE stale_projects_views')
}

exports.down = async function (knex) {
  const { rows: [{ exists }] } = await knex.raw('SELECT to_regclass(?) IS NOT NULL AS exists', [BACKUP])
  if (!exists) return

  const { rows: columnRows } = await knex.raw(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = ?
    ORDER BY ordinal_position
  `, [BACKUP])
  const columns = columnRows.map(c => `"${c.column_name}"`).join(', ')

  // Rows still to put back (a view that is somehow back already is left alone),
  // in groups that still exist
  const pending = `
    SELECT b.* FROM ${BACKUP} b
    WHERE NOT EXISTS (SELECT 1 FROM group_views x WHERE x.id = b.id)
      AND EXISTS (SELECT 1 FROM groups g WHERE g.id = b.group_id)
  `

  // Menu views go back one per group at a time, lowest old place first, so each
  // lands at its old place among the views already there
  for (;;) {
    const { rowCount } = await knex.raw(`
      WITH next AS (
        SELECT DISTINCT ON (group_id) * FROM (${pending}) p
        WHERE "order" IS NOT NULL
        ORDER BY group_id, "order", id
      ), shifted AS (
        UPDATE group_views gv SET "order" = gv."order" + 1
        FROM next
        WHERE gv.group_id = next.group_id AND gv."order" >= next."order"
      )
      INSERT INTO group_views (${columns}) SELECT ${columns} FROM next
    `)
    if (!rowCount) break
  }

  // Views that weren't on the menu
  await knex.raw(`INSERT INTO group_views (${columns}) SELECT ${columns} FROM (${pending}) p`)

  await recountMenuViews(knex, `SELECT DISTINCT group_id FROM ${BACKUP}`)
  await knex.raw(`DROP TABLE ${BACKUP}`)
}

function recountMenuViews (knex, groupIdsQuery) {
  return knex.raw(`
    UPDATE groups g SET menu_view_count = (
      SELECT count(*) FROM group_views v WHERE v.group_id = g.id AND v."order" IS NOT NULL
    )
    WHERE g.id IN (${groupIdsQuery})
  `)
}
