import { GraphQLError } from 'graphql'
import { notifyGroupUpdated } from './notifyGroupUpdated'
import { designedViewPostIds, recountPostTypesForView, TextHelpers, validateDesignedView } from '@hylo/shared'
import {
  designViewTurnInChildProcess,
  isViewDesignConfigured,
  normalizeDesignDocuments,
  normalizeDesignImages,
  normalizeDesignMessages,
  suggestViewsTurnInChildProcess
} from '../../../lib/designedViewDesign'
import { buildGroupDigest, describePickedPosts, digestPostIds, formatGroupDigest, formatPickedPosts, postIdsInGroup } from '../../../lib/groupDigest'
import { isHyloHostedUrl } from '../../../lib/uploader/rehostRemoteMedia'
import { recordAiUsage, requireAllowance } from '../../../lib/metering'
import RedisClient from '../../services/RedisClient'
import HyloProService from '../../services/HyloProService'
import {
  designMessageAuthorIds,
  MAX_DESIGN_SESSION_BYTES,
  normalizeDesignSessionDraft,
  normalizeStoredDesignMessages,
  presentDesignSession
} from '../../../lib/designedViewSessions'

// Spaces & Views mutations — see docs/spaces-and-views-engineering-spec.md section 4.4

/** node-pg binds a JS array as a Postgres array type; in jsonb that becomes `{}` for []. */
function topicsForJsonb (topics) {
  return JSON.stringify(topics ?? [])
}

/** Adds https:// to a stored link when the user omitted a scheme. */
function sanitizedLink (link) {
  if (link === undefined) return undefined
  if (link == null || link === '') return link
  const trimmed = String(link).trim()
  return TextHelpers.sanitizeURL(trimmed) || trimmed
}

async function requireAdmin (userId, groupId, action) {
  const responsibilities = await Responsibility.fetchForUserAndGroupAsStrings(userId, groupId)
  if (!responsibilities.includes(Responsibility.constants.RESP_ADMINISTRATION)) {
    throw new GraphQLError(`You don't have permission to ${action} for this group`)
  }
}

/** Admins and content moderators can curate posts in collection views. */
async function requireAdminOrManageContent (userId, groupId, action) {
  const responsibilities = await Responsibility.fetchForUserAndGroupAsStrings(userId, groupId)
  const { RESP_ADMINISTRATION, RESP_MANAGE_CONTENT } = Responsibility.constants
  if (!responsibilities.includes(RESP_ADMINISTRATION) && !responsibilities.includes(RESP_MANAGE_CONTENT)) {
    throw new GraphQLError(`You don't have permission to ${action} for this group`)
  }
}

/**
 * Designed views are the `designedViews` Hylo Pro feature (decision Q-82 on #1782): designing,
 * creating and changing one need it. A view made while the group had it keeps showing after it
 * lapses, and can still be renamed, moved or deleted, but its design can't be changed (Q-25).
 * Refused with HYLO_PRO_REQUIRED (no Pro) or HYLO_PRO_FEATURE_REQUIRED (a plan without it).
 */
async function requireDesignedViews (groupId) {
  const group = await Group.find(groupId)
  if (!group) throw new GraphQLError('Group not found')
  await HyloProService.requireProFeature(group, 'designedViews')
  return group
}

/**
 * The settings to store for a designed view: only its design, checked against
 * the block format so nothing but known blocks is ever saved.
 */
async function designedViewSettings (settings, groupId) {
  const { view, errors } = validateDesignedView(settings?.design)
  if (errors.length > 0) throw new GraphQLError(`Invalid design: ${errors.slice(0, 5).join('; ')}`)
  // A page may only show posts from its own group
  const postIds = designedViewPostIds(view)
  if (postIds.length > 0) {
    const inGroup = await postIdsInGroup(groupId, postIds)
    const missing = postIds.filter(id => !inGroup.includes(id))
    if (missing.length > 0) throw new GraphQLError(`Invalid design: post ${missing.join(', ')} is not in this group`)
  }
  return { design: view }
}

// How many posts a steward can pick for the AI to build a page around
const MAX_PICKED_POSTS = 6

export async function createGroupView ({ userId, groupId, type, name, icon, settings, link, pageContent, topics, orderInFrontOfViewId, addToEnd, linkedGroupId, postId, viewUserId, hidden, context }) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!groupId) throw new GraphQLError('No groupId passed into function')
  if (!type) throw new GraphQLError('No type passed into function')

  await requireAdmin(userId, groupId, 'create views')

  if (type === GroupView.Type.DESIGNED) {
    await requireDesignedViews(groupId)
    settings = await designedViewSettings(settings, groupId)
  }

  // Only space rows can live off-menu (More Spaces). Views are in the menu or deleted.
  if (hidden && type !== GroupView.Type.SPACE) {
    throw new GraphQLError('Only spaces can be added off-menu')
  }

  const attrs = {
    group_id: groupId,
    type,
    name,
    icon,
    settings,
    link: sanitizedLink(link),
    page_content: pageContent,
    topics: topicsForJsonb(topics),
    linked_group_id: linkedGroupId,
    post_id: postId,
    user_id: viewUserId
  }

  const view = await (hidden
    ? GroupView.createOffMenu(attrs)
    : GroupView.appendToMenu(attrs)
  ).catch(err => {
    throw new GraphQLError(`Creation of view failed: ${err.message}`)
  })

  if (!hidden && orderInFrontOfViewId) {
    await GroupView.reorder({ id: view.id, orderInFrontOfViewId, addToEnd })
  }

  const group = await Group.find(groupId)
  if (type === GroupView.Type.TASKS) await acceptTasks(group)
  notifyGroupUpdated(context, group, groupId)

  return GroupView.where({ id: view.id }).fetch()
}

/**
 * A Tasks view (the kanban board) is only shown in groups that accept tasks. Adding one to a
 * group whose post types are limited adds task to them, so the new view shows and people can
 * add tasks to it. A group with no limit (null) already accepts every type.
 */
async function acceptTasks (group) {
  const accepted = group?.get('accepted_post_types')
  if (!Array.isArray(accepted) || accepted.includes(Post.Type.TASK)) return
  await group.save({ accepted_post_types: [...accepted, Post.Type.TASK] }, { patch: true })
}

export async function updateGroupView ({ userId, id, name, icon, settings, link, pageContent, topics, orderInFrontOfViewId, addToEnd, context }) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!id) throw new GraphQLError('No view id passed into function')

  const view = await GroupView.where({ id }).fetch()
  if (!view) throw new GraphQLError('View not found')

  const groupId = view.get('group_id')
  const responsibilities = await Responsibility.fetchForUserAndGroupAsStrings(userId, groupId)
  const { RESP_ADMINISTRATION, RESP_MANAGE_CONTENT } = Responsibility.constants
  const isAdmin = responsibilities.includes(RESP_ADMINISTRATION)
  const incomingSettings = settings
  const hasOtherViewFields = name !== undefined || icon !== undefined || link !== undefined ||
    pageContent !== undefined || topics !== undefined || orderInFrontOfViewId || addToEnd
  const isSpaceCollectionSpaceIdsUpdate = view.get('type') === GroupView.Type.SPACE_COLLECTION &&
    incomingSettings != null &&
    Array.isArray(incomingSettings.spaceIds) &&
    !hasOtherViewFields

  if (!isAdmin) {
    if (!responsibilities.includes(RESP_MANAGE_CONTENT) || !isSpaceCollectionSpaceIdsUpdate) {
      throw new GraphQLError("You don't have permission to update views for this group")
    }
  }

  if (view.get('type') === GroupView.Type.DESIGNED && settings !== undefined) {
    await requireDesignedViews(groupId)
    settings = await designedViewSettings(settings, groupId)
  }

  const changes = {}
  if (name !== undefined) changes.name = name
  if (icon !== undefined) changes.icon = icon
  if (settings !== undefined) {
    if (!isAdmin && isSpaceCollectionSpaceIdsUpdate) {
      const currentSettings = view.get('settings') || {}
      changes.settings = {
        ...currentSettings,
        spaceIds: incomingSettings.spaceIds.map(spaceId => String(spaceId))
      }
    } else {
      changes.settings = settings
    }
  }
  if (link !== undefined) changes.link = sanitizedLink(link)
  if (pageContent !== undefined) changes.page_content = pageContent
  if (topics !== undefined) changes.topics = topicsForJsonb(topics)

  await view.save({ ...changes, updated_at: new Date() }, { patch: true })
    .catch(err => {
      throw new GraphQLError(`Update of view failed: ${err.message}`)
    })

  if (orderInFrontOfViewId || addToEnd) {
    await GroupView.reorder({ id, orderInFrontOfViewId, addToEnd })
  }

  const group = await Group.find(groupId)
  notifyGroupUpdated(context, group, groupId)

  return GroupView.where({ id }).fetch()
}

export async function deleteGroupView (userId, id, context) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!id) throw new GraphQLError('No view id passed into function')

  const view = await GroupView.where({ id }).fetch()
  if (!view) throw new GraphQLError('View not found')

  const groupId = view.get('group_id')
  await requireAdmin(userId, groupId, 'delete views')

  if (view.get('order') === 0) {
    throw new GraphQLError('Cannot delete the home view — set another view as home first')
  }
  const viewType = view.get('type')
  if (['track-actions', 'funding-round-submissions'].includes(viewType)) {
    throw new GraphQLError('This view cannot be deleted')
  }

  await bookshelf.transaction(async trx => {
    await view.destroy({ transacting: trx })
    const remaining = await GroupView.findForGroup(groupId, { transacting: trx })
    await GroupView.applyOrder(remaining.map(v => Number(v.id)), { groupId, trx })
    await GroupView.syncMenuViewCount(groupId, { transacting: trx })
  }).catch(err => {
    throw new GraphQLError(`Deletion of view failed: ${err.message}`)
  })

  const group = await Group.find(groupId)
  notifyGroupUpdated(context, group, groupId)

  return { success: true }
}

export async function reorderGroupView (userId, id, orderInFrontOfViewId, addToEnd, context) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!id) throw new GraphQLError('No view id passed into function')

  const view = await GroupView.where({ id }).fetch()
  if (!view) throw new GraphQLError('View not found')

  const groupId = view.get('group_id')
  await requireAdmin(userId, groupId, 'reorder views')

  await GroupView.reorder({ id, orderInFrontOfViewId, addToEnd })
    .catch(err => {
      throw new GraphQLError(`Reordering of view failed: ${err.message}`)
    })

  const group = await Group.find(groupId)
  notifyGroupUpdated(context, group, groupId)

  return { success: true }
}

/**
 * Hide or show a space in the parent group's menu.
 * Hidden spaces keep their content (order = null) and appear in More Spaces.
 * Showing appends the space to the end of the ordered menu.
 * Views cannot be hidden — delete them instead.
 */
export async function setGroupViewHidden (userId, id, hidden, context) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!id) throw new GraphQLError('No view id passed into function')
  if (typeof hidden !== 'boolean') throw new GraphQLError('hidden must be a boolean')

  const view = await GroupView.where({ id }).fetch()
  if (!view) throw new GraphQLError('View not found')

  if (view.get('type') !== GroupView.Type.SPACE) {
    throw new GraphQLError('Only spaces can be hidden from the menu')
  }

  const groupId = view.get('group_id')
  await requireAdmin(userId, groupId, 'update views')

  const currentOrder = view.get('order')

  if (hidden) {
    if (currentOrder === 0) {
      throw new GraphQLError('Cannot hide the home view — set another view as home first')
    }
    if (currentOrder == null) {
      return view
    }

    await bookshelf.transaction(async trx => {
      await view.save({ order: null, updated_at: new Date() }, { patch: true, transacting: trx })
      const remaining = await GroupView.findForGroup(groupId, { transacting: trx })
      const ids = remaining.map(v => Number(v.id))
      await GroupView.applyOrder(ids, { groupId, trx })
      await GroupView.syncMenuViewCount(groupId, { transacting: trx })
    })
  } else {
    if (currentOrder != null) {
      return view
    }

    const maxOrderRow = await bookshelf.knex('group_views')
      .where({ group_id: groupId })
      .whereNotNull('order')
      .max('order as max_order')
      .first()
    const nextOrder = maxOrderRow && maxOrderRow.max_order != null ? Number(maxOrderRow.max_order) + 1 : 0
    await view.save({ order: nextOrder, updated_at: new Date() }, { patch: true })
    await GroupView.syncMenuViewCount(groupId)
  }

  const group = await Group.find(groupId)
  notifyGroupUpdated(context, group, groupId)

  return GroupView.where({ id }).fetch()
}

export async function setHomeView (userId, viewId, groupId, context) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!viewId) throw new GraphQLError('No viewId passed into function')
  if (!groupId) throw new GraphQLError('No groupId passed into function')

  await requireAdmin(userId, groupId, "modify this group's menu")

  const view = await GroupView.where({ id: viewId }).fetch()
  if (!view || String(view.get('group_id')) !== String(groupId)) {
    throw new GraphQLError('View not found in this group')
  }

  if (GroupView.NON_NAVIGABLE_TYPES.includes(view.get('type'))) {
    throw new GraphQLError('This view cannot be set as the home view')
  }

  await GroupView.setHomeView({ id: viewId, groupId })
    .catch(err => {
      throw new GraphQLError(`Setting home view failed: ${err.message}`)
    })

  const group = await Group.find(groupId)
  notifyGroupUpdated(context, group, groupId)

  return { success: true }
}

/**
 * Update the current user's per-view unread state.
 * Sets lastReadPostId and recalculates newPostCount for that view's post types
 * (chat-visible types for chat; matching types for typed common views; 0 otherwise).
 * Returns the updated GroupView so the frontend ORM is refreshed in one round-trip.
 */
export async function updateGroupViewUser (userId, viewId, { lastReadPostId } = {}) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!viewId) throw new GraphQLError('No viewId passed into function')

  const view = await GroupView.where({ id: viewId }).fetch()
  if (!view) throw new GraphQLError('View not found')

  const viewUser = await GroupViewUser.findOrCreate(viewId, userId)
  const updates = { updated_at: new Date() }

  if (lastReadPostId != null) {
    // Socket mark-read can race createPost's transaction: the id is on the
    // client before posts is committed, which trips last_read_post_id_foreign.
    const postExists = await bookshelf.knex('posts').where('id', lastReadPostId).first('id')
    if (postExists) {
      updates.last_read_post_id = lastReadPostId
      const groupId = view.get('group_id')
      const postTypes = recountPostTypesForView(view.get('type'))

      if (!postTypes) {
        updates.new_post_count = 0
      } else {
        const newPostCount = await bookshelf.knex('posts')
          .join('groups_posts', 'posts.id', 'groups_posts.post_id')
          .where('groups_posts.group_id', groupId)
          .whereIn('posts.type', postTypes)
          .where('posts.id', '>', lastReadPostId)
          .whereNull('posts.deactivated_at')
          .count('posts.id as count')
          .then(rows => parseInt(rows[0]?.count || 0))
        updates.new_post_count = newPostCount
      }
    }
  }

  await viewUser.save(updates, { patch: true })

  await GroupMembership.syncBadgeCounts(view.get('group_id'), [userId])

  // Return the GroupView; its newPostCount/lastReadPostId resolvers re-read the updated row.
  return GroupView.where({ id: viewId }).fetch()
}

export async function markViewAsRead (userId, viewId) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!viewId) throw new GraphQLError('No viewId passed into function')

  const view = await GroupView.where({ id: viewId }).fetch()
  if (!view) throw new GraphQLError('View not found')

  await GroupViewUser.markRead(viewId, userId)
  await GroupMembership.syncBadgeCounts(view.get('group_id'), [userId])
  // Return GroupView so the frontend can refresh newPostCount/lastReadPostId in one round-trip.
  return GroupView.where({ id: viewId }).fetch()
}

/**
 * Mark every view in a group as read and clear the membership group-level badge.
 */
export async function markGroupAsRead (userId, groupId) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!groupId) throw new GraphQLError('No groupId passed into function')

  const group = await Group.find(groupId)
  if (!group) throw new GraphQLError('Group not found')

  const membership = await GroupMembership.forPair(userId, groupId).fetch()
  if (!membership) throw new GraphQLError('Not a member of this group')

  const views = await GroupView.findForGroup(groupId)
  for (const view of views.models) {
    await GroupViewUser.markRead(view.id, userId)
  }
  await GroupMembership.syncBadgeCounts(groupId, [userId])

  return group
}

export async function updateViewSettings (userId, viewId, settings) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!viewId) throw new GraphQLError('No viewId passed into function')

  const view = await GroupView.where({ id: viewId }).fetch()
  if (!view) throw new GraphQLError('View not found')

  const viewUser = await GroupViewUser.findOrCreate(viewId, userId)
  return viewUser.save({ settings, updated_at: new Date() }, { patch: true })
}

export async function addPostToView (userId, viewId, postId, order) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  const view = await GroupView.where({ id: viewId }).fetch()
  if (!view) throw new GraphQLError('View not found')

  const post = await Post.find(postId)
  if (!post) throw new GraphQLError('Post not found')

  const groupId = view.get('group_id')
  await requireAdminOrManageContent(userId, groupId, 'add posts to this view')

  const existing = await CollectionPost.find(viewId, postId)
  if (existing) return existing

  let nextOrder = order
  if (nextOrder == null) {
    const row = await bookshelf.knex('collections_posts')
      .where({ view_id: viewId })
      .select(bookshelf.knex.raw('coalesce(max("order"), -1) as max_order'))
      .first()
    nextOrder = Number(row.max_order) + 1
  }

  return CollectionPost.create({ view_id: viewId, post_id: postId, order: nextOrder, user_id: userId })
}

export async function removePostFromView (userId, viewId, postId) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  const view = await GroupView.where({ id: viewId }).fetch()
  if (!view) throw new GraphQLError('View not found')

  const groupId = view.get('group_id')
  await requireAdminOrManageContent(userId, groupId, 'remove posts from this view')

  const linkedPost = await CollectionPost.find(viewId, postId)
  if (!linkedPost) throw new GraphQLError('Not a valid post for this view')

  await linkedPost.destroy()

  return { success: true }
}

export async function reorderViewPost (userId, viewId, postId, newOrder) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  const view = await GroupView.where({ id: viewId }).fetch()
  if (!view) throw new GraphQLError('View not found')

  const groupId = view.get('group_id')
  await requireAdminOrManageContent(userId, groupId, 'reorder posts in this view')

  const linkedPost = await CollectionPost.find(viewId, postId)
  if (!linkedPost) throw new GraphQLError('Not a valid post for this view')

  const oldOrder = linkedPost.get('order')

  await bookshelf.transaction(async transacting => {
    if (oldOrder > newOrder) {
      await CollectionPost.query()
        .where({ view_id: viewId })
        .andWhere('order', '>=', newOrder)
        .andWhere('order', '<', oldOrder)
        .update({ order: bookshelf.knex.raw('?? + 1', ['order']) })
        .transacting(transacting)
    } else if (oldOrder < newOrder) {
      await CollectionPost.query()
        .where({ view_id: viewId })
        .andWhere('order', '<=', newOrder)
        .andWhere('order', '>', oldOrder)
        .update({ order: bookshelf.knex.raw('?? - 1', ['order']) })
        .transacting(transacting)
    }

    await linkedPost.save({ order: newOrder }, { transacting, patch: true })
  })

  return { success: true }
}

// Each turn is a paid model call
const DESIGN_TURNS_PER_GROUP_PER_HOUR = 60

/**
 * Counts one design turn for a group and reports whether it is within the
 * hourly limit. Fails open if Redis is unavailable.
 */
async function withinDesignTurnLimit (groupId) {
  try {
    const redis = RedisClient.create()
    const key = `ratelimit:designGroupView:group:${groupId}`
    const count = await redis.incr(key)
    if (count === 1) await redis.expire(key, 60 * 60)
    return count <= DESIGN_TURNS_PER_GROUP_PER_HOUR
  } catch (err) {
    sails.log.error(`withinDesignTurnLimit failed: ${err.message}`)
    return true
  }
}

/**
 * One turn of the "Design your own view" chat. Saves nothing: returns the AI's
 * reply, the whole page as a designed view, and the token usage and estimated
 * cost. The steward saves the page with createGroupView or updateGroupView.
 * Requires the Administration responsibility and the designedViews Pro feature.
 *
 * Cost limits: turns are counted per group per hour here (withinDesignTurnLimit). There is no
 * monthly cost cap (decision Q-26); the per-group token limit coming in #1795 plugs in next to
 * withinDesignTurnLimit, checked before the model call, with the turn's usage (returned below as
 * `usage`, input and output tokens) counted against it afterwards.
 */
export async function designGroupViewTurn ({ userId, groupId, messages, currentView, images, documents, postIds }, deps = {}) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!groupId) throw new GraphQLError('No groupId passed into function')

  await requireAdmin(userId, groupId, 'design views')
  const group = await requireDesignedViews(groupId)

  if (!(deps.isConfigured || isViewDesignConfigured)()) {
    throw new GraphQLError('Designing views with AI is not set up on this server')
  }

  // The model fetches attachments by address, so it is only pointed at files on Hylo's own storage:
  // images elsewhere can still be placed on the page but are not shown to it, and documents elsewhere are refused
  const hosted = deps.isHostedUrl || isHyloHostedUrl
  let conversation, availableImages, attachedDocuments
  try {
    conversation = normalizeDesignMessages(messages)
    availableImages = normalizeDesignImages(images).map(image => ({ ...image, visible: hosted(image.url) }))
    attachedDocuments = normalizeDesignDocuments(documents)
    if (attachedDocuments.some(document => !hosted(document.url))) throw new Error('Documents must be uploaded to Hylo before they can be read')
    if (postIds !== undefined && postIds !== null && (!Array.isArray(postIds) || postIds.length > MAX_PICKED_POSTS)) throw new Error(`A design can be built around up to ${MAX_PICKED_POSTS} posts`)
  } catch (err) {
    throw new GraphQLError(err.message)
  }

  // The current design comes from the browser, so only pass on what is valid
  let current = null
  if (currentView) {
    const { view, errors } = validateDesignedView(currentView)
    if (errors.length > 0) throw new GraphQLError(`Invalid design: ${errors.slice(0, 5).join('; ')}`)
    current = view
  }

  if (!(await (deps.withinLimit || withinDesignTurnLimit)(group.id))) {
    throw new GraphQLError('This group has used a lot of AI design in the last hour. Please try again later.')
  }

  await requireAllowance(group.id, 'ai_tokens')

  const digest = await (deps.buildDigest || buildGroupDigest)(group)
  const pickedPosts = await (deps.describePosts || describePickedPosts)(group.id, postIds || [])

  try {
    const result = await (deps.designTurn || designViewTurnInChildProcess)({
      group: { name: group.get('name'), description: group.get('description') || group.get('purpose') || '' },
      // What the group is for and what it holds, so the page fits it (titles and counts only)
      groupSummary: formatGroupDigest(digest),
      // Posts the steward picked to build the page around, and every post the AI may show parts of
      pickedPostsSummary: formatPickedPosts(pickedPosts),
      allowedPostIds: [...new Set([...digestPostIds(digest), ...pickedPosts.map(post => post.id)])],
      messages: conversation,
      currentView: current,
      images: availableImages,
      documents: attachedDocuments
    })
    await recordAiUsage({ groupId: group.id, userId, feature: 'designed_views', usage: result?.usage })
    return result
  } catch (err) {
    sails.log.error(`designGroupViewTurn failed for group ${group.id}: ${err.message}`)
    throw new GraphQLError(`The design could not be made: ${err.message}`)
  }
}

/**
 * Ideas for views that would help a group grow, based on its purpose and what
 * it already holds (see lib/groupDigest.js for exactly what the AI is shown).
 * Returns { reply, suggestions: [{ name, why, prompt }], usage }; each prompt
 * can be sent to designGroupViewTurn as the steward's first message.
 * Requires the Administration responsibility and the designedViews Pro feature; counts toward the
 * same hourly limit as design turns.
 */
export async function suggestGroupViews ({ userId, groupId }, deps = {}) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!groupId) throw new GraphQLError('No groupId passed into function')

  await requireAdmin(userId, groupId, 'design views')
  const group = await requireDesignedViews(groupId)

  if (!(deps.isConfigured || isViewDesignConfigured)()) {
    throw new GraphQLError('Designing views with AI is not set up on this server')
  }
  if (!(await (deps.withinLimit || withinDesignTurnLimit)(group.id))) {
    throw new GraphQLError('This group has used a lot of AI design in the last hour. Please try again later.')
  }

  await requireAllowance(group.id, 'ai_tokens')

  try {
    const groupSummary = formatGroupDigest(await (deps.buildDigest || buildGroupDigest)(group))
    const result = await (deps.suggestTurn || suggestViewsTurnInChildProcess)({ groupSummary })
    await recordAiUsage({ groupId: group.id, userId, feature: 'designed_views', usage: result?.usage })
    return result
  } catch (err) {
    sails.log.error(`suggestGroupViews failed for group ${group.id}: ${err.message}`)
    throw new GraphQLError(`Suggestions could not be made: ${err.message}`)
  }
}

const DESIGN_SESSIONS = 'group_view_design_sessions'
// Error code for a change made against an older version of a shared design session; the web
// reloads the session and shows its own translated message
export const DESIGN_SESSION_CHANGED = 'DESIGN_SESSION_CHANGED'

function designSessionChangedError () {
  return new GraphQLError('Another steward changed this design. Reload to see their changes.', {
    extensions: { code: DESIGN_SESSION_CHANGED }
  })
}

/**
 * Which stored design session a call is about: the one for a designed view of the group or (viewId
 * empty) for the page not added to the menu yet. Sessions are shared by the group's stewards
 * (decision V-05), so any of them may read or change one; nobody else may.
 */
async function designSessionScope (userId, groupId, viewId) {
  if (!userId) throw new GraphQLError('No userId passed into function')
  if (!groupId) throw new GraphQLError('No groupId passed into function')
  await requireAdmin(userId, groupId, 'design views')
  if (!viewId) return { groupId, viewId: null }
  const view = await GroupView.where({ id: viewId }).fetch()
  if (!view || String(view.get('group_id')) !== String(groupId) || view.get('type') !== GroupView.Type.DESIGNED) {
    throw new GraphQLError('View not found in this group')
  }
  return { groupId, viewId: view.id }
}

function whereDesignSession (query, { groupId, viewId }) {
  query.where({ group_id: groupId })
  return viewId ? query.where('view_id', viewId) : query.whereNull('view_id')
}

/** The stewards who asked something in a session, for the chat to show who asked. */
async function designSessionAuthors (messages) {
  const ids = designMessageAuthorIds(messages)
  if (ids.length === 0) return []
  const users = await bookshelf.knex('users').whereIn('id', ids).select('id', 'name', 'avatar_url')
  return users.map(user => ({ id: String(user.id), name: user.name, avatarUrl: user.avatar_url }))
}

async function presentWithAuthors (row) {
  return row ? presentDesignSession(row, await designSessionAuthors(row.messages)) : null
}

/**
 * The stored "Design your own view" session (decision Q-27) for a designed view or the new page,
 * shared by the group's stewards: { messages, draft, version, updatedAt, updatedById, authors },
 * or null. messages is the chat with Axl, each steward's message with the userId of who asked;
 * draft is the page not saved yet, or null. Reading needs only the Administration
 * responsibility, so a group whose Pro lapsed can still see its conversation.
 */
export async function groupViewDesignSession ({ userId, groupId, viewId }) {
  const scope = await designSessionScope(userId, groupId, viewId)
  return presentWithAuthors(await whereDesignSession(bookshelf.knex(DESIGN_SESSIONS), scope).first())
}

/**
 * Stores the shared design session, replacing what was there. draft null means the page matches
 * what is saved. Needs the designedViews Pro feature, like changing a design.
 *
 * version is the version the steward's browser last loaded or stored (null or 0 when it saw no
 * session). A change made against any other version is refused with DESIGN_SESSION_CHANGED, so
 * two stewards' turns or saves never overwrite each other: the second one reloads and tries again.
 */
export async function saveGroupViewDesignSession ({ userId, groupId, viewId, messages, draft, version }) {
  const scope = await designSessionScope(userId, groupId, viewId)
  await requireDesignedViews(groupId)
  const expected = version ? Number(version) : null

  const storedDraft = draft == null ? null : JSON.stringify(normalizeDesignSessionDraft(draft))

  try {
    const row = await bookshelf.transaction(async trx => {
      // Lock the row so the version check and the write happen as one
      const current = await whereDesignSession(trx(DESIGN_SESSIONS), scope).forUpdate().first()
      if ((current ? current.version : null) !== expected) throw designSessionChangedError()

      const storedMessages = JSON.stringify(normalizeStoredDesignMessages(messages, {
        userId,
        knownUserIds: designMessageAuthorIds(current?.messages)
      }))
      if (Buffer.byteLength(storedMessages) + Buffer.byteLength(storedDraft || '') > MAX_DESIGN_SESSION_BYTES) {
        throw new GraphQLError('This design is too large to keep. Save the page to keep going.')
      }

      if (current) {
        const [updated] = await trx(DESIGN_SESSIONS).where('id', current.id).update({
          messages: trx.raw('?::jsonb', [storedMessages]),
          draft: trx.raw('?::jsonb', [storedDraft]),
          version: current.version + 1,
          updated_by_id: userId,
          updated_at: trx.fn.now()
        }).returning('*')
        return updated
      }
      const [inserted] = await trx(DESIGN_SESSIONS).insert({
        group_id: scope.groupId,
        view_id: scope.viewId,
        messages: trx.raw('?::jsonb', [storedMessages]),
        draft: trx.raw('?::jsonb', [storedDraft]),
        version: 1,
        updated_by_id: userId
      }).returning('*')
      return inserted
    })
    return presentWithAuthors(row)
  } catch (err) {
    // Two stewards both started the first session for this view at once: the other one won
    if (err.code === '23505') throw designSessionChangedError()
    throw err
  }
}

/**
 * Forgets a design session (used once the new page has been added to the menu, and its
 * conversation stored with the saved view). With version, only that version is forgotten, so a
 * change another steward made in the meantime is not lost.
 */
export async function deleteGroupViewDesignSession ({ userId, groupId, viewId, version }) {
  const scope = await designSessionScope(userId, groupId, viewId)
  const query = whereDesignSession(bookshelf.knex(DESIGN_SESSIONS), scope)
  if (version) query.where('version', Number(version))
  const deleted = await query.del()
  if (version && deleted === 0 && await whereDesignSession(bookshelf.knex(DESIGN_SESSIONS), scope).first()) {
    throw designSessionChangedError()
  }
  return { success: true }
}
