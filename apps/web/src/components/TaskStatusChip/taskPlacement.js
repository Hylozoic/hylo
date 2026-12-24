/** The placement to show: the one for the group being viewed, otherwise the task's first board. */
export function taskPlacementFor (post, groupId) {
  const placements = (post?.taskPlacements || []).filter(p => p.taskStatusId)
  return placements.find(p => String(p.groupId) === String(groupId)) || placements[0] || null
}
