import { assertProFeature } from '@hylo/shared'

// Hylo Pro states in which Pro features work (the server decides the state: HyloProSubscription.proState).
// 'cancelled' is set to cancel but paid until the period ends; 'grace' is a failed payment within its
// grace period. In 'refunded', 'lapsed' and 'none' every feature is off. After a lapse what a group
// made with Pro stays but can't be changed with Pro features; after a refund it is also hidden.
export const PRO_FEATURE_STATES = ['active', 'cancelled', 'grace']

// Hylo Pro states in which what the group made with Pro (a theme, designed views...) is hidden, not
// deleted: it comes back when the group has Pro again. Only after a full refund (Tom, X-07).
export const PRO_HIDDEN_STATES = ['refunded']

// Whether what the group made with Pro should be hidden now (see PRO_HIDDEN_STATES)
export function proAdditionsHidden (group) {
  return PRO_HIDDEN_STATES.includes(group?.proState)
}

/**
 * Whether a group has one Hylo Pro feature now, from the `proFeatures` the group query fetches
 * (`{ [key]: boolean }`, see packages/shared HyloProFeatures.js) and its `proState`. `key` must be a
 * registered feature key: a typo throws, so a gate can't quietly hide a feature from everyone.
 *
 * Only a hint for the UI (show or explain an upgrade): the server checks the feature again on
 * every mutation that needs it (HyloProService.requireProFeature).
 */
export function hasProFeature (group, key) {
  assertProFeature(key)
  // proFeatures already follows the state; this keeps a stale copy from outliving a lapse
  if (group?.proState && !PRO_FEATURE_STATES.includes(group.proState)) return false
  return !!group?.proFeatures?.[key]
}

export default function useProFeature (group, key) {
  return hasProFeature(group, key)
}
