/* global Group */
import { designViewTurnInChildProcess } from '../designedViewDesign'
import { buildGroupDigest, describePickedPosts, digestPostIds, formatGroupDigest, formatPickedPosts } from '../groupDigest'
import { recordAiUsage } from '../metering'

/**
 * The background job behind designGroupViewTurn (see lib/aiJobs.js): one turn
 * of "Design your own view". The mutation has checked the steward, the Pro
 * feature and the input; this gathers what the AI is told about the group,
 * asks it in a child process, and records the tokens it used. Its result is
 * { reply, name, view, usage }, as the mutation used to return.
 */
export async function runDesignViewTurn ({ messages, currentView = null, images = [], documents = [], postIds = [] }, { jobId, userId, groupId }, deps = {}) {
  const group = await Group.find(groupId)
  if (!group) throw new Error('Group not found')

  const digest = await (deps.buildDigest || buildGroupDigest)(group)
  const pickedPosts = await (deps.describePosts || describePickedPosts)(group.id, postIds || [])

  let result
  try {
    result = await (deps.designTurn || designViewTurnInChildProcess)({
      group: { name: group.get('name'), description: group.get('description') || group.get('purpose') || '' },
      // What the group is for and what it holds, so the page fits it (titles and counts only)
      groupSummary: formatGroupDigest(digest),
      // Posts the steward picked to build the page around, and every post the AI may show parts of
      pickedPostsSummary: formatPickedPosts(pickedPosts),
      allowedPostIds: [...new Set([...digestPostIds(digest), ...pickedPosts.map(post => post.id)])],
      messages,
      currentView,
      images,
      documents
    })
  } catch (err) {
    throw new Error(`The design could not be made: ${err.message}`)
  }
  await recordAiUsage({ groupId: group.id, userId, feature: 'designed_views', usage: result?.usage, reference: `ai-job:${jobId}` })
  return result
}

export default function designViewTurn (input, context) {
  return runDesignViewTurn(input, context)
}
