import { UNSUBSCRIBE_KIND, isUnsubscribeKind } from './unsubscribeKinds'

// Each email carries these tags. SendGrid reports them back as categories with a spam complaint, which is how
// Hylo knows what kind of email it was about.
const KIND = 'hylo_kind:'
const GROUP = 'hylo_group:'
const FREQUENCY = 'hylo_frequency:'

export const ESSENTIAL_TAGS = [`${KIND}essential`]

export const emailTags = ({ kind = UNSUBSCRIBE_KIND.OTHER, groupId, frequency }) => [
  KIND + kind,
  ...(groupId ? [GROUP + groupId] : []),
  ...(frequency ? [FREQUENCY + frequency] : [])
]

/** { kind, groupId, frequency } from an event's category (a string or a list). kind is null for essential or unknown email. */
export function parseEmailTags (category) {
  const tags = [category].flat().filter(tag => typeof tag === 'string')
  const valueOf = prefix => tags.find(tag => tag.startsWith(prefix))?.slice(prefix.length)
  const kind = valueOf(KIND)
  return { kind: isUnsubscribeKind(kind) ? kind : null, groupId: valueOf(GROUP), frequency: valueOf(FREQUENCY) }
}
