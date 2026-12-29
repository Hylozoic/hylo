/*
  Role-gated spaces reject joins from people who lack the required parent-group
  role. That is an access rule, not an application bug.
*/

export const REQUIRED_ROLE_JOIN_SPACE_MESSAGE =
  'You do not have the required role to join this space'

/** True when a GraphQL/redux error (or reporter string) is the role-gated space join rejection. */
export default function isRequiredRoleJoinSpaceError (errorOrMessage) {
  const message = typeof errorOrMessage === 'string'
    ? errorOrMessage
    : errorOrMessage?.message
  return typeof message === 'string' && message.includes(REQUIRED_ROLE_JOIN_SPACE_MESSAGE)
}

/** Sentry ignoreErrors patterns for the raw rejection and the redux action wrapper. */
export function requiredRoleJoinSpaceIgnorePatterns () {
  return [/You do not have the required role to join this space/]
}
