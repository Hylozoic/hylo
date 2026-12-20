import { runGroupQuestion } from '../../api/graphql/mutations/group_assistant'

/**
 * The background job behind askGroupQuestion (see lib/aiJobs.js):
 * Ask Axl: a member's question about the group. See runGroupQuestion.
 */
export default function memberQuestion (input, context) {
  return runGroupQuestion(input, context)
}
