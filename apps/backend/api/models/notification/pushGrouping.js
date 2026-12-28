import { v5 as uuidv5 } from 'uuid'

// Fixed namespace for push idempotency keys. Changing it would let a push that is being retried
// go out a second time.
const PUSH_KEY_NAMESPACE = '6f0c1f0e-6f0b-4f43-9a51-0f8a8b0a1871'

const MAX_FIRST_LINE_LENGTH = 140

/**
 * How a push about a group looks and stacks on the phone. Used at send time only, never stored.
 * - heading: the group or space name
 * - groupKey: pushes with the same key stack together. A space stacks with its parent group.
 * - collapseKey: a later push with the same key replaces the earlier one. Chat rooms only, so
 *   mentions and direct messages are never replaced.
 *
 * @param {Group} [group] - the group or space the push is about
 * @param {object} [options]
 * @param {boolean} [options.collapse] - true for chat room pushes
 */
export function pushGroupingFor (group, { collapse = false } = {}) {
  if (!group) return {}
  const stackId = (group.get('type') === 'space' && group.get('parent_id')) || group.id
  return {
    heading: group.get('name'),
    groupKey: `group-${stackId}`,
    ...(collapse && { collapseKey: `chat-${group.id}` })
  }
}

/**
 * The key OneSignal uses to recognise a push it has already accepted: every attempt at the same
 * push has the same key, so a retry after a lost answer isn't sent twice. OneSignal requires a UUID.
 */
export function pushIdempotencyKey (...parts) {
  return uuidv5(parts.join(':'), PUSH_KEY_NAMESPACE)
}

/** The first non-empty line of a text, cut to 140 characters. */
export function firstLine (text) {
  const line = (text || '').split(/\r?\n/).map(l => l.trim()).find(l => l) || ''
  const characters = Array.from(line)
  if (characters.length <= MAX_FIRST_LINE_LENGTH) return line
  return characters.slice(0, MAX_FIRST_LINE_LENGTH - 1).join('').trimEnd() + '…'
}
