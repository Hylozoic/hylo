/**
 * The translated message for a refusal caused by a block, or null for any other error.
 * Takes the error itself, or the code when a mutation returns one.
 */
export function blockedMessage (errorOrCode, t) {
  const code = typeof errorOrCode === 'string' ? errorOrCode : errorOrCode?.extensions?.code
  if (code === 'BLOCKED_FROM_GROUP') return t('You can\'t join this group.')
  if (code === 'MEMBER_BLOCKED') return t('This person is blocked. Remove the block first.')
  return null
}
