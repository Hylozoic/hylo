/**
 * A column on a group's (or space's) Tasks board. The name is free text; the category
 * (todo / active / done) says whether a task in it is complete: moving a task into a done
 * column sets the post's fulfilled_at, moving it out clears it. todo vs active only matters
 * on this board.
 */
module.exports = bookshelf.Model.extend({
  tableName: 'task_statuses',
  requireFetch: false,
  hasTimestamps: true,

  group: function () {
    return this.belongsTo(Group)
  }
}, {
  Category: {
    TODO: 'todo',
    ACTIVE: 'active',
    DONE: 'done'
  },

  CATEGORIES: ['todo', 'active', 'done'],

  DEFAULTS: [
    { name: 'To do', category: 'todo' },
    { name: 'In progress', category: 'active' },
    { name: 'Complete', category: 'done' }
  ],

  find: function (id, opts) {
    if (!id) return Promise.resolve(null)
    return TaskStatus.where({ id }).fetch(opts)
  },

  /** A group's columns in board order. */
  forGroup: function (groupId, { transacting } = {}) {
    return TaskStatus.query(q => {
      q.where('group_id', groupId)
      q.orderBy('order', 'asc').orderBy('id', 'asc')
    }).fetchAll({ transacting }).then(result => result.models)
  },

  /**
   * A group's columns, creating the default ones when it has none.
   * Takes a per-group advisory lock so two requests can't both seed the defaults.
   */
  ensureForGroup: async function (groupId, { transacting } = {}) {
    const existing = await TaskStatus.forGroup(groupId, { transacting })
    if (existing.length > 0) return existing

    const seed = async trx => {
      await trx.raw('select pg_advisory_xact_lock(hashtext(?), ?)', ['task_statuses', Number(groupId)])
      const current = await TaskStatus.forGroup(groupId, { transacting: trx })
      if (current.length > 0) return current
      for (let i = 0; i < TaskStatus.DEFAULTS.length; i++) {
        await TaskStatus.forge({ group_id: groupId, order: i, ...TaskStatus.DEFAULTS[i] }).save(null, { transacting: trx })
      }
      return TaskStatus.forGroup(groupId, { transacting: trx })
    }

    return transacting ? seed(transacting) : bookshelf.knex.transaction(seed)
  },

  /**
   * Narrows a posts query to the active tasks in one column, in board order.
   * Uses subqueries rather than joins so it composes with the post visibility filter.
   * search keeps the tasks whose title, details or creator's name contain it, as the stream's search does.
   */
  tasksQuery: function (q, statusId, { assigneeId, ordered = true, search } = {}) {
    q.where('posts.active', true)
    q.whereIn('posts.id', bookshelf.knex('groups_posts').where('task_status_id', statusId).select('post_id'))
    if (assigneeId) {
      q.whereIn('posts.id', bookshelf.knex('posts_users')
        .where({ user_id: assigneeId, active: true })
        .whereNotNull('project_role_id')
        .select('post_id'))
    }
    const term = search && String(search).trim()
    if (term) {
      const pattern = `%${term.replace(/[%_\\]/g, '\\$&')}%`
      q.where(function () {
        this.where('posts.name', 'ilike', pattern)
          .orWhere('posts.description', 'ilike', pattern)
          .orWhereIn('posts.user_id', bookshelf.knex('users').where('name', 'ilike', pattern).select('id'))
      })
    }
    if (ordered) {
      q.orderByRaw('(select gp.task_position from groups_posts gp where gp.post_id = posts.id and gp.task_status_id = ?) asc nulls last', [statusId])
      q.orderBy('posts.id', 'asc')
    }
  },

  /** The first column of a category, or null when the board has none. */
  firstOfCategory: function (statuses, category) {
    return statuses.find(s => s.get('category') === category) || null
  }
})
