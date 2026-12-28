import { homeRoutePathForView } from '@hylo/navigation'

/** Merge menu patch fields onto a view row (deep-merge linkedGroup when present). */
function mergeViewMenuPatch (view, updates) {
  if (!updates) return view
  // Skip undefined so a last-read patch cannot wipe type/order/linkedGroup
  // (spreading `{ linkedGroup: undefined }` would hide the space from the menu).
  const definedUpdates = Object.fromEntries(
    Object.entries(updates).filter(([, value]) => value !== undefined)
  )
  const merged = { ...view, ...definedUpdates }
  if (definedUpdates.linkedGroup) {
    merged.linkedGroup = { ...(view.linkedGroup || {}), ...definedUpdates.linkedGroup }
  } else if (view.type === 'space' && view.linkedGroup) {
    merged.linkedGroup = view.linkedGroup
  }
  return merged
}

/** Merge display fields from Redux into a local list, preserving local order. */
function mergeViewFromSource (localView, sourceView) {
  const merged = { ...localView, ...sourceView }
  if (sourceView.linkedGroup || localView.linkedGroup) {
    const localGroup = localView.linkedGroup || {}
    const sourceGroup = sourceView.linkedGroup || {}
    const localItems = localGroup.groupViews?.items
    const sourceItems = sourceGroup.groupViews?.items

    merged.linkedGroup = { ...localGroup, ...sourceGroup }
    if (localItems && sourceItems) {
      merged.linkedGroup.groupViews = {
        items: mergeOrderedViewsFromSource(localItems, sourceItems)
      }
    } else if (sourceItems) {
      merged.linkedGroup.groupViews = { items: sourceItems }
    }
  }
  return merged
}

/** Sort views with ordered items first (by order), then hidden (order = null) at the end. */
export function sortViewsByMenuOrder (views) {
  return [...(views || [])].sort((a, b) => {
    if (a.order == null && b.order == null) return 0
    if (a.order == null) return 1
    if (b.order == null) return -1
    return a.order - b.order
  })
}

/** Merge Redux view rows into a local ordered list (full replace when IDs change). */
export function mergeOrderedViewsFromSource (localViews, sourceViews) {
  const source = sourceViews || []
  const sourceIds = source.map(v => String(v.id)).join(',')
  const localIds = (localViews || []).map(v => String(v.id)).join(',')

  if (sourceIds !== localIds) {
    return sortViewsByMenuOrder(source)
  }

  const byId = new Map(source.map(v => [String(v.id), v]))
  return (localViews || []).map(localView => {
    const sourceView = byId.get(String(localView.id))
    return sourceView ? mergeViewFromSource(localView, sourceView) : localView
  })
}

/** Patch fields on a view in a group's embedded menu (or nested space menu). */
export function updateGroupViewInMenu (group, viewId, updates) {
  if (!group || !viewId || !updates) return

  const patchItems = (items) => (items || []).map(view =>
    String(view.id) === String(viewId) ? mergeViewMenuPatch(view, updates) : view
  )

  const items = group.groupViews?.items || []
  let changed = false
  const newItems = items.map(view => {
    if (String(view.id) === String(viewId)) {
      changed = true
      return mergeViewMenuPatch(view, updates)
    }
    if (view.type === 'space' && view.linkedGroup?.groupViews?.items) {
      const spaceItems = patchItems(view.linkedGroup.groupViews.items)
      if (spaceItems.some((item, index) => item !== view.linkedGroup.groupViews.items[index])) {
        changed = true
        return {
          ...view,
          linkedGroup: {
            ...view.linkedGroup,
            groupViews: { items: structuredClone(spaceItems) }
          }
        }
      }
    }
    return view
  })

  if (changed) {
    group.update({ groupViews: { items: structuredClone(newItems) } })
  }
}

/**
 * Patch a view id across every loaded group's menu — including when the view lives
 * inside a parent's type=space linkedGroup.groupViews (ContextMenu reads that copy).
 */
export function updateGroupViewInAllMenus (groups, viewId, updates) {
  if (!viewId || !updates) return
  const list = typeof groups?.toModelArray === 'function'
    ? groups.toModelArray()
    : (groups || [])
  list.forEach(group => updateGroupViewInMenu(group, viewId, updates))
}

/** Append a newly created view to the end of a group's embedded menu list. */
export function appendGroupViewToMenu (group, newView) {
  if (!group || !newView?.id) return
  const items = group.groupViews?.items || []
  if (items.some(view => String(view.id) === String(newView.id))) return
  const maxOrder = items.reduce((max, view) => {
    if (view.order == null) return max
    return Math.max(max, view.order)
  }, -1)
  const viewWithOrder = { ...newView, order: newView.order ?? maxOrder + 1 }
  group.update({ groupViews: { items: structuredClone([...items, viewWithOrder]) } })
}

/**
 * Optimistically hide (order = null) or show (append) a view in the embedded menu.
 * When hiding, compact remaining ordered views to contiguous 0..n.
 * Also updates nested space menus under type=space linkedGroup.groupViews.
 */
export function setGroupViewHiddenInMenu (group, viewId, hidden) {
  if (!group || !viewId) return

  const applyToItems = (items) => {
    const list = items || []
    const target = list.find(view => String(view.id) === String(viewId))
    if (!target) return null

    if (hidden) {
      if (target.order === 0 || target.order == null) return null
      const remaining = list
        .filter(view => String(view.id) !== String(viewId) && view.order != null)
        .sort((a, b) => a.order - b.order)
        .map((view, index) => ({ ...view, order: index }))
      const hiddenView = { ...target, order: null }
      const otherHidden = list.filter(view =>
        String(view.id) !== String(viewId) && view.order == null
      )
      return [...remaining, ...otherHidden, hiddenView]
    }

    if (target.order != null) return null
    const maxOrder = list.reduce((max, view) => {
      if (view.order == null) return max
      return Math.max(max, view.order)
    }, -1)
    return list.map(view =>
      String(view.id) === String(viewId) ? { ...view, order: maxOrder + 1 } : view
    )
  }

  const items = group.groupViews?.items || []
  const topLevel = applyToItems(items)
  if (topLevel) {
    group.update({ groupViews: { items: structuredClone(topLevel) } })
    return
  }

  // Nested space menus
  let changed = false
  const newItems = items.map(view => {
    if (view.type !== 'space' || !view.linkedGroup?.groupViews?.items) return view
    const nested = applyToItems(view.linkedGroup.groupViews.items)
    if (!nested) return view
    changed = true
    return {
      ...view,
      linkedGroup: {
        ...view.linkedGroup,
        groupViews: { items: structuredClone(nested) }
      }
    }
  })
  if (changed) {
    group.update({ groupViews: { items: structuredClone(newItems) } })
  }
}

/**
 * Hide/show a view across every loaded group's menu — including nested under a
 * parent's type=space linkedGroup.groupViews (ContextMenu expanded spaces read that copy).
 */
export function setGroupViewHiddenInAllMenus (groups, viewId, hidden) {
  if (!viewId || typeof hidden !== 'boolean') return
  const list = typeof groups?.toModelArray === 'function'
    ? groups.toModelArray()
    : (groups || [])
  list.forEach(group => setGroupViewHiddenInMenu(group, viewId, hidden))
}

/** Remove a view from a group's embedded menu list (or nested space menu). */
export function removeGroupViewFromMenu (group, viewId) {
  if (!group || !viewId) return
  const items = group.groupViews?.items || []
  const topLevel = items.filter(view => String(view.id) !== String(viewId))
  if (topLevel.length !== items.length) {
    group.update({ groupViews: { items: structuredClone(topLevel) } })
    return
  }

  let changed = false
  const newItems = items.map(view => {
    if (view.type !== 'space' || !view.linkedGroup?.groupViews?.items) return view
    const nested = view.linkedGroup.groupViews.items.filter(
      nestedView => String(nestedView.id) !== String(viewId)
    )
    if (nested.length === view.linkedGroup.groupViews.items.length) return view
    changed = true
    return {
      ...view,
      linkedGroup: {
        ...view.linkedGroup,
        groupViews: { items: structuredClone(nested) }
      }
    }
  })
  if (changed) {
    group.update({ groupViews: { items: structuredClone(newItems) } })
  }
}

/**
 * Remove a view across every loaded group's menu — including nested space menus.
 */
export function removeGroupViewFromAllMenus (groups, viewId) {
  if (!viewId) return
  const list = typeof groups?.toModelArray === 'function'
    ? groups.toModelArray()
    : (groups || [])
  list.forEach(group => removeGroupViewFromMenu(group, viewId))
}

/**
 * Sync a space's acceptedPostTypes onto the space Group and every embedded copy
 * (parent menu linkedGroup + parent.spaces list) so typed-view filters update immediately.
 */
export function syncAcceptedPostTypesInMenus (groups, spaceId, acceptedPostTypes) {
  if (!spaceId || acceptedPostTypes === undefined) return
  const list = typeof groups?.toModelArray === 'function'
    ? groups.toModelArray()
    : (groups || [])

  list.forEach(group => {
    if (!group) return

    if (String(group.id) === String(spaceId)) {
      group.update({ acceptedPostTypes })
    }

    const menuItems = group.groupViews?.items
    if (menuItems?.length) {
      let menuChanged = false
      const newMenuItems = menuItems.map(view => {
        if (view.type !== 'space' || String(view.linkedGroup?.id) !== String(spaceId)) return view
        menuChanged = true
        return {
          ...view,
          linkedGroup: {
            ...view.linkedGroup,
            acceptedPostTypes
          }
        }
      })
      if (menuChanged) {
        group.update({ groupViews: { items: structuredClone(newMenuItems) } })
      }
    }

    const spaces = group.spaces?.items || group.spaces
    if (Array.isArray(spaces) && spaces.length) {
      let spacesChanged = false
      const newSpaces = spaces.map(space => {
        if (String(space?.id) !== String(spaceId)) return space
        spacesChanged = true
        return { ...space, acceptedPostTypes }
      })
      if (spacesChanged) {
        if (group.spaces?.items) {
          group.update({ spaces: { ...group.spaces, items: structuredClone(newSpaces) } })
        } else {
          group.update({ spaces: structuredClone(newSpaces) })
        }
      }
    }
  })
}

/**
 * Merge a reordered in-menu list with existing off-menu views (order = null).
 * Reorder UIs only pass ordered rows; replacing the whole blob would wipe off-menu spaces.
 */
export function mergeReorderedWithHidden (existingItems, reorderedItems) {
  const itemsWithOrder = (reorderedItems || []).map((view, index) => ({ ...view, order: index }))
  const orderedIds = new Set(itemsWithOrder.map(view => String(view.id)))
  const hidden = (existingItems || []).filter(view =>
    view.order == null && !orderedIds.has(String(view.id))
  )
  return [...itemsWithOrder, ...hidden]
}

/** Write a reordered view list into a Group's embedded groupViews (or nested space views). */
export function applyGroupViewsOrder ({ group, parentGroupId, targetGroupId, reorderedItems, updateHomeRoute = false }) {
  if (!group) return

  if (String(parentGroupId) === String(targetGroupId)) {
    const merged = mergeReorderedWithHidden(group.groupViews?.items, reorderedItems)
    const updates = { groupViews: { items: structuredClone(merged) } }
    if (updateHomeRoute && merged[0]) {
      updates.homeRoute = homeRoutePathForView(merged[0])
    }
    group.update(updates)
    return
  }

  const items = group.groupViews?.items || []
  const newItems = items.map(view => {
    if (view.type === 'space' && String(view.linkedGroup?.id) === String(targetGroupId)) {
      const merged = mergeReorderedWithHidden(view.linkedGroup?.groupViews?.items, reorderedItems)
      return {
        ...view,
        linkedGroup: {
          ...view.linkedGroup,
          groupViews: { items: structuredClone(merged) }
        }
      }
    }
    return view
  })
  group.update({ groupViews: { items: structuredClone(newItems) } })
}

/** Rename the submissions view inside a menu list when the unit term changes. */
function withSubmissionViewName (items, plural) {
  if (!plural || !items?.length) return items
  return items.map(view => view.type === 'funding-round-submissions'
    ? { ...view, name: plural }
    : view)
}

/**
 * Syncs funding-round fields onto embedded Group.fundingRound blobs used by menus
 * (parent groupViews.linkedGroup.fundingRound, space Group.fundingRound, spaces list).
 */
export function syncFundingRoundEmbeddedData (session, fundingRoundId, patch) {
  if (!session?.Group || !fundingRoundId || !patch) return

  const cleanPatch = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined)
  )
  if (Object.keys(cleanPatch).length === 0) return

  const roundModel = session.FundingRound?.idExists?.(fundingRoundId)
    ? session.FundingRound.withId(fundingRoundId)
    : null
  const ownerGroupId = roundModel?.ref?.group
  const plural = cleanPatch.submissionDescriptorPlural

  session.Group.all().toModelArray().forEach(group => {
    const updates = {}
    const isOwner = ownerGroupId && String(group.id) === String(ownerGroupId)
    const matchesRound = group.fundingRound && String(group.fundingRound.id) === String(fundingRoundId)

    if (isOwner || matchesRound) {
      updates.fundingRound = { id: String(fundingRoundId), ...(group.fundingRound || {}), ...cleanPatch }
    }

    const menuItems = group.groupViews?.items
    if (menuItems?.length) {
      let menuChanged = false
      const newMenuItems = menuItems.map(view => {
        if (isOwner && view.type === 'funding-round-submissions' && plural) {
          menuChanged = true
          return { ...view, name: plural }
        }
        if (view.type !== 'space' || !view.linkedGroup) return view
        const linked = view.linkedGroup
        const linkedIsRound = linked.fundingRound && String(linked.fundingRound.id) === String(fundingRoundId)
        const linkedIsOwner = ownerGroupId && String(linked.id) === String(ownerGroupId)
        if (!linkedIsRound && !linkedIsOwner) return view
        menuChanged = true
        const linkedViews = linked.groupViews?.items
        return {
          ...view,
          linkedGroup: {
            ...linked,
            fundingRound: { id: String(fundingRoundId), ...(linked.fundingRound || {}), ...cleanPatch },
            ...(plural && linkedViews
              ? { groupViews: { ...linked.groupViews, items: withSubmissionViewName(linkedViews, plural) } }
              : {})
          }
        }
      })
      if (menuChanged) {
        updates.groupViews = { items: structuredClone(newMenuItems) }
      }
    }

    const spaces = group.spaces?.items || group.spaces
    if (Array.isArray(spaces) && spaces.length) {
      let spacesChanged = false
      const newSpaces = spaces.map(space => {
        const isThisRound = space?.fundingRound && String(space.fundingRound.id) === String(fundingRoundId)
        const isOwnerSpace = ownerGroupId && String(space?.id) === String(ownerGroupId)
        if (!isThisRound && !isOwnerSpace) return space
        spacesChanged = true
        return {
          ...space,
          fundingRound: { id: String(fundingRoundId), ...(space.fundingRound || {}), ...cleanPatch }
        }
      })
      if (spacesChanged) {
        updates.spaces = group.spaces?.items
          ? { ...group.spaces, items: structuredClone(newSpaces) }
          : structuredClone(newSpaces)
      }
    }

    if (Object.keys(updates).length > 0) {
      group.update(updates)
    }
  })
}

/** Keep loaded view posts and filter fields when groupViews are refreshed without collectionPosts/pinnedPosts/topics. */
export function preserveViewLoadedPosts (existingItems, newItems) {
  if (!existingItems?.length || !newItems?.length) return newItems

  const existingById = new Map(existingItems.map(view => [String(view.id), view]))

  return newItems.map(newView => {
    const existing = existingById.get(String(newView.id))
    if (!existing) return newView

    const merged = { ...newView }
    // A just-advanced last-read can lose to an in-flight fetchGroupViews that still
    // has the old cursor and unread count — keep the newer local position.
    const existingLastRead = parseInt(existing.lastReadPostId, 10)
    const incomingLastRead = parseInt(newView.lastReadPostId, 10)
    const lastReadAdvanced = Number.isFinite(incomingLastRead) &&
      (!Number.isFinite(existingLastRead) || incomingLastRead > existingLastRead)
    if (Number.isFinite(existingLastRead) &&
        (!Number.isFinite(incomingLastRead) || existingLastRead > incomingLastRead)) {
      merged.lastReadPostId = existing.lastReadPostId
      if (existing.newPostCount !== undefined) {
        merged.newPostCount = existing.newPostCount
      }
    } else if (!lastReadAdvanced &&
        existing.newPostCount !== undefined &&
        (newView.newPostCount === undefined || newView.newPostCount < existing.newPostCount)) {
      // Parent/spaces extracts and stale fetches can replace unread with 0
      // without the user opening the view. Keep the higher local count unless
      // last-read actually moved forward.
      merged.newPostCount = existing.newPostCount
    }
    // A custom view without its topics would show every post of its types (#1841)
    for (const field of ['topics', 'link', 'pageContent']) {
      if (existing[field] !== undefined && newView[field] === undefined) {
        merged[field] = existing[field]
      }
    }
    if (existing.collectionPosts !== undefined && newView.collectionPosts === undefined) {
      merged.collectionPosts = existing.collectionPosts
    }
    if (existing.pinnedPosts !== undefined && newView.pinnedPosts === undefined) {
      merged.pinnedPosts = existing.pinnedPosts
    }
    if (newView.type === 'space' && (existing.linkedGroup || newView.linkedGroup)) {
      const existingSpaceItems = existing.linkedGroup?.groupViews?.items
      const newSpaceItems = newView.linkedGroup?.groupViews?.items
      merged.linkedGroup = { ...(existing.linkedGroup || {}), ...(newView.linkedGroup || {}) }
      if (existingSpaceItems?.length && newSpaceItems?.length) {
        merged.linkedGroup.groupViews = {
          items: preserveViewLoadedPosts(existingSpaceItems, newSpaceItems)
        }
      } else if (existingSpaceItems?.length && !newSpaceItems) {
        merged.linkedGroup.groupViews = { items: existingSpaceItems }
      }
    }
    return merged
  })
}
