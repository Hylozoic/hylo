import { get } from 'lodash'
import { countTotal } from '../../../lib/util/knex'
import { filterAndSortPosts } from './util'

export default function forPosts (opts) {
  return Post.query(qb => {
    qb.distinct()
    qb.limit(opts.limit || 20)
    qb.offset(opts.offset)
    qb.where({ 'posts.active': true })

    // Only find posts by active users
    qb.join('users', 'posts.user_id', '=', 'users.id')
    qb.where('users.active', true)

    // this counts total rows matching the criteria, disregarding limit,
    // which is useful for pagination
    countTotal(qb, 'posts', opts.totalColumnName)

    if (opts.users) { // alias createdBy
      qb.whereIn('posts.user_id', opts.users)
    }

    if (opts.excludeUsers) {
      qb.whereNotIn('posts.user_id', opts.excludeUsers)
    }

    if (opts.type === Post.Type.THREAD || opts.follower) {
      qb.join('posts_users as post_followers', 'post_followers.post_id', '=', 'posts.id')
      qb.where('post_followers.active', true)
      qb.where('post_followers.following', true)
      if (opts.type === Post.Type.THREAD) {
        qb.where('post_followers.user_id', opts.follower)
      } else if (opts.follower) {
        qb.where('post_followers.user_id', opts.follower)
        qb.whereRaw('(posts.user_id != ? or posts.user_id is null)', opts.follower)
      }
    }

    if (opts.type === 'event' && opts.filter === 'future') {
      qb.whereRaw('(posts.start_time > now())')
    }

    if ((opts.type === 'task' || opts.type === 'project') && opts.filter === 'mine') {
      qb.joinRaw(
        'left join posts_users as project_posts_users on posts.id = project_posts_users.post_id ' +
        'and project_posts_users.user_id = ? and project_posts_users.active = true ' +
        'and (project_posts_users.following = true or project_posts_users.project_role_id is not null)',
        [opts.currentUserId]
      )
      qb.where(function () {
        this.where('posts.user_id', opts.currentUserId)
          .orWhereNotNull('project_posts_users.id')
      })
    }

    if (opts.start_time && opts.end_time) {
      qb.whereRaw('((posts.created_at between ? and ?) or (posts.updated_at between ? and ?))',
        [opts.start_time, opts.end_time, opts.start_time, opts.end_time])
    }

    if (opts.announcementsOnly) {
      qb.where('announcement', true)
    }

    if (opts.visibility) {
      qb.whereIn('visibility', opts.visibility)
    }

    if (opts.onlyPublic) {
      // The Commons stream and map list only public posts in the Commons. A post
      // made public outside it is open to anyone with its link, but not listed here
      qb.where('is_public', opts.onlyPublic)
      qb.whereIn('posts.id', Group.selectPublicPostIdsInCommons())
    }

    if (opts.interactedWithBy) {
      const subquery = bookshelf.knex.select('entity_id').from('reactions').whereIn('reactions.user_id', opts.interactedWithBy).where('reactions.entity_type', 'comment')
      // All reactions by specificed users that are on comments

      qb.join('comments', 'comments.post_id', '=', 'posts.id')
      qb.joinRaw('join reactions on reactions.entity_id = posts.id AND reactions.entity_type = \'post\'')
      qb.whereIn('comments.user_id', opts.interactedWithBy)
      qb.orWhereIn('reactions.user_id', opts.interactedWithBy)
      qb.orWhereIn('comments.id', subquery)
    }

    if (opts.mentionsOf) {
      // Mentioned in the post itself or in one of its comments. A post can have several of these
      // activities (one per comment), so test for existence rather than joining, which would
      // repeat the post and inflate the total.
      qb.whereExists(function () {
        this.select(bookshelf.knex.raw('1'))
          .from('activities')
          .leftJoin('comments as mention_comments', 'mention_comments.id', 'activities.comment_id')
          .whereRaw('activities.post_id = posts.id')
          .whereIn('activities.reader_id', opts.mentionsOf)
          .whereRaw("activities.meta->'reasons' \\?| array['mention', 'commentMention']")
          // A deleted comment no longer mentions anyone
          .whereRaw('(activities.comment_id is null or mention_comments.active = true)')
      })
    }

    // Filter by RSVP response for events
    if (opts.rsvpResponse) {
      qb.join('event_invitations', function () {
        this.on('event_invitations.event_id', '=', 'posts.id')
          .andOn('event_invitations.user_id', '=', bookshelf.knex.raw('?', [opts.currentUserId]))
      })
      if (opts.rsvpResponse === 'yes+interested') {
        qb.whereIn('event_invitations.response', ['yes', 'interested'])
      } else {
        qb.where('event_invitations.response', opts.rsvpResponse)
      }
    }

    filterAndSortPosts(Object.assign({}, opts, {
      search: opts.term,
      sortBy: opts.sort
    }), qb)

    if (opts.omit) {
      qb.whereNotIn('posts.id', opts.omit)
    }

    if (opts.onlyMyGroups) {
      const selectIdsForMember = Group.selectIdsForMember(opts.currentUserId)
      qb.whereIn('groups_posts.group_id', selectIdsForMember)
    }

    if (opts.groupIds) {
      qb.whereIn('groups_posts.group_id', opts.groupIds)
    }

    if (opts.groupSlugs && opts.groupSlugs.length > 0) {
      // Make sure groups_posts is joined before we try to join groups on it
      qb.join('groups_posts', 'groups_posts.post_id', '=', 'posts.id')
      qb.queryContext({ alreadyJoinedGroupPosts: true }) // Track this so we don't double join in filters.js
      qb.join('groups', 'groups_posts.group_id', '=', 'groups.id')
      qb.whereIn('groups.slug', opts.groupSlugs)
    }

    if (get(opts.groupIds, 'length') !== 1) {
      // Hide Axolotl welcome posts in multi-group / network streams, but keep
      // system notice posts (chat activity blocks) which are also Axolotl-authored
      qb.where(q => {
        q.where('posts.user_id', '!=', User.AXOLOTL_ID)
          .orWhereIn('posts.type', Post.NOTICE_TYPES)
      })
    }

    if (opts.parent_post_id) {
      qb.where('parent_post_id', opts.parent_post_id)
      qb.where('is_project_request', false)
    }

    if (!opts.parent_post_id && !opts.includeChildren) {
      qb.where('parent_post_id', null)
    }
  })
}
