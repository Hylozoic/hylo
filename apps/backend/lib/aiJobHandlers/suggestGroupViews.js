/* global Group */
import { suggestViewsTurnInChildProcess } from '../designedViewDesign'
import { buildGroupDigest, formatGroupDigest } from '../groupDigest'
import { recordAiUsage } from '../metering'

/**
 * The background job behind suggestGroupViews (see lib/aiJobs.js): ideas for
 * views that would help a group grow, from what lib/groupDigest.js tells the
 * AI about it. Its result is { reply, suggestions: [{ name, why, prompt }], usage }.
 */
export async function runSuggestGroupViews (input, { jobId, userId, groupId }, deps = {}) {
  const group = await Group.find(groupId)
  if (!group) throw new Error('Group not found')

  let result
  try {
    const groupSummary = formatGroupDigest(await (deps.buildDigest || buildGroupDigest)(group))
    result = await (deps.suggestTurn || suggestViewsTurnInChildProcess)({ groupSummary })
  } catch (err) {
    throw new Error(`Suggestions could not be made: ${err.message}`)
  }
  await recordAiUsage({ groupId: group.id, userId, feature: 'designed_views', usage: result?.usage, reference: `ai-job:${jobId}` })
  return result
}

export default function suggestGroupViews (input, context) {
  return runSuggestGroupViews(input, context)
}
