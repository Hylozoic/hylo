import { runChatSummary } from '../../api/graphql/mutations/group_assistant'

/**
 * The background job behind summarizeGroupChat (see lib/aiJobs.js):
 * "Catch me up" in a chat room: a summary of the chat for a member. See runChatSummary.
 */
export default function memberChatSummary (input, context) {
  return runChatSummary(input, context)
}
