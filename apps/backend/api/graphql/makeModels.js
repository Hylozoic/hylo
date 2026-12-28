/* global FundingRound ContentAccess Draft GroupView GroupViewUser CollectionPost HyloProSubscription */
import DataLoader from 'dataloader'
import { camelCase, isNil, mapKeys, startCase } from 'lodash/fp'
import pluralize from 'pluralize'
import { GROUP_ASSISTANT_PRO_FEATURE, sanitizeGroupAssistantSettings, TextHelpers } from '@hylo/shared'
import { assistantForMember } from './mutations/group_assistant'
import { agreementsLastUpdatedAt, hiddenAssistantAgreementId } from '../../lib/groupAssistantConsent'
import { messageThreadSearchFilter } from './messageThreadSearch'
import meHasAnyGetters from './meHasAny'
import searchQuerySet from './searchQuerySet'
import { groupSetupChecklist } from './groupSetupChecklist'
import { getPendingEmail } from './mutations/emailChange'
import {
  commentFilter,
  groupFilter,
  groupTopicFilter,
  isGroupVisibleToViewer,
  loadGroupVisibilityContext,
  makeFilterToggle,
  membershipFilter,
  messageFilter,
  personFilter,
  postFilter,
  reactionFilter
} from './filters'
import { LOCATION_DISPLAY_PRECISION } from '../../lib/constants'
import { parseAcceptedPostTypes } from '../models/post/validatePostData'
import { EMAIL_UNDELIVERABLE_SETTING } from '../../lib/email/undeliverable'
import { canEditPost } from '../models/post/postEditPermissions'
import { boardGroupIdsForMember, placementsForPost } from '../models/task/placement'
import { listBlockingSpaces } from '../models/space/convertChatSpaceToDiscussion'
import InvitationService from '../services/InvitationService'
import { liveRoomForPost } from './mutations/live_rooms'
import HyloProService from '../services/HyloProService'
import SupporterService from '../services/SupporterService'
import { orderQualifies } from '../../lib/supporters/status'
import {
  filterAndSortContentAccess,
  filterAndSortPosts,
  filterAndSortUsers
} from '../services/Search/util'
const { createGroupRoleScope, createGroupScope } = require('../../lib/scopes')
const {
  mergeAccessGrantsForPresentation,
  getBuyButtonTextFromOffering
} = require('../../lib/stripeOfferingMetadata')

/** Deprecated GraphQL compat: older mobile clients still query removed common-role fields */
const emptyQuerySet = () => ({ total: 0, hasMore: false, items: [] })

/**
 * groups_posts repeats a post once per group. Collapse to one row so offset
 * pages return new posts. Collection order and saved time live on joined
 * tables, so they have to be grouped too or Postgres rejects the ORDER BY.
 */
function collapseGroupedPostRows (q, { order, sortBy } = {}) {
  q.groupBy('posts.id')
  if (sortBy === 'order') q.groupBy('collections_posts.order')
  if (sortBy === 'saved') q.groupBy('posts_users.saved_at')
  q.orderBy('posts.id', order === 'asc' ? 'asc' : 'desc')
}

/** Deprecated GraphQL compat: old clients queried hasModeratorRole on Membership */
async function membershipHasModeratorRole (membership) {
  const groupId = membership.get('group_id')
  const memberUserId = membership.get('user_id')
  if (!groupId || !memberUserId) return false

  const roleScopeId = await Group.roleScopeId(groupId)
  const role = await GroupRole.where({
    group_id: roleScopeId,
    name: 'Moderator',
    type: 'system',
    active: true
  }).fetch()
  if (!role) return false

  const assignment = await MemberGroupRole.where({
    user_id: memberUserId,
    group_id: roleScopeId,
    group_role_id: role.id,
    active: true
  }).fetch()
  return !!assignment
}

// this defines what subset of attributes and relations in each Bookshelf model
// should be exposed through GraphQL, and what query filters should be applied
// based on the current user's access rights.
//
// keys in the returned object are GraphQL schema type names
//
/** Limit a person's groupRoles to a single group when groupId or slug is provided. Spaces resolve to parent. */
function filterGroupRolesByGroup (relation, { groupId, slug }) {
  if (!groupId && !slug) return relation
  return relation.query(q => {
    if (groupId) {
      q.whereIn('groups_roles.group_id', function () {
        this.select(bookshelf.knex.raw('COALESCE(parent_id, id)'))
          .from('groups')
          .where('id', groupId)
      })
    } else {
      q.whereIn('groups_roles.group_id', Group.query(gq => {
        gq.select(bookshelf.knex.raw('COALESCE(parent_id, id)'))
        gq.where({ slug })
      }).query())
    }
  })
}

/**
 * Subquery of group ids where the user has the Administration responsibility, for use in
 * synchronous relation filters. Mirrors GroupMembership.hasResponsibility: roles live on the
 * role scope group (the parent, for spaces) and the user must be an active member there.
 */
function adminGroupIdsSubquery (userId) {
  return function () {
    this.select('groups.id').from('groups')
      .join('group_memberships_group_roles as gmgr', 'gmgr.group_id', bookshelf.knex.raw('COALESCE(groups.parent_id, groups.id)'))
      .join('group_roles_responsibilities as grr', 'grr.group_role_id', 'gmgr.group_role_id')
      .join('responsibilities as r', 'r.id', 'grr.responsibility_id')
      .join('group_memberships as gm', function () {
        this.on('gm.group_id', 'gmgr.group_id').andOn('gm.user_id', 'gmgr.user_id')
      })
      .where({ 'gmgr.user_id': userId, 'gm.active': true, 'r.title': Responsibility.constants.RESP_ADMINISTRATION })
  }
}

/** Parses posts.notice_data whether Postgres returned an object or a JSON string. */
function parsePostNoticeData (post) {
  const value = post.get('notice_data')
  if (!value) return null
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch (e) {
    return null
  }
}

export default function makeModels (userId, isAdmin) {
  // The ids of a column's tasks this user can see. postFilter joins groups_posts, which gives
  // a task posted to several groups one row per group; selecting ids into a subquery keeps
  // each task once, so the column's paging and tasksTotal count every task a single time.
  const visibleTaskIds = (statusId, { assigneeId, hasDueDate, search }) =>
    postFilter(userId, isAdmin)(Post.query(q => {
      TaskStatus.tasksQuery(q, statusId, { assigneeId, hasDueDate, ordered: false, search })
      q.select('posts.id')
    })).query()

  // Where a task sits on a board (its column) is per board, and only members of the board's
  // group see that board's tasks, as with moving them (mutations/task.js)
  const canSeeBoard = async groupId => {
    if (isAdmin) return true
    return !!userId && GroupMembership.hasActiveMembership(userId, groupId)
  }

  const nonAdminFilter = makeFilterToggle(!isAdmin)

  // cache: false on the loaders below. makeSchema reuses this executable schema
  // across requests, so a cached row would stay stale until the process restarts.
  // One query per All Activity page for every notice's recentPostIds
  const noticeChatPostsLoader = new DataLoader(async (ids) => {
    const posts = await Post.query(q => {
      q.whereIn('posts.id', ids)
      q.where('posts.active', true)
      q.where('posts.type', Post.Type.CHAT)
    }).fetchAll()
    const byId = new Map(posts.models.map(post => [String(post.id), post]))
    return ids.map(id => byId.get(String(id)) || null)
  }, { cache: false, cacheKeyFn: id => String(id) })

  // cache: false — makeSchema reuses this executable schema (and these loaders)
  // across requests. A cached new_post_count after markViewAsRead made the
  // mutation return the old unread count, which the web app treated as still
  // unread and fired markViewAsRead in a loop.
  const groupViewUserLoader = new DataLoader(async (viewIds) => {
    if (!userId) return viewIds.map(() => null)
    const rows = await bookshelf.knex('group_views_users')
      .where({ user_id: userId })
      .whereIn('view_id', viewIds)
      .select('view_id', 'new_post_count', 'last_read_post_id')
    const byView = new Map(rows.map(row => [String(row.view_id), row]))
    return viewIds.map(id => byView.get(String(id)) || null)
  }, { cache: false, cacheKeyFn: id => String(id) })

  const pinnedPostIdsLoader = new DataLoader(async (viewIds) => {
    const rows = await bookshelf.knex('group_view_pins')
      .whereIn('view_id', viewIds)
      .orderBy('pinned_at', 'desc')
      .select('view_id', 'post_id')
    const byView = new Map()
    for (const row of rows) {
      const key = String(row.view_id)
      if (!byView.has(key)) byView.set(key, [])
      byView.get(key).push(row.post_id)
    }
    return viewIds.map(id => byView.get(String(id)) || [])
  }, { cache: false, cacheKeyFn: id => String(id) })

  const blockGroupMemberEnumerationForAnonymous = !userId

  /**
   * Anonymous visitors only reach people through public content (post and comment creators, etc.).
   * They can see who wrote it (id, name, avatar, banner, tagline) but nothing else from the profile.
   * Opted-in public profiles are the exception: bio, links, skills, public group memberships, and public posts stay visible.
   * Contact info stays hidden either way.
   */
  const fieldsReturning = (value, fields) => Object.fromEntries(fields.map(f => [f, () => value]))
  const publicProfileAttribute = column => person =>
    person.get('is_profile_public') ? person.get(column) : null
  // Url of the first profile link, which is the person's website.
  async function firstProfileLinkUrl (person) {
    const links = await person.profileLinks().fetch()
    const first = links && links.models && links.models[0]
    return first ? first.get('url') : null
  }
  const anonymousPersonGetters = {
    ...fieldsReturning(null, ['contactEmail', 'contactPhone', 'lastActiveAt', 'messageThreadId']),
    bio: publicProfileAttribute('bio'),
    url: async person => {
      if (!person.get('is_profile_public')) return null
      return firstProfileLinkUrl(person)
    },

    // Total fields must stay as getters because _loadMany never calls the tap callback,
    // which would leave the standard .Total Promise hanging forever.
    membershipsTotal: async p => {
      if (!p.get('is_profile_public')) return 0
      const fetched = await p.memberships().fetch()
      const items = fetched.models || []
      return items.length
    },
    moderatedGroupMembershipsTotal: async p => {
      if (!p.get('is_profile_public')) return 0
      const fetched = await p.moderatedGroupMemberships().fetch()
      const items = fetched.models || []
      return items.length
    }

    // Relations: NOT overridden here — for public profiles the standard relation resolvers
    // handle them (the post filter already limits to public posts for anonymous viewers).
    // For non-public profiles the personFilter blocks the person query entirely, so these
    // never resolve.  The Post.creator skipModelFilter case is guarded by postFilter.
    //
    // Keep allowPublicProfileRelation for future use as a relation filter:
    //   posts: { querySet: true, filter: allowPublicProfileRelation }
  }

  /**
   * Keep a person relation empty for anonymous viewers unless that person opted into a public profile.
   * Use as a filter in relation definitions, e.g.:
   *   posts: { querySet: true, filter: allowPublicProfileRelation }
   */
  function allowPublicProfileRelation (relation) {
    if (!blockGroupMemberEnumerationForAnonymous) return relation
    const attrs = relation.relatedData && relation.relatedData.parentAttributes
    if (attrs && attrs.is_profile_public) return relation
    return relation.query(q => q.whereRaw('false'))
  }

  /** Returns a relation query that matches no rows (used for public GraphQL without session). */
  function emptyGroupPeopleRelation (relation) {
    return relation.query(q => q.whereRaw('false'))
  }

  /**
   * When public_member_directory is false on the parent group, only active members of that group
   * (plus admins) may load members / stewards / moderators / memberships.
   * Anonymous callers are handled by blockGroupMemberEnumerationForAnonymous above.
   */
  function applyPublicMemberDirectoryGuard (relation) {
    if (blockGroupMemberEnumerationForAnonymous) {
      return emptyGroupPeopleRelation(relation)
    }
    if (!userId || isAdmin) {
      return relation
    }
    const groupId = relation.relatedData.parentId
    return relation.query(q => {
      q.whereRaw(
        `(
          COALESCE((SELECT (g.settings->>'public_member_directory')::boolean FROM groups g WHERE g.id = ?), false) = true
          OR EXISTS (
            SELECT 1 FROM group_memberships gm_priv
            WHERE gm_priv.group_id = ?
              AND gm_priv.user_id = ?
              AND gm_priv.active = true
          )
        )`,
        [groupId, groupId, userId]
      )
    })
  }

  /** Adds the same guard as applyPublicMemberDirectoryGuard inside an existing .query(q => ...) block. */
  function appendPublicMemberDirectoryGuard (q, groupId) {
    if (blockGroupMemberEnumerationForAnonymous) {
      q.whereRaw('false')
      return
    }
    if (userId && !isAdmin) {
      q.whereRaw(
        `(
          COALESCE((SELECT (g.settings->>'public_member_directory')::boolean FROM groups g WHERE g.id = ?), false) = true
          OR EXISTS (
            SELECT 1 FROM group_memberships gm_priv
            WHERE gm_priv.group_id = ?
              AND gm_priv.user_id = ?
              AND gm_priv.active = true
          )
        )`,
        [groupId, groupId, userId]
      )
    }
  }

  // Mirrors Post#followers() (following + active posts_users + active users) for GraphQL totals
  async function postActiveFollowersCount (post) {
    const row = await bookshelf.knex('posts_users')
      .join('users', 'users.id', 'posts_users.user_id')
      .where({
        'posts_users.post_id': post.get('id'),
        'posts_users.following': true,
        'posts_users.active': true,
        'users.active': true
      })
      .count('* as count')
      .first()
    const n = row?.count
    return n != null ? parseInt(String(n), 10) : 0
  }

  return {
    Agreement: {
      model: Agreement,
      isDefaultTypeForTable: true,
      attributes: [
        'id',
        'description',
        'order',
        'title'
      ],
      getters: {
        order: a => a.pivot && a.pivot.get('order')
      }
    },

    CookieConsent: {
      model: CookieConsent,
      attributes: [
        'id',
        'consent_id',
        'user_id',
        'settings',
        'version',
        'updated_at'
      ],
      relations: [
        'user'
      ],
      getters: {
        userId: c => c.get('user_id'),
        consentId: c => c.get('consent_id')
      }
    },

    Me: {
      model: User,
      attributes: [
        'id',
        'avatar_url',
        'banner_url',
        'bio',
        'email',
        'contact_email',
        'contact_phone',
        'created_at',
        'email_validated',
        'hasRegistered',
        'intercomHash',
        'is_profile_public',
        'location',
        'name',
        'new_notification_count',
        'tagline',
        'updated_at'
      ],
      relations: [
        'groups',
        'memberships',
        'posts',
        'locationObject',
        { groupRoles: { querySet: true, filter: filterGroupRolesByGroup } },
        { affiliations: { querySet: true } },
        { profileLinks: { querySet: true } },
        { groupInvitesPending: { querySet: true } },
        {
          joinRequests: {
            querySet: true,
            filter: (relation, { status }) =>
              relation.query(q => {
                if (typeof status !== 'undefined') {
                  q.where('status', status)
                }
              })
          }
        },
        { skills: { querySet: true } },
        { skillsToLearn: { querySet: true } },
        {
          messageThreads: {
            typename: 'MessageThread',
            querySet: true,
            filter: (relation, args) => {
              const result = relation.query(q => {
                if (args.muted) {
                  q.whereNotNull('posts_users.muted_at')
                } else {
                  q.whereNull('posts_users.muted_at')
                }
              })
              return messageThreadSearchFilter(userId)(result, args)
            }
          }
        },
        { tagFollows: { alias: 'topicFollows', querySet: true } },
        { tracksEnrolledIn: { querySet: true } },
        { cookieConsent: { alias: 'cookieConsentPreferences' } }
      ],
      getters: {
        ...meHasAnyGetters(userId),
        blockedUsers: u => u.blockedUsers().fetch(),
        emailUndeliverable: u => !!u.getSetting(EMAIL_UNDELIVERABLE_SETTING),
        hasStripeAccount: u => u.hasStripeAccount(),
        isAdmin: u => isAdmin || false,
        membershipCommonRoles: emptyQuerySet,
        // Never expose null names to clients — they call .split() etc.
        name: p => p.get('name') || '',
        pendingEmail: u => getPendingEmail(u),
        url: firstProfileLinkUrl,
        ...fieldsReturning(null, ['facebookUrl', 'linkedinUrl', 'twitterName']),
        rsvpCalendarUrl: u => u.rsvpCalendarUrl(),
        settings: u => mapKeys(camelCase, u.get('settings'))
      }
    },

    Membership: {
      model: GroupMembership,
      attributes: [
        'created_at',
        'expires_at',
        'group_id',
        'nav_order'
      ],
      relations: [
        { agreements: { querySet: true } },
        { group: { alias: 'group' } },
        { user: { alias: 'person' } },
        { membershipGroupRoles: { querySet: true } },
        { joinQuestionAnswers: { querySet: true } },
        { tagFollows: { alias: 'topicFollows', querySet: true } }
      ],
      getters: {
        settings: m => mapKeys(camelCase, m.get('settings')),
        lastViewedAt: m =>
          m.get('user_id') === userId ? m.getSetting('lastReadAt') : null,
        newPostCount: m =>
          m.get('user_id') === userId ? m.get('new_post_count') : null,
        hasModeratorRole: membershipHasModeratorRole
      },
      filter: nonAdminFilter(membershipFilter(userId))
    },

    MembershipAgreement: {
      model: Agreement,
      attributes: [
        'id',
        'accepted'
      ],
      getters: {
        accepted: a => a.pivot && a.pivot.get('accepted')
      }
    },

    GroupInviteLink: {
      model: GroupInviteLink,
      attributes: [
        'access_code',
        'created_at',
        'grant_access',
        'name',
        'num_joined_users'
      ],
      relations: [
        'creator'
      ],
      getters: {
        url: link => link.get('grant_access')
          ? Frontend.Route.inviteLinkPath(link.get('access_code'))
          : Frontend.Route.viewLinkPath(link.get('access_code')),
        grantedRoles: async link => {
          const ids = link.grantedRoleIds()
          if (ids.length === 0) return []
          return GroupRole.query(q => {
            q.whereIn('id', ids)
            q.where({ active: true })
            q.whereIn('type', [GroupRole.TYPE_SYSTEM, GroupRole.TYPE_CUSTOM])
          }).fetchAll().then(roles => roles.models)
        }
      }
    },

    GroupRole: {
      model: GroupRole,
      attributes: [
        'emoji',
        'description',
        'group_id',
        'name',
        'type',
        'active',
        'createdAt',
        'updatedAt'
      ],
      relations: [
        'group',
        { responsibilities: { querySet: true } }
      ],
      getters: {
        canAccess: gr => {
          if (!gr || !userId) return false
          const requiredScope = createGroupRoleScope(gr.get('id'), gr.get('group_id'))
          return UserScope.canAccess(userId, requiredScope)
        },
        // Active group members holding this role — mirrors the members-page
        // groupRoleId filter (same join table) plus the active-membership check
        membersTotal: gr =>
          bookshelf.knex('group_memberships_group_roles as mgr')
            .join('group_memberships as gm', function () {
              this.on('gm.user_id', 'mgr.user_id').andOn('gm.group_id', 'mgr.group_id')
            })
            .where('mgr.group_role_id', gr.id)
            .where('gm.active', true)
            .countDistinct('mgr.user_id as total')
            .first()
            .then(row => Number(row?.total || 0))
      }
    },

    MembershipGroupRole: {
      model: MemberGroupRole,
      attributes: [
        'id',
        'expires_at',
        'group_id',
        'group_role_id',
        'user_id'
      ],
      relations: [
        'group',
        'groupRole',
        'user'
      ],
      getters: {
        roleId: mcr => mcr.get('group_role_id')
      }
    },

    ModerationAction: {
      model: ModerationAction,
      attributes: [
        'status',
        'text',
        'anonymous',
        'groupId',
        'created_at',
        'updated_at',
        'queue',
        'category',
        'resolved_at'
      ],
      relations: ['post', 'reporter', 'agreements', 'platformAgreements', 'group', 'comment', 'reportedUser', 'resolvedBy'],
      getters: {
        anonymous: ma => ma.get('anonymous') === 'true',
        commentId: ma => ma.get('comment_id'),
        messageThreadId: ma => ma.get('message_thread_id'),
        threadParticipants: ma => ma.threadParticipants()
      },
      fetchMany: ({ first = 20, offset = 0, slug, sortBy, queue, status }) =>
        searchQuerySet('forModerationActions', {
          first, offset, currentUserId: userId, slug, sortBy, queue, status
        })
    },

    Person: {
      model: User,
      attributes: [
        'name',
        'avatar_url',
        'banner_url',
        'bio',
        'is_profile_public',
        'last_active_at',
        'tagline'
      ],
      getters: {
        // When loading via Track.users: enrollment = membership created_at; completion in settings
        completedAt: p => p.pivot && (p.pivot.get('settings') || {}).completedAt,
        // Never expose contact/location to anonymous viewers of public profiles
        contactEmail: p => userId ? p.get('contact_email') : null,
        contactPhone: p => userId ? p.get('contact_phone') : null,
        enrolledAt: p => p.pivot && p.pivot.get('created_at'),
        location: p => (userId || p.get('is_profile_public')) ? p.get('location') : null,
        url: firstProfileLinkUrl,
        ...fieldsReturning(null, ['facebookUrl', 'linkedinUrl', 'twitterName']),
        locationObject: async p => {
          if (!userId && !p.get('is_profile_public')) return null
          await p.load('locationObject')
          return p.relations.locationObject
        },
        // Whether the viewer may start a DM with this person (same rule as the recipient search)
        canMessage: p => userId ? User.canMessage(userId, p.id) : false,
        // Hylo supporter badge: true only when the person opted in and currently qualifies (#1754)
        isSupporter: p => SupporterService.isUserBadgeVisible(p),
        membershipCommonRoles: emptyQuerySet,
        messageThreadId: p => userId ? p.getMessageThreadWith(userId).then(post => post ? post.id : null) : null,
        // Never expose null names to clients — they call .split() etc.
        name: p => p.get('name') || '',
        ...(blockGroupMemberEnumerationForAnonymous && anonymousPersonGetters)
      },
      relations: [
        {
          memberships: {
            filter: relation => {
              // Public profiles only: anonymous viewers see public, non-space groups (membershipFilter).
              const guarded = allowPublicProfileRelation(relation)
              return guarded.query(q => Group.excludeSpaces(q))
            }
          }
        },
        {
          groupJoinQuestionAnswers: {
            querySet: true,
            filter: (relation, args, context, info) => {
              return relation.query(q => {
                const groupId = args.groupId
                  ? [args.groupId]
                  : Group.query(q => {
                    q.select('id')
                    q.where({ slug: args.slug })
                  }).query()
                return q.whereIn('group_join_questions_answers.group_id', groupId)
              })
            }
          }
        },
        'moderatedGroupMemberships', // TODO: still need this?
        // locationObject only via getter above (redacted for anonymous)
        { groupRoles: { querySet: true, filter: filterGroupRolesByGroup } },
        { affiliations: { querySet: true } },
        { profileLinks: { querySet: true, filter: allowPublicProfileRelation } },
        { eventsAttending: { querySet: true } },
        // This fix is required for web and mobile, to avoid action posts showing up in member profiles
        {
          posts: {
            querySet: true,
            filter: (relation, {
              activePostsOnly = false,
              afterTime,
              announcementsOnly,
              beforeTime,
              boundingBox,
              collectionToFilterOut,
              context,
              createdBy,
              cursor,
              filter,
              forCollection,
              groupSlugs,
              hasDueDate,
              interactedWithBy,
              isFulfilled,
              mentionsOf,
              offset,
              order,
              savedBy,
              search,
              sortBy,
              topic,
              topics,
              types
            }) => {
              // Anonymous viewers only get this list for an opted-in public profile.
              // postFilter still limits those posts to ones marked public.
              allowPublicProfileRelation(relation)
              return relation.query(q => {
                filterAndSortPosts({
                  activePostsOnly,
                  afterTime,
                  announcementsOnly,
                  beforeTime,
                  boundingBox,
                  collectionToFilterOut,
                  context,
                  createdBy,
                  cursor,
                  forCollection,
                  groupSlugs,
                  hasDueDate,
                  interactedWithBy,
                  isFulfilled,
                  mentionsOf,
                  offset,
                  order,
                  savedBy,
                  search,
                  sortBy,
                  topic,
                  topics,
                  type: filter,
                  types
                })(q)
                collapseGroupedPostRows(q, { order, sortBy })
              })
            }
          }
        },
        { projects: { querySet: true } },
        {
          comments: {
            querySet: true,
            filter: (relation, { order }) => relation.query(q => {
              q.orderBy('comments.created_at', order === 'asc' ? 'asc' : 'desc')
            })
          }
        },
        { skills: { querySet: true, filter: relation => allowPublicProfileRelation(relation) } },
        { skillsToLearn: { querySet: true, filter: relation => allowPublicProfileRelation(relation) } },
        {
          reactions: {
            querySet: true,
            filter: (relation, { order }) => relation.query(q => {
              q.groupBy('reactions.id')
              q.orderBy('reactions.date_reacted', order === 'asc' ? 'asc' : 'desc')
            })
          }
        }
      ],
      filter: nonAdminFilter(personFilter(userId)),
      isDefaultTypeForTable: true,
      fetchMany: ({ boundingBox, first, order, sortBy, offset, search, autocomplete, groupIds, filter, excludeGroupId, excludeFormerMembers, requireName }) =>
        searchQuerySet('users', {
          boundingBox,
          term: search,
          limit: first,
          offset,
          order,
          type: filter,
          autocomplete,
          groups: groupIds,
          sort: sortBy,
          excludeGroupId,
          excludeFormerMembers,
          requireName
        })
    },

    PlatformAgreement: {
      model: PlatformAgreement,
      attributes: [
        'id',
        'description',
        'text',
        'type'
      ]
    },

    Post: {
      model: Post,
      attributes: [
        'accept_contributions',
        'announcement',
        'anonymous_voting',
        'budget',
        'commentersTotal',
        'commentsTotal',
        'completion_action_settings',
        'completion_action',
        'created_at',
        'donations_link',
        'edited_at',
        'end_time',
        'flagged_groups',
        'fulfilled_at',
        'group_admins_can_edit',
        'is_public',
        'link_preview_featured',
        'location',
        'meeting_link',
        'num_people_completed',
        'project_management_link',
        'proposal_outcome',
        'proposal_status',
        'quorum',
        'reactions_summary',
        'start_time',
        'timezone',
        'type',
        'updated_at',
        'voting_method'
      ],
      getters: {
        canEdit: p => canEditPost(userId, p),
        clickthrough: p => p.clickthroughForUser(userId),
        commenters: (p, { first }) => p.getCommenters(first, userId),
        completedAt: p => p.completedAtForUser(userId),
        completionResponse: p => p.completionResponseForUser(userId),
        details: p => p.details(userId),
        fundingRound: p => p.fundingRounds().fetchOne(),
        isAnonymousVote: p => p.get('anonymous_voting') === 'true',
        isFollowing: async p => {
          if (!userId) return false
          const postUser = await PostUser.find(p.id, userId)
          return !!(postUser && postUser.get('active') && postUser.get('following'))
        },
        localId: p => p.getLocalId(),
        liveRoom: p => liveRoomForPost(p, { userId }),
        myReactions: p => userId ? p.reactionsForUser(userId).fetch() : [],
        myEventResponse: p =>
          userId && p.isEvent()
            ? p.userEventInvitation(userId).then(eventInvitation => eventInvitation ? eventInvitation.get('response') : '')
            : '',
        noticeData: p => parsePostNoticeData(p),
        // Tiny groups_posts lookup, then in-memory visibility (same rules as
        // groupFilter). Avoids the stream out of memory from filter+count(*) per post.
        groups: async (p, _args, context) => {
          const fetched = await p.groups().fetch()
          const models = fetched?.models || []
          // Do not skip for platform admins (HYLO_ADMINS). That
          // listed protected groups on stream cards and post pages.
          if (!userId) {
            return models.filter(g => g.get('visibility') === Group.Visibility.PUBLIC)
          }
          const ctx = context?.groupVisibilityLoader
            ? await context.groupVisibilityLoader.load(userId)
            : await loadGroupVisibilityContext(userId)
          return models.filter(g => isGroupVisibleToViewer(g, ctx, userId))
        },
        noticePosts: async p => {
          try {
            const ids = parsePostNoticeData(p)?.recentPostIds || []
            if (!ids.length) return []
            const posts = await noticeChatPostsLoader.loadMany(ids)
            return posts.filter(Boolean)
          } catch (e) {
            return []
          }
        },
        savedAt: p => p.savedAtForUser(userId),
        // A task's column is per board: show only the boards of groups the viewer belongs to
        taskPlacements: async p => {
          if (!p.isTask()) return []
          const placements = await placementsForPost(p.id)
          if (isAdmin) return placements
          const memberOf = await boardGroupIdsForMember(userId, placements.map(pl => pl.groupId))
          return placements.filter(pl => memberOf.has(pl.groupId))
        },
        tokensAllocated: async p => {
          if (!userId) return null
          const postUser = await PostUser.find(p.get('id'), userId)
          return postUser ? postUser.get('tokens_allocated_to') || 0 : 0
        },
        totalTokensAllocated: async p => {
          const result = await bookshelf.knex('posts_users')
            .where('post_id', p.get('id'))
            .sum('tokens_allocated_to as total')
            .first()
          return result?.total ? parseInt(result.total) : 0
        },
        followersTotal: p => postActiveFollowersCount(p),
        topics: async p => {
          const names = p.tagNames()
          if (!names.length) return []
          const tags = await Tag.query(q => q.whereIn('name', names)).fetchAll()
          const byName = {}
          tags.models.forEach(t => { byName[t.get('name')] = t })
          return names.map(name => byName[name]).filter(Boolean)
        }
      },
      relations: [
        { comments: { querySet: true } },
        {
          completionResponses: {
            querySet: true,
            filter: (relation) => {
              // Admins of a group the post is in see all responses; everyone else only their own
              const postId = relation.relatedData.parentId
              return relation.query(q => {
                q.where(function () {
                  this.where('posts_users.user_id', userId).orWhereExists(function () {
                    this.select(1).from('groups_posts')
                      .where('groups_posts.post_id', postId)
                      .whereIn('groups_posts.group_id', adminGroupIdsSubquery(userId))
                  })
                })
              })
            }
          }
        },
        'groups',
        // If a post is already visible (postFilter), its author identity should be too —
        // otherwise public posts render without avatars/names for anonymous viewers.
        { user: { alias: 'creator', skipModelFilter: true } },
        'followers',
        'locationObject',
        { members: { querySet: true, skipModelFilter: true } },
        { eventInvitations: { querySet: true } },
        // Plain list, matching the schema's [ModerationAction] — a querySet
        // here makes every query selecting the field fail with
        // "Expected Iterable" before any resolver output reaches the client
        'moderationActions',
        { proposalOptions: { querySet: true } },
        { proposalVotes: { querySet: true } },
        'linkPreview',
        'postMemberships',
        {
          reactions: {
            alias: 'postReactions'
          }
        },
        {
          media: {
            alias: 'attachments',
            arguments: ({ type }) => [type]
          }
        }
      ],
      filter: postFilter(userId, isAdmin),
      isDefaultTypeForTable: true,
      fetchMany: ({
        activePostsOnly = false,
        afterTime,
        announcementsOnly,
        beforeTime,
        boundingBox,
        collectionToFilterOut,
        context,
        createdBy,
        cursor,
        filter,
        first,
        forCollection,
        groupSlugs,
        hasDueDate,
        interactedWithBy,
        isFulfilled,
        mentionsOf,
        offset,
        order,
        proposalOutcome,
        proposalStatus,
        savedBy,
        sortBy,
        search,
        topic,
        topics,
        types,
        rsvpResponse
      }) =>
        searchQuerySet('posts', {
          activePostsOnly,
          afterTime,
          announcementsOnly,
          beforeTime,
          boundingBox,
          collectionToFilterOut,
          currentUserId: userId,
          cursor,
          forCollection,
          groupSlugs,
          hasDueDate,
          interactedWithBy,
          isFulfilled,
          limit: first,
          mentionsOf,
          offset,
          onlyMyGroups: context === 'all' || context === 'my',
          onlyPublic: context === 'public',
          order,
          proposalOutcome,
          proposalStatus,
          rsvpResponse,
          savedBy,
          sort: sortBy,
          term: search,
          topic,
          topics,
          type: filter,
          types,
          users: createdBy
        })
    },

    Group: {
      model: Group,
      attributes: [
        'about_video_uri',
        'accepted_post_types',
        'accessibility',
        'active',
        'allow_in_public',
        'avatar_url',
        'banner_url',
        'created_at',
        'description',
        'home_route',
        'menu_view_count',
        'more_spaces_count',
        'icon',
        'location',
        'geo_shape',
        'memberCount',
        'name',
        'parent_id',
        'paywall',
        'postCount',
        'purpose',
        'required_roles',
        'slug',
        'status',
        'stripe_account_id',
        'stripe_charges_enabled',
        'stripe_payouts_enabled',
        'stripe_details_submitted',
        'type',
        'visibility',
        'website_url'
      ],
      relations: [
        {
          activeMembers: {
            querySet: true,
            filter: relation => applyPublicMemberDirectoryGuard(relation)
          }
        },
        { childGroups: { querySet: true } },
        { groupRelationshipInvitesFrom: { querySet: true } },
        { groupRelationshipInvitesTo: { querySet: true } },
        {
          groupRoles: {
            querySet: true,
            filter: relation => relation.query(q => q.whereNot('groups_roles.type', GroupRole.TYPE_ALL_MEMBERS))
          }
        },
        {
          groupTags: {
            querySet: true,
            alias: 'groupTopics',
            filter: (relation, { autocomplete, subscribed, groupId, groupIds }) =>
              relation.query(groupTopicFilter(userId, {
                autocomplete,
                subscribed,
                groupId: relation.relatedData.parentId || groupId,
                groupIds
              }))
          }
        },
        { groupToGroupJoinQuestions: { querySet: true } },
        { joinQuestions: { querySet: true } },
        {
          moderators: {
            querySet: true,
            filter: relation => applyPublicMemberDirectoryGuard(relation)
          }
        },
        {
          stewards: {
            querySet: true,
            filter: relation => applyPublicMemberDirectoryGuard(relation)
          }
        },
        {
          memberships: {
            querySet: true,
            filter: (relation, { userId: membershipUserId }) =>
              relation.query(q => {
                const groupId = relation.relatedData.parentId
                appendPublicMemberDirectoryGuard(q, groupId)
                if (blockGroupMemberEnumerationForAnonymous) {
                  return
                }
                if (membershipUserId) {
                  q.where('group_memberships.user_id', membershipUserId)
                }
              })
          }
        },
        {
          members: {
            querySet: true,
            filter: (relation, { id, autocomplete, boundingBox, excludeGroupId, groupRoleId, groupRoleIds, order, search, sortBy, trackCompleted, fundingRoundCapability }) => {
              if (blockGroupMemberEnumerationForAnonymous) {
                return emptyGroupPeopleRelation(relation)
              }
              const groupId = relation.relatedData.parentId
              return relation.query(q => {
                appendPublicMemberDirectoryGuard(q, groupId)
                filterAndSortUsers({ autocomplete, boundingBox, groupId, groupRoleId, groupRoleIds, order, search, sortBy, trackCompleted, fundingRoundCapability, viewerId: userId })(q)
                if (excludeGroupId) {
                  q.whereNotIn('users.id',
                    bookshelf.knex('group_memberships')
                      .select('user_id')
                      .where({ group_id: excludeGroupId, active: true })
                  )
                }
              })
            }
          }
        },
        { parentGroups: { querySet: true } },
        { peerGroups: { querySet: true } },
        { peerGroupRelationships: { querySet: true } },
        {
          posts: {
            querySet: true,
            filter: (relation, {
              activePostsOnly = false,
              afterTime,
              beforeTime,
              boundingBox,
              collectionToFilterOut,
              cursor,
              forCollection,
              filter,
              hasDueDate,
              isAnnouncement,
              isFulfilled,
              order,
              search,
              sortBy,
              topic,
              topics,
              types
            }) =>
              relation.query(filterAndSortPosts({
                activePostsOnly,
                afterTime,
                beforeTime,
                boundingBox,
                collectionToFilterOut,
                cursor,
                forCollection,
                hasDueDate,
                isAnnouncement,
                isFulfilled,
                order,
                search,
                sortBy,
                topic,
                topics,
                type: filter,
                types
              }))
          }
        },
        {
          prerequisiteGroups: {
            querySet: true,
            filter: (relation, { onlyNotMember }) =>
              relation.query(q => {
                if (onlyNotMember && userId) {
                  // Only return prerequisite groups that the current user is not yet a member of
                  q.whereNotIn('groups.id', GroupMembership.query().select('group_id').where({
                    'group_memberships.user_id': userId,
                    'group_memberships.active': true
                  }))
                }
              })
          }
        },
        {
          skills: {
            querySet: true,
            filter: (relation, { autocomplete }) =>
              relation.query(q => {
                if (autocomplete) {
                  q.whereRaw('skills.name ilike ?', autocomplete + '%')
                }
              })
          }
        },
        { suggestedSkills: { querySet: true } },
        {
          tracks: {
            querySet: true,
            filter: (relation, { autocomplete, published, sortBy, order }) =>
              relation.query(q => {
                const groupId = relation.relatedData.parentId
                // Include tracks whose space is a child of this group (parent listing)
                // TODO from assistant: this is the first where clause so knex emits it as AND, and bookshelf
                // then appends "tracks.group_id = groupId", so this relation always returns no tracks.
                q.orWhereIn('tracks.group_id', function () {
                  this.select('id').from('groups').where('parent_id', groupId)
                })

                if (autocomplete) {
                  q.join('groups', 'groups.id', 'tracks.group_id')
                  q.whereRaw('groups.name ilike ?', autocomplete + '%')
                }

                if (!isNil(published)) {
                  if (published) {
                    q.whereIn('tracks.group_id', function () {
                      this.select('id').from('groups').whereIn('status', Group.PUBLISHED_STATUSES)
                    })
                  } else {
                    q.whereIn('tracks.group_id', function () {
                      this.select('id').from('groups').where('status', Group.Status.DRAFT)
                    })
                  }
                }

                q.orderBy(sortBy === 'published_at' ? 'tracks.created_at' : (sortBy || 'id'), order || 'asc')

                // Only admins can see unpublished tracks
                q.where(function () {
                  this.whereIn('tracks.group_id', function () {
                    this.select('id').from('groups').whereIn('status', Group.PUBLISHED_STATUSES)
                  })
                  if (userId) this.orWhereIn('tracks.group_id', adminGroupIdsSubquery(userId))
                })
              })
          }
        },
        {
          fundingRounds: {
            querySet: true,
            filter: (relation, { sortBy, order }) =>
              relation.query(q => {
                const groupId = relation.relatedData.parentId
                // Include rounds whose space is a child of this group (parent listing)
                q.orWhereIn('funding_rounds.group_id', function () {
                  this.select('id').from('groups').where('parent_id', groupId)
                })
                q.where('funding_rounds.deactivated_at', null)
                q.orderBy(sortBy || 'id', order || 'asc')
              })
          }
        },
        {
          contentAccess: {
            querySet: true,
            // TODO from assistant: Group has no contentAccess() relation, so this field always errors.
            // If it is wired up, restrict it to group admins (e.g. adminGroupIdsSubquery) like the root query.
            filter: (relation, { search, accessType, status, offeringId, trackId, groupId, groupRoleId, sortBy, order }) =>
              relation.query(filterAndSortContentAccess({
                groupIds: [relation.relatedData.parentId],
                search,
                accessType,
                status,
                offeringId,
                trackId,
                groupId,
                groupRoleId,
                sortBy,
                order
              }))
          }
        },
        {
          viewPosts: {
            querySet: true,
            arguments: () => [userId],
            filter: (relation, { activePostsOnly = false, afterTime, beforeTime, boundingBox, collectionToFilterOut, filter, forCollection, hasDueDate, isFulfilled, order, rsvpResponse, search, sortBy, topic, topics, types }) =>
              relation.query(q => {
                filterAndSortPosts({
                  activePostsOnly,
                  afterTime,
                  beforeTime,
                  boundingBox,
                  collectionToFilterOut,
                  forCollection,
                  hasDueDate,
                  isFulfilled,
                  order,
                  rsvpResponse,
                  currentUserId: userId,
                  search,
                  sortBy,
                  topic,
                  topics,
                  type: filter,
                  types
                })(q)
                collapseGroupedPostRows(q, { order, sortBy })
              })
          }
        },
        { groupExtensions: { querySet: true } },
        // Spaces & Views (see docs/spaces-and-views-engineering-spec.md section 4.2)
        {
          groupViews: {
            querySet: true,
            filter: (relation, { id, menuOnly } = {}) => {
              if (!id && !menuOnly) return relation
              return relation.query(q => {
                if (id) q.where('group_views.id', id)
                if (menuOnly) q.whereNotNull('group_views.order')
              })
            }
          }
        },
        { spaces: { querySet: true } },
        'parentGroup',
        'track',
        'fundingRound'
      ],
      getters: {
        // jsonb may come back as a JSON string after save; [String] cannot serialize that.
        acceptedPostTypes: g => parseAcceptedPostTypes(g.get('accepted_post_types')),
        eventCalendarUrl: g => g.eventCalendarUrl(),
        taskEvents: async (g, { sinceDaysAgo = 1 }) => {
          if (!userId || !(await GroupMembership.hasActiveMembership(userId, g))) return []
          return TaskEvent.recentForGroup(g.id, sinceDaysAgo)
        },
        // Read through the group, so a column is only seen by those who can see its board
        taskStatus: (g, { id }) => id
          ? TaskStatus.where({ id, group_id: g.id }).fetch()
          : null,
        // A member opening the board for the first time gets the default columns, unless only the
        // existing ones are asked for (the post editor's column choice, which skips unused boards)
        taskStatuses: async (g, { existingOnly } = {}) => !existingOnly && userId && await GroupMembership.hasActiveMembership(userId, g)
          ? TaskStatus.ensureForGroup(g.id)
          : TaskStatus.forGroup(g.id),
        // commonRoles: async g => g.commonRoles(),
        canAccess: g => g ? g.canAccess(userId) : false,
        // Hylo supporter badge: true only when the group opted in and currently qualifies (#1754)
        isSupporter: g => SupporterService.isGroupBadgeVisible(g),
        chatConverted: g => Boolean(g && g.getSetting('chat_converted_to_post_id')),
        chatSpacesBlockingConversion: async g => {
          if (!userId || !g) return []
          const responsibilities = await Responsibility.fetchForUserAndGroupAsStrings(userId, g.id)
          if (!responsibilities.includes(Responsibility.constants.RESP_ADMINISTRATION)) return []
          const blocking = await listBlockingSpaces(g.id)
          return blocking.filter(space => space.chatOnly)
        },
        hasValidScope: g => userId && g ? UserScope.canAccess(userId, createGroupScope(g.id)) : false,
        currentUserMembershipActive: async g => {
          if (!userId || !g) return null
          const membership = await GroupMembership.forPair(userId, g, { includeInactive: true }).fetch()
          return membership ? !!membership.get('active') : null
        },
        mentionsNotifyParentMembers: async g =>
          !!userId && g.mentionsNotifyParentMembers() && !!(await GroupMembership.hasActiveMembership(userId, g)),
        stripeDashboardUrl: g => g.stripeDashboardUrl(),
        hasPro: g => g.hasPro(),
        proFeatures: g => g.proFeatures(),
        // Whether to show the viewer the stewards' Group Assistant thread: only a steward, in a group whose Hylo Pro
        // includes the assistant and that has turned it on. Members learn it is on from the group's agreements, and
        // see what it means for them in assistantForMe.
        assistantEnabled: async g => {
          if (!userId || g.get('type') === 'space') return false
          if (!sanitizeGroupAssistantSettings((g.get('settings') || {}).assistant).enabled) return false
          if (!await GroupMembership.hasResponsibility(userId, g, Responsibility.constants.RESP_ADMINISTRATION)) return false
          return g.hasProFeature(GROUP_ASSISTANT_PRO_FEATURE)
        },
        assistantForMe: g => assistantForMember(userId, g),
        // The group's agreements (a space's are its parent's), without the Group Assistant's while the group isn't
        // entitled to the assistant (X-17): it is neither shown nor asked then, and comes back if the group is again
        agreements: async g => {
          const agreements = (await g.agreements().fetch()).models
          const hiddenId = await hiddenAssistantAgreementId(g)
          const items = hiddenId ? agreements.filter(a => String(a.id) !== String(hiddenId)) : agreements
          return { total: items.length, hasMore: false, items }
        },
        proState: async g => {
          const state = await g.proState()
          // A failed payment or a cancellation is the group's billing business: only stewards with
          // Administration see 'grace' or 'cancelled'; to others Pro is simply on. Everyone sees 'refunded',
          // 'lapsed' and 'none', so Pro additions can be hidden for all
          if (![HyloProSubscription.PRO_STATE_GRACE, HyloProSubscription.PRO_STATE_CANCELLED].includes(state)) return state
          return userId && await GroupMembership.hasResponsibility(userId, g, Responsibility.constants.RESP_ADMINISTRATION)
            ? state
            : HyloProSubscription.PRO_STATE_ACTIVE
        },
        proBilling: async g => {
          // Hylo Pro is for groups; spaces have no billing of their own
          if (g.get('type') === 'space') return null
          if (!userId || !await GroupMembership.hasResponsibility(userId, g, Responsibility.constants.RESP_ADMINISTRATION)) {
            return null
          }
          const { subscription, grant, hasPro, state, graceEndsAt, tier, features } = await HyloProSubscription.billingForGroup(g.id)
          const present = sub => sub && {
            id: sub.id,
            source: sub.get('source'),
            status: sub.get('status'),
            active: sub.isActive(),
            interval: sub.get('interval'),
            currentPeriodEnd: sub.get('current_period_end'),
            cancelAtPeriodEnd: !!(sub.get('cancel_at_period_end') || sub.get('cancel_at')),
            endsAt: sub.endsAt(),
            endedAt: sub.get('ended_at')
          }
          const hasOpenSubscription = HyloProSubscription.isOpenStripeSubscription(subscription)
          return {
            hasPro,
            state,
            graceEndsAt,
            canUpgrade: !hasPro && !hasOpenSubscription,
            canManage: !!subscription && !!subscription.get('stripe_customer_id'),
            needsPaymentUpdate: hasOpenSubscription && HyloProSubscription.NEEDS_PAYMENT_STRIPE_STATUSES.includes(subscription.get('status')),
            subscription: present(subscription),
            grant: present(grant),
            tier,
            features,
            plans: HyloProService.plans()
          }
        },
        invitePath: async g => {
          if (!userId || !await GroupMembership.hasResponsibility(userId, g, Responsibility.constants.RESP_ADD_MEMBERS)) {
            return null
          }
          const links = await GroupInviteLink.forGroup(g.id)
          const link = links.models.find(item => GroupInviteLink.grantsAccess(item, g)) || links.models[0]
          if (link) {
            return GroupInviteLink.grantsAccess(link, g)
              ? Frontend.Route.inviteLinkPath(link.get('access_code'))
              : Frontend.Route.viewLinkPath(link.get('access_code'))
          }
          return g.get('access_code') ? Frontend.Route.invitePath(g) : null
        },
        inviteLinks: async g => {
          if (!userId || !await GroupMembership.hasResponsibility(userId, g, Responsibility.constants.RESP_ADD_MEMBERS)) {
            return []
          }
          const links = await GroupInviteLink.forGroup(g.id)
          return links.models
        },
        invitePolicy: async g => {
          if (!userId || !await GroupMembership.hasResponsibility(userId, g, Responsibility.constants.RESP_ADMINISTRATION)) {
            return null
          }
          return GroupRole.getInvitePolicy(g.id)
        },
        setupChecklist: g => groupSetupChecklist(g, userId),
        myInviteAllowance: async g => {
          if (!userId || !await GroupMembership.hasResponsibility(userId, g, Responsibility.constants.RESP_ADD_MEMBERS)) {
            return null
          }
          if (g.get('lift_admin_invite_limits') &&
            await GroupMembership.hasResponsibility(userId, g, Responsibility.constants.RESP_ADMINISTRATION)) {
            return null
          }
          return InvitationSend.remainingAllowance({ userId, groupId: g.id })
        },
        location: async (g) => {
          // If location obfuscation is on then non group stewards see a display string that only includes city, region & country
          const precision = g.getSetting('location_display_precision') || LOCATION_DISPLAY_PRECISION.Precise
          if (precision === LOCATION_DISPLAY_PRECISION.Precise ||
                (userId && await GroupMembership.hasResponsibility(userId, g, Responsibility.constants.RESP_ADMINISTRATION))) {
            return g.get('location')
          } else {
            const locObj = await g.locationObject().fetch()
            if (locObj) {
              let display = locObj.get('country')
              if (locObj.get('region')) {
                display = locObj.get('region') + ', ' + display
              }
              if (locObj.get('city')) {
                display = locObj.get('city') + ', ' + display
              }
              return display
            }
          }
          return null
        },
        locationObject: async (g) => {
          // If precision is precise or user is an administrator of the group show the exact location
          const precision = g.getSetting('location_display_precision') || LOCATION_DISPLAY_PRECISION.Precise
          if (precision === LOCATION_DISPLAY_PRECISION.Precise ||
                (userId && await GroupMembership.hasResponsibility(userId, g, Responsibility.constants.RESP_ADMINISTRATION))) {
            // TODO: add RESP for this
            return g.locationObject().fetch()
          } else if (precision === LOCATION_DISPLAY_PRECISION.Near) {
            // For near only include region, city, country columns, and move the exact location around every load
            const columns = [
              'id',
              bookshelf.knex.raw('ST_Translate(center, random()*.03 - .03, random()*.03 -.03) as center'),
              'city',
              'locality',
              'region',
              'neighborhood',
              'postcode',
              'country',
              'accuracy',
              'wikidata'
            ]
            return g.locationObject().query(q => q.select(columns)).fetch()
          } else {
            // if location display precision is "region" then don't return the location object at all
            return null
          }
        },
        // XXX: Flag for translation
        moderatorDescriptor: (g) => g.get('steward_descriptor') || 'Steward',
        moderatorDescriptorPlural: (g) => g.get('steward_descriptor_plural') || 'Stewards',
        stewardDescriptor: (g) => g.get('steward_descriptor') || 'Steward',
        stewardDescriptorPlural: (g) => g.get('steward_descriptor_plural') || 'Stewards',
        // Get number of prerequisite groups that current user is not a member of yet
        numPrerequisitesLeft: g => g.numPrerequisitesLeft(userId),
        openJoinRequestCount: g => {
          if (!userId) return 0
          return g.get('num_open_join_requests') || 0
        },
        openModerationActionCount: g => {
          if (!userId) return 0
          return ModerationAction.where({ group_id: g.id, status: 'active' }).count().then(Number)
        },
        pendingInvitations: async (g, { first, offset, onlyMine }) => {
          if (!userId || !await GroupMembership.hasResponsibility(userId, g, Responsibility.constants.RESP_ADD_MEMBERS)) {
            return { total: 0, hasMore: false, items: [] }
          }
          return InvitationService.find({
            groupId: g.id,
            pendingOnly: true,
            limit: first,
            offset,
            invitedById: onlyMine ? userId : null
          })
        },
        blockedMembers: async g => {
          if (!userId || !await GroupMembership.hasResponsibility(userId, g, Responsibility.constants.RESP_REMOVE_MEMBERS)) return []
          return GroupMembership.blockedMembers(g.id)
        },
        publicListingRequest: async g => {
          const request = g.getSetting('public_listing_request')
          if (!userId || !request) return null
          const canSee = await Admin.isSuperAdmin(userId) ||
            await GroupMembership.hasResponsibility(userId, g, Responsibility.constants.RESP_ADMINISTRATION)
          if (!canSee) return null
          return {
            status: request.status,
            message: request.message,
            requestedAt: request.requested_at,
            requestedBy: request.requested_by_id ? User.find(request.requested_by_id) : null,
            reviewedAt: request.reviewed_at,
            reviewedBy: request.reviewed_by_id ? User.find(request.reviewed_by_id) : null,
            reviewMessage: request.review_message
          }
        },
        responsibilities: async g => g.availableResponsibilities().fetch(),
        settings: async g => {
          const settings = mapKeys(camelCase, g.get('settings'))
          // Not changed by the Group Assistant's agreement while the group isn't entitled to the assistant (X-17)
          if (settings.agreementsLastUpdatedAt) settings.agreementsLastUpdatedAt = await agreementsLastUpdatedAt(g)
          return settings
        },
        // XXX: Flag for translation
        typeDescriptor: g => g.get('type_descriptor') || (g.get('type') ? startCase(g.get('type')) : 'Group'),
        typeDescriptorPlural: g => g.get('type_descriptor_plural') || (g.get('type') ? pluralize(startCase(g.get('type'))) : 'Groups')
      },
      filter: nonAdminFilter(groupFilter(userId)),
      fetchMany: ({ allowedInPublic, autocomplete, boundingBox, context, farmQuery, filter, first, groupIds, groupType, nearCoord, offset, onlyMine, order, parentSlugs, search, sortBy, visibility }) =>
        searchQuerySet('groups', {
          allowedInPublic,
          autocomplete,
          boundingBox,
          currentUserId: userId,
          farmQuery,
          groupIds,
          groupType,
          limit: first,
          nearCoord,
          offset,
          onlyMine: context === 'all',
          order,
          parentSlugs,
          sort: sortBy,
          term: search,
          type: filter,
          visibility: context === 'public' ? Group.Visibility.PUBLIC : visibility
        })
    },

    // Spaces & Views (see docs/spaces-and-views-engineering-spec.md section 2.5 / 4.1)
    GroupView: {
      model: GroupView,
      attributes: [
        'id',
        'name',
        'type',
        'order',
        'icon',
        'topics',
        'settings'
      ],
      relations: [
        'group',
        'linkedGroup',
        'viewPost',
        'viewUser'
      ],
      getters: {
        // Protocol-less values like google.com become https:// so every client gets a clickable URL.
        link: gv => TextHelpers.sanitizeURL(gv.get('link')) || gv.get('link'),
        // Sanitized on read so content saved before sanitizing was added is also covered.
        pageContent: gv => RichText.sanitizeHTML(gv.get('page_content')),
        // collectionPosts resolves to the actual Posts (not the join rows) per the GraphQL schema.
        // Re-applies the same visibility rules as every other Post query (active, membership,
        // public, blocked-user) since this is a custom getter and bypasses the generic Post filter.
        collectionPosts: async gv => {
          const rows = await gv.collectionPosts().fetch()
          const postIds = rows.map(row => row.get('post_id'))
          if (postIds.length === 0) return []

          const posts = await postFilter(userId, isAdmin)(Post.query(q => q.whereIn('posts.id', postIds))).fetchAll()
          const postsById = new Map(posts.map(post => [String(post.id), post]))
          return postIds.map(id => postsById.get(String(id))).filter(Boolean)
        },
        pinnedPostIds: gv => pinnedPostIdsLoader.load(gv.id),
        pinnedPosts: async gv => {
          const postIds = await pinnedPostIdsLoader.load(gv.id)
          if (postIds.length === 0) return []

          const posts = await postFilter(userId, isAdmin)(Post.query(q => q.whereIn('posts.id', postIds))).fetchAll()
          const postsById = new Map(posts.map(post => [String(post.id), post]))
          return postIds.map(id => postsById.get(String(id))).filter(Boolean)
        },
        newPostCount: async gv => {
          if (!userId) return 0
          const row = await groupViewUserLoader.load(gv.id)
          return row ? (row.new_post_count || 0) : 0
        },
        lastReadPostId: async gv => {
          if (!userId) return null
          const row = await groupViewUserLoader.load(gv.id)
          return row ? row.last_read_post_id : null
        }
      }
    },

    GroupViewUser: {
      model: GroupViewUser,
      attributes: [
        'id',
        'new_post_count',
        'last_read_post_id',
        'settings'
      ],
      relations: [
        'view',
        'user'
      ]
    },

    CollectionPost: {
      model: CollectionPost,
      attributes: [
        'id',
        'order',
        'created_at'
      ],
      relations: [
        'view',
        'post'
      ]
    },

    GroupJoinQuestion: {
      model: GroupJoinQuestion,
      attributes: [
        'questionId',
        'text'
      ]
    },

    GroupJoinQuestionAnswer: {
      model: GroupJoinQuestionAnswer,
      isDefaultTypeForTable: true,
      attributes: [
        'answer'
      ],
      relations: ['group', 'question', 'user']
    },

    GroupToGroupJoinQuestion: {
      model: GroupToGroupJoinQuestion,
      attributes: [
        'questionId',
        'text'
      ]
    },

    GroupRelationship: {
      model: GroupRelationship,
      attributes: [
        'created_at',
        'description',
        'relationship_type',
        'role',
        'updated_at'
      ],
      relations: ['childGroup', 'parentGroup']
    },

    GroupRelationshipInvite: {
      model: GroupRelationshipInvite,
      attributes: [
        'created_at',
        'status',
        'type',
        'updated_at'
      ],
      getters: {
        questionAnswers: i => i.questionAnswers().fetch()
      },
      relations: ['createdBy', 'fromGroup', 'toGroup']
    },

    Invitation: {
      model: Invitation,
      attributes: [
        'id',
        'created_at',
        'email',
        'last_sent_at',
        'token'
      ],
      getters: {
        name: i => {
          if (!i) return null
          if (typeof i.get !== 'function') return i.name || null
          if (i.get('invitee_name')) return i.get('invitee_name')
          const email = i.get('email')
          if (!email) return null
          return User.query(q => q.whereRaw('lower(email) = ?', [email.toLowerCase()]).limit(1))
            .fetch({ require: false })
            .then(u => u ? u.get('name') : null)
        },
        userId: i => {
          if (!i) return null
          if (typeof i.get !== 'function') return i.userId || null
          if (i.get('invitee_id')) return i.get('invitee_id')
          const email = i.get('email')
          if (!email) return null
          return User.query(q => q.whereRaw('lower(email) = ?', [email.toLowerCase()]).limit(1))
            .fetch({ require: false })
            .then(u => u ? u.id : null)
        }
      },
      relations: [
        'creator',
        'group'
      ]
    },

    JoinRequest: {
      model: JoinRequest,
      attributes: [
        'created_at',
        'updated_at',
        'status'
      ],
      relations: [
        'group',
        'user'
      ],
      getters: {
        questionAnswers: jr => jr.questionAnswers().fetch()
      },
      fetchMany: ({ groupId }) => JoinRequest.where({ group_id: groupId, status: JoinRequest.STATUS.Pending })
    },

    Question: {
      model: Question,
      attributes: [
        'text'
      ]
    },

    UserProfileLink: {
      model: UserProfileLink,
      attributes: [
        'id',
        'url',
        'title',
        'icon_url',
        'sort_order',
        'created_at',
        'updated_at'
      ],
      relations: [{ user: { alias: 'person' } }],
      getters: {
        iconUrl: upl => upl.get('icon_url'),
        sortOrder: upl => upl.get('sort_order'),
        createdAt: upl => upl.get('created_at'),
        updatedAt: upl => upl.get('updated_at')
      }
    },

    Affiliation: {
      model: Affiliation,
      attributes: [
        'created_at',
        'updated_at',
        'role',
        'preposition',
        'org_name',
        'url',
        'is_active'
      ],
      relations: ['user']
    },

    EventInvitation: {
      model: EventInvitation,
      attributes: [
        'response'
      ],
      relations: [
        { user: { alias: 'person' } }
      ]
    },

    Comment: {
      model: Comment,
      attributes: [
        'created_at',
        'edited_at'
      ],
      relations: [
        'post',
        { user: { alias: 'creator' } },
        { childComments: { querySet: true } },
        {
          media: {
            alias: 'attachments',
            arguments: ({ type }) => [type]
          }
        }
      ],
      getters: {
        text: comment => comment.text(userId),
        parentComment: (c) => c.parentComment().fetch(),
        myReactions: c => userId ? c.reactionsForUser(userId).fetch() : [],
        commentReactions: c => c.reactions().fetch() // XXX: for some reason this doesn't work as relationship alias, I dont know why
      },
      filter: nonAdminFilter(commentFilter(userId)),
      isDefaultTypeForTable: true
    },

    LinkPreview: {
      model: LinkPreview,
      attributes: [
        'description',
        'image_url',
        'status',
        'title',
        'url'
      ]
    },

    Location: {
      model: Location,
      attributes: [
        'accuracy',
        'address_number',
        'address_street',
        'bbox',
        'center',
        'city',
        'country',
        'full_text',
        'locality',
        'neighborhood',
        'region',
        'postcode'
      ]
    },

    MessageThread: {
      model: Post,
      attributes: ['created_at', 'updated_at'],
      getters: {
        unreadCount: t => t.unreadCountForUser(userId),
        lastReadAt: t => t.lastReadAtForUser(userId),
        participantsTotal: t => postActiveFollowersCount(t),
        isMuted: t => t.isMutedForUser(userId)
      },
      relations: [
        {
          followers: {
            alias: 'participants',
            // Thread members should see everyone on the thread, even when they
            // do not share a group or UserConnection (personFilter would hide them).
            skipModelFilter: true,
            filter: relation => relation.query(q => {
              q.whereNotIn('users.id', BlockedUser.blockedFor(userId))
            })
          }
        },
        { comments: { alias: 'messages', typename: 'Message', querySet: true } }
      ],
      filter: relation => relation.query(q =>
        q.whereIn('posts.id', PostUser.followedPostIds(userId)))
    },

    Message: {
      model: Comment,
      attributes: ['created_at', 'edited_at'],
      relations: [
        { post: { alias: 'messageThread', typename: 'MessageThread' } },
        { user: { alias: 'creator' } },
        {
          media: {
            alias: 'attachments',
            arguments: ({ type }) => [type]
          }
        },
        // Reaction's default filter only keeps post reactions in groups.
        // Skip it so direct-message comment reactions are returned.
        { reactions: { alias: 'commentReactions', skipModelFilter: true } }
      ],
      filter: messageFilter(userId)
    },

    Reaction: {
      model: Reaction,
      attributes: [
        'user_id'
      ],
      getters: {
        createdAt: r => r.get('date_reacted'),
        emojiBase: r => r.get('emoji_base'),
        emojiFull: r => r.get('emoji_full'),
        emojiLabel: r => r.get('emoji_label'),
        entityId: r => r.get('entity_id'),
        entityType: r => r.get('entity_type')
      },
      isDefaultTypeForTable: true,
      relations: [
        'post',
        'user'
      ],
      filter: nonAdminFilter(reactionFilter(userId))
    },

    GroupTopic: {
      model: GroupTag,
      attributes: ['created_at', 'is_default', 'updated_at', 'visibility'],
      getters: {
        postsTotal: gt => gt.postCount(),
        followersTotal: gt => gt.followerCount(),
        isSubscribed: gt => userId ? gt.isFollowed(userId) : null,
        lastReadPostId: gt => userId ? gt.lastReadPostId(userId) : null,
        newPostCount: gt => userId ? gt.newPostCount(userId) : null
      },
      relations: [
        'group',
        { tag: { alias: 'topic' } }
      ],
      filter: nonAdminFilter(relation => relation.query(q => {
        q.whereIn('groups_tags.group_id', Group.selectIdsForMember(userId))
      })),
      fetchMany: args => GroupTag.query(groupTopicFilter(userId, args))
    },

    Responsibility: {
      model: Responsibility,
      attributes: [
        'id',
        'title',
        'description',
        'type'
      ]
    },

    SavedSearch: {
      model: SavedSearch,
      attributes: [
        'boundingBox',
        'group',
        'context',
        'created_at',
        'name',
        'is_active',
        'search_text',
        'post_types'
      ],
      fetchMany: ({ userId }) => SavedSearch.where({ user_id: userId, is_active: true })
    },

    Skill: {
      model: Skill,
      attributes: ['name'],
      fetchMany: ({ autocomplete, first = 1000, offset = 0 }) =>
        searchQuerySet('skills', {
          autocomplete, first, offset, currentUserId: userId
        })
    },

    Topic: {
      model: Tag,
      attributes: ['name'],
      getters: {
        postsTotal: (t, opts = {}) =>
          Tag.taggedPostCount(t.id, Object.assign({}, opts, { userId })),
        followersTotal: (t, opts = {}) =>
          Tag.followersCount(t.id, Object.assign({}, opts, { userId }))
      },
      relations: [{
        groupTags: {
          alias: 'groupTopics',
          querySet: true,
          filter: (relation, { autocomplete, subscribed, isDefault, visibility, groupId, groupIds }) =>
            relation.query(groupTopicFilter(userId, {
              autocomplete,
              groupId,
              groupIds,
              isDefault,
              subscribed,
              visibility
            })
            )
        }
      }],
      fetchMany: ({ groupSlug, groupIds, name, isDefault, visibility, autocomplete, first, offset = 0, sortBy }) =>
        searchQuerySet('tags', { userId, groupSlug, groupIds, name, autocomplete, isDefault, visibility, limit: first, offset, sort: sortBy })
    },

    TopicFollow: {
      model: TagFollow,
      attributes: ['created_at', 'last_read_post_id', 'new_post_count', 'settings', 'updated_at'],
      relations: [
        'group',
        { tag: { alias: 'topic' } },
        'user'
      ],
      fetchMany: args => TagFollow.query()
    },

    TaskEvent: {
      model: TaskEvent,
      attributes: [
        'id',
        'created_at',
        'meta',
        'type'
      ],
      relations: ['actor', 'post']
    },

    TaskStatus: {
      model: TaskStatus,
      attributes: [
        'id',
        'category',
        'name',
        'order'
      ],
      relations: ['group'],
      getters: {
        // A column's tasks are only shown to members of the board's group
        tasks: async (status, { first = 100, offset = 0, assigneeId, hasDueDate, search }) => {
          if (!(await canSeeBoard(status.get('group_id')))) return []
          return Post.query(q => {
            q.whereIn('posts.id', visibleTaskIds(status.id, { assigneeId, hasDueDate, search }))
            TaskStatus.tasksQuery(q, status.id, { assigneeId })
            q.limit(Math.max(1, Math.min(first, 500))).offset(Math.max(0, offset))
          }).fetchAll().then(result => result.models)
        },
        tasksTotal: async (status, { assigneeId, hasDueDate, search }) => {
          if (!(await canSeeBoard(status.get('group_id')))) return 0
          return Post.query(q => {
            q.whereIn('posts.id', visibleTaskIds(status.id, { assigneeId, hasDueDate, search }))
          }).count().then(Number)
        }
      }
    },

    Track: {
      model: Track,
      attributes: [
        'access_controlled',
        'action_descriptor',
        'action_descriptor_plural',
        'created_at',
        'completion_message',
        'deactivated_at',
        'num_actions',
        'num_people_completed',
        'num_people_enrolled',
        'updated_at'
      ],
      relations: [
        'completionRole',
        { enrolledUsers: { querySet: true } },
        { group: { alias: 'space' } }
      ],
      getters: {
        canAccess: t => t ? t.canAccess(userId) : false,
        isEnrolled: t => t && userId && t.isEnrolled(userId),
        didComplete: t => t && userId && t.didComplete(userId),
        userSettings: t => t && userId ? t.userSettings(userId) : null
      },
      fetchMany: ({ autocomplete, first = 20, offset = 0, order, published, sortBy }) =>
        searchQuerySet('tracks', {
          autocomplete, first, offset, order, published, sortBy
        })
    },

    FundingRound: {
      model: FundingRound,
      attributes: [
        'allow_late_joiners',
        'allow_self_voting',
        'created_at',
        'criteria',
        'hide_final_results_from_participants',
        'require_budget',
        'show_realtime_submissions',
        'show_realtime_votes',
        'submission_descriptor_plural',
        'submission_descriptor',
        'submissions_close_at',
        'submissions_open_at',
        'token_type',
        'total_tokens',
        'updated_at',
        'voting_closes_at',
        'voting_method',
        'voting_opens_at'
      ],
      getters: {
        phase: async r => {
          if (!r) return null
          return r.spaceStatus()
        },
        canSubmit: r => r && userId ? r.canUserSubmit(userId) : false,
        canVote: r => r && userId ? r.canUserVote(userId) : false,
        isParticipating: r => r && userId && r.isParticipating(userId),
        joinedAt: r => r && userId ? r.joinedAt(userId) : null,
        maxTokenAllocation: r => r ? r.allocationLimits().max : 1,
        minTokenAllocation: r => r ? r.allocationLimits().min : 0,
        // Participants = space members; use cached groups.num_members
        numParticipants: async r => {
          if (!r) return 0
          const spaceId = r.get('group_id')
          if (!spaceId) return 0
          const row = await bookshelf.knex('groups').where({ id: spaceId }).select('num_members').first()
          return parseInt(row?.num_members || 0, 10)
        },
        numSubmissions: async r => {
          if (!r) return 0
          const spaceId = r.get('group_id')
          if (!spaceId) return 0
          const result = await bookshelf.knex('groups_posts')
            .join('posts', 'posts.id', 'groups_posts.post_id')
            .where('groups_posts.group_id', spaceId)
            .where('posts.type', Post.Type.SUBMISSION)
            .where('posts.active', true)
            .count('* as count')
            .first()
          return parseInt(result?.count || 0, 10)
        },
        submitterRoles: r => r ? r.submitterRoles() : [],
        allocations: r => r ? r.allocations() : [],
        tokensRemaining: async r => {
          if (!r || !userId) return null
          return r.tokensRemaining(userId)
        },
        totalTokensAllocated: async r => {
          if (!r) return null
          const spaceId = r.get('group_id')
          if (!spaceId) return 0
          const result = await bookshelf.knex('posts_users')
            .join('groups_posts', 'posts_users.post_id', 'groups_posts.post_id')
            .join('posts', 'posts.id', 'groups_posts.post_id')
            .where('groups_posts.group_id', spaceId)
            .where('posts.type', Post.Type.SUBMISSION)
            .sum('posts_users.tokens_allocated_to as total')
            .first()
          return result?.total ? parseInt(result.total) : 0
        },
        userSettings: r => r && userId ? r.userSettings(userId) : null,
        voterRoles: r => r ? r.voterRoles() : []
      },
      relations: [
        {
          group: {
            fields: [
              'id',
              'name',
              'slug',
              'homeRoute',
              'memberCount',
              { parentGroup: ['id', 'name', 'slug'] }
            ]
          }
        },
        { submissions: { querySet: true } },
        { users: { querySet: true } }
      ],
      fetchMany: ({ first, order, offset = 0, published, search }) =>
        searchQuerySet('funding_rounds', {
          first, order, offset, published, search
        })
    },

    Notification: {
      model: Notification,
      relations: ['activity'],
      getters: {
        createdAt: n => n.get('created_at')
      },
      fetchMany: ({ first, order, offset = 0 }) =>
        Notification.where({
          medium: Notification.MEDIUM.InApp,
          'notifications.user_id': userId
        })
          .orderBy('id', order)
      // TODO: fix this filter. Currently it filters out any notification without a comment
      // filter: (relation) => relation.query(q => {
      //   q.join('activities', 'activities.id', 'notifications.activity_id')
      //   q.join('posts', 'posts.id', 'activities.post_id')
      //   q.join('comments', 'comments.id', 'activities.comment_id')
      //   q.whereNotIn('activities.actor_id', BlockedUser.blockedFor(userId))
      //   q.whereNotIn('posts.user_id', BlockedUser.blockedFor(userId))
      //   q.whereNotIn('comments.user_id', BlockedUser.blockedFor(userId))
      // })
    },

    Activity: {
      model: Activity,
      attributes: ['meta', 'unread'],
      relations: [
        'actor',
        'post',
        'comment',
        'fundingRound',
        'group',
        'otherGroup',
        'track'
      ],
      getters: {
        action: a => Notification.priorityReason(a.get('meta').reasons)
      }
    },

    PersonConnection: {
      model: UserConnection,
      attributes: [
        'type',
        'created_at',
        'updated_at'
      ],
      // No personFilter on person: the filter below already limits rows to the current
      // user's own connections and drops anyone blocked either way. personFilter only knows
      // the user's outgoing connections, so it would hide people who messaged them.
      relations: [{ otherUser: { alias: 'person', skipModelFilter: true } }],
      fetchMany: ({ autocomplete, excludeGroupId, includeIncoming, requireName } = {}) => UserConnection.query(q => {
        if (includeIncoming && userId) {
          // Connections count in both directions for messaging (#1815), but a row is only
          // written for the sender. Read the rows of people who messaged the current user
          // swapped round, so they look like the user's own (user_id = me, other_user_id =
          // them, which `person` and the filters below read), skipping anyone the user
          // already has a row for.
          const knex = bookshelf.knex
          const columns = ['id', 'user_id', 'other_user_id', 'type', 'created_at', 'updated_at']
          const incoming = knex('user_connections as incoming')
            .select('incoming.id', 'incoming.other_user_id as user_id', 'incoming.user_id as other_user_id',
              'incoming.type', 'incoming.created_at', 'incoming.updated_at')
            .where('incoming.other_user_id', userId)
            .whereNotExists(knex('user_connections as outgoing')
              .select(knex.raw('1'))
              .where('outgoing.user_id', userId)
              .whereRaw('outgoing.other_user_id = incoming.user_id'))
          q.from(knex('user_connections').select(columns).where('user_id', userId)
            .unionAll(incoming)
            .as('user_connections'))
        }
        if (autocomplete) {
          const term = String(autocomplete).trim().replace(/[%_]/g, '')
          if (term) {
            q.whereExists(function () {
              this.select(bookshelf.knex.raw('1'))
                .from('users')
                .whereRaw('users.id = user_connections.other_user_id')
                .andWhere('users.name', 'ilike', `%${term}%`)
            })
          }
        }
        if (excludeGroupId) {
          q.whereNotIn('user_connections.other_user_id',
            bookshelf.knex('group_memberships')
              .select('user_id')
              .where({ group_id: excludeGroupId, active: true })
          )
        }
        if (requireName) {
          q.whereExists(function () {
            this.select(bookshelf.knex.raw('1'))
              .from('users')
              .whereRaw('users.id = user_connections.other_user_id')
              .whereRaw("users.name is not null and btrim(users.name) <> ''")
          })
        }
      }),
      filter: relation => {
        return relation.query(q => {
          if (userId) {
            q.whereNotIn('other_user_id', BlockedUser.blockedFor(userId))
            q.where('user_id', userId)
          }
          q.orderBy('created_at', 'desc')
        })
      }
    },

    Attachment: {
      model: Media,
      attributes: [
        'type',
        'url',
        'thumbnail_url',
        'position',
        'created_at'
      ]
    },

    PostMembership: {
      model: PostMembership,
      relations: [
        'group'
      ]
    },

    PostUser: {
      model: PostUser,
      attributes: [
        'completed_at'
      ],
      getters: {
        completionResponse: pu => pu.completionResponseForDisplay()
      },
      relations: [
        'post',
        'user'
      ]
    },

    ProposalOption: {
      model: ProposalOption,
      attributes: [
        'emoji',
        'color',
        'text'
      ]
    },

    ProposalVote: {
      model: ProposalVote,
      attributes: [
        'created_at',
        'id',
        'option_id'
      ],
      relations: [
        'user'
      ]
    },

    GroupExtension: {
      model: GroupExtension,
      attributes: [
        'id',
        'active',
        'type'
      ],
      getters: {
        data: groupExtension => groupExtension.pivot && groupExtension.pivot.get('data')
      }
    },

    Extension: {
      model: Extension,
      attributes: [
        'id',
        'type'
      ]
    },

    Draft: {
      model: Draft,
      attributes: [
        'id',
        'type',
        'group_id',
        'topic_id',
        'post_id',
        'message_thread_id',
        'post_type',
        'is_edit',
        'navigate_to'
      ],
      getters: {
        data: draft => {
          const raw = draft.get('data')
          return typeof raw === 'string' ? raw : JSON.stringify(raw)
        },
        updatedAt: draft => {
          const v = draft.get('updated_at')
          return v ? new Date(v).toISOString() : null
        }
      },
      relations: [
        'post',
        { messageThread: { typename: 'MessageThread' } },
        'group'
      ]
    },

    StripeOffering: {
      model: StripeProduct,
      attributes: [
        'id',
        'created_at',
        'updated_at',
        'group_id',
        'stripe_product_id',
        'stripe_price_id',
        'name',
        'description',
        'price_in_cents',
        'currency',
        'track_id',
        'access_grants',
        'metadata',
        'renewal_policy',
        'duration',
        'publish_status'
      ],
      relations: [
        'group',
        'track'
      ],
      getters: {
        stripeProductId: sp => sp.get('stripe_product_id'),
        stripePriceId: sp => sp.get('stripe_price_id'),
        priceInCents: sp => sp.get('price_in_cents'),
        trackId: sp => sp.get('track_id'),
        accessGrants: sp => mergeAccessGrantsForPresentation(sp),
        renewalPolicy: sp => sp.get('renewal_policy'),
        publishStatus: sp => sp.get('publish_status'),
        buyButtonText: (sp) => getBuyButtonTextFromOffering(sp),
        tracks: async (sp) => {
          if (!sp) return []
          const accessGrants = sp.get('access_grants')
          if (!accessGrants) return []

          // Parse accessGrants (might be string or object)
          let grants = {}
          if (typeof accessGrants === 'string') {
            try {
              grants = JSON.parse(accessGrants)
            } catch {
              return []
            }
          } else {
            grants = accessGrants
          }

          // Extract all trackIds from all groups
          const trackIds = []
          if (grants.trackIds && Array.isArray(grants.trackIds)) {
            trackIds.push(...grants.trackIds.map(id => parseInt(id)))
          }

          if (trackIds.length === 0) return []

          // Fetch tracks
          const tracks = await Track.where('id', 'in', trackIds).fetchAll()
          return tracks.models || []
        },
        roles: async (sp) => {
          if (!sp) return []
          const accessGrants = sp.get('access_grants')
          if (!accessGrants) return []

          let grants = {}
          if (typeof accessGrants === 'string') {
            try {
              grants = JSON.parse(accessGrants)
            } catch {
              return []
            }
          } else {
            grants = accessGrants
          }

          const groupRoleIds = []
          if (grants.groupRoleIds && Array.isArray(grants.groupRoleIds)) {
            groupRoleIds.push(...grants.groupRoleIds.map(id => parseInt(id)))
          }

          if (groupRoleIds.length === 0) return []

          const roles = await GroupRole.where('id', 'in', groupRoleIds).fetchAll()
          return roles.models || []
        }
      }
    },

    ContentAccess: {
      model: ContentAccess,
      isDefaultTypeForTable: true,
      attributes: [
        'id',
        'created_at',
        'updated_at',
        'user_id',
        'granted_by_group_id',
        'group_id',
        'track_id',
        'group_role_id',
        'access_type',
        'stripe_session_id',
        'stripe_subscription_id',
        'status',
        'granted_by_id',
        'expires_at',
        'metadata'
      ],
      relations: [
        'user',
        'grantedByGroup',
        'group',
        { product: { alias: 'offering', typename: 'StripeOffering' } },
        'track',
        'groupRole',
        'grantedBy'
      ],
      // The root contentAccess resolver checks that the user administers every group in groupIds
      fetchMany: (args) => ContentAccess.query(filterAndSortContentAccess({ ...args, sortBy: args.sortBy || 'created_at' })),
      getters: {
        userId: ca => ca.get('user_id'),
        grantedByGroupId: ca => ca.get('granted_by_group_id'),
        groupId: ca => ca.get('group_id'),
        offeringId: ca => ca.get('product_id'),
        trackId: ca => ca.get('track_id'),
        groupRoleId: ca => ca.get('group_role_id'),
        accessType: ca => ca.get('access_type'),
        stripeSessionId: ca => ca.get('stripe_session_id'),
        stripeSubscriptionId: ca => ca.get('stripe_subscription_id'),
        grantedById: ca => ca.get('granted_by_id'),
        subscriptionCancelAtPeriodEnd: ca => {
          const metadata = ca.get('metadata') || {}
          return metadata.subscription_cancel_at_period_end === true
        },
        subscriptionPeriodEnd: ca => {
          const metadata = ca.get('metadata') || {}
          return metadata.subscription_period_end ? new Date(metadata.subscription_period_end) : null
        },
        subscriptionCancellationScheduledAt: ca => {
          const metadata = ca.get('metadata') || {}
          return metadata.subscription_cancellation_scheduled_at ? new Date(metadata.subscription_cancellation_scheduled_at) : null
        },
        subscriptionCancelReason: ca => {
          const metadata = ca.get('metadata') || {}
          return metadata.subscription_cancel_reason || null
        }
      }
    },

    EmailEnabledTester: {
      model: EmailEnabledTester,
      attributes: [
        'id',
        'user_id',
        'created_at',
        'updated_at'
      ],
      relations: [
        { user: { alias: 'user' } }
      ],
      getters: {
        userId: e => e.get('user_id'),
        createdAt: e => e.get('created_at'),
        updatedAt: e => e.get('updated_at')
      }
    },

    SiteBanner: {
      model: SiteBanner,
      attributes: [
        'id',
        'title',
        'text',
        'type',
        'show_to_new_users',
        'created_at',
        'updated_at'
      ],
      relations: [
        { creator: { alias: 'creator' } }
      ],
      getters: {
        actionText: b => b.get('action_text'),
        actionUrl: b => b.get('action_url'),
        publishedAt: b => b.get('published_at'),
        unpublishedAt: b => b.get('unpublished_at'),
        createdAt: b => b.get('created_at'),
        updatedAt: b => b.get('updated_at'),
        dismissedCount: b => SiteBanner.dismissedCount(b.get('id'))
      }
    },

    // A contribution to Hylo's Open Collective, as its owner sees it. No amounts (#1754).
    SupporterContribution: {
      model: OpenCollectiveOrder,
      attributes: [
        'id',
        'frequency',
        'status'
      ],
      relations: [
        { attributedGroup: { alias: 'group' } }
      ],
      getters: {
        createdAt: o => o.get('oc_created_at'),
        lastChargedAt: o => o.get('last_charged_at'),
        isIncognito: o => !!o.get('is_incognito'),
        qualifies: o => orderQualifies(o.attributes)
      }
    },

    SupporterGrant: {
      model: SupporterGrant,
      attributes: [
        'id',
        'note'
      ],
      relations: [
        { user: { alias: 'user' } },
        { group: { alias: 'group' } },
        { grantedBy: { alias: 'grantedBy' } }
      ],
      getters: {
        expiresAt: g => g.get('expires_at'),
        createdAt: g => g.get('created_at')
      }
    }
  }
}
