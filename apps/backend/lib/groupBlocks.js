import { GraphQLError } from 'graphql'

// A block lives on the person's inactive group_memberships row, in settings.blocked:
//   { at: <ISO time>, byId: <user id of the steward who blocked them> }
// Group.addMembers enforces it on every way of joining. See GroupMembership.isBlocked.

/** Error code shown to a person who tries to join a group they are blocked from. */
export const BLOCKED_FROM_GROUP = 'BLOCKED_FROM_GROUP'

/** Error code shown to a steward who tries to add a blocked person. */
export const MEMBER_BLOCKED = 'MEMBER_BLOCKED'

export function newBlock (blockedById) {
  return { at: new Date().toISOString(), byId: String(blockedById) }
}

export function blockedFromGroupError (extensions = {}) {
  return new GraphQLError("You can't join this group.", { extensions: { ...extensions, code: BLOCKED_FROM_GROUP } })
}

export function memberBlockedError () {
  return new GraphQLError('This person is blocked. Remove the block first.', { extensions: { code: MEMBER_BLOCKED } })
}

export function isBlockedFromGroupError (error) {
  return error?.extensions?.code === BLOCKED_FROM_GROUP
}

/** Runs a join that a steward makes for someone else, so a block is explained to the steward. */
export async function joinAsSteward (join) {
  try {
    return await join()
  } catch (error) {
    throw isBlockedFromGroupError(error) ? memberBlockedError() : error
  }
}
