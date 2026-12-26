import { runAssistantTurn } from '../../api/graphql/mutations/group_assistant'

/**
 * The background job behind askGroupAssistant (see lib/aiJobs.js): Axl's
 * answer to a steward's message in the thread. See runAssistantTurn.
 */
export default function groupAssistantTurn (input, context) {
  return runAssistantTurn(input, context)
}
