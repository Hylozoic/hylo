import isRequiredRoleJoinSpaceError, {
  REQUIRED_ROLE_JOIN_SPACE_MESSAGE,
  requiredRoleJoinSpaceIgnorePatterns
} from './isRequiredRoleJoinSpaceError'

describe('isRequiredRoleJoinSpaceError', () => {
  it('matches the GraphQL rejection and the redux reporter string', () => {
    expect(isRequiredRoleJoinSpaceError(new Error(REQUIRED_ROLE_JOIN_SPACE_MESSAGE))).toBe(true)
    expect(isRequiredRoleJoinSpaceError(
      `action error for GroupDetail/JOIN_GROUP: ${REQUIRED_ROLE_JOIN_SPACE_MESSAGE} | path: joinGroup`
    )).toBe(true)
  })

  it('keeps other join and application errors', () => {
    expect(isRequiredRoleJoinSpaceError(new Error('This space requires a request to join'))).toBe(false)
    expect(isRequiredRoleJoinSpaceError('action error for FETCH_THREADS: Unexpected error.')).toBe(false)
    expect(isRequiredRoleJoinSpaceError(null)).toBe(false)
  })
})

describe('requiredRoleJoinSpaceIgnorePatterns', () => {
  const patterns = requiredRoleJoinSpaceIgnorePatterns()

  function matches (message) {
    return patterns.some(pattern => pattern.test(message))
  }

  it('drops the raw rejection and the redux action wrapper', () => {
    expect(matches(REQUIRED_ROLE_JOIN_SPACE_MESSAGE)).toBe(true)
    expect(matches(`action error for GroupDetail/JOIN_GROUP: ${REQUIRED_ROLE_JOIN_SPACE_MESSAGE} | path: joinGroup`)).toBe(true)
  })

  it('keeps unrelated messages', () => {
    expect(matches('This space requires a request to join')).toBe(false)
  })
})
