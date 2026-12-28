import { GROUP_TYPES } from 'store/models/Group'

/**
 * Whether the card can still show for this person, going by what the page already knows.
 * False once it is dismissed or someone else has joined or posted, and until the group and
 * the person's membership have loaded, so that nothing is fetched for it then.
 */
export function setupChecklistPossible ({ group, membership, canAdminister }) {
  if (!canAdminister || !membership || !group?.memberCount || group.memberCount > 1) return false
  if (group.type === GROUP_TYPES.space || membership.settings?.setupChecklistDismissedAt) return false
  const checklist = group.setupChecklist
  if (checklist === undefined) return true
  return Boolean(checklist?.isCreator && !checklist.hasOtherMembers && !checklist.hasPostByOthers)
}

/**
 * The items and whether each is done. "Invite people" is left out for a founder who can't invite.
 */
export function setupChecklistItems ({ checklist, membership, canInvite }) {
  const items = [
    { id: 'welcome-post', done: Boolean(checklist.hasCreatorPost) },
    { id: 'first-event', done: Boolean(checklist.hasEvent) }
  ]
  if (!canInvite) return items
  return [
    { id: 'invite', done: Boolean(checklist.hasInvitation || membership?.settings?.setupChecklistInvitedAt) },
    ...items
  ]
}
