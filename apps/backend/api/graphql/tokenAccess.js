import { GraphQLError } from 'graphql'

const READ_ONLY_MESSAGE = 'This API key is read-only'
const TOKEN_BLOCKED_MESSAGE = 'This action requires signing in, not an API key'

// Account and credential changes stay on a real login session.
const BLOCKED_FOR_TOKENS = new Set([
  'cancelEmailChange',
  'createApiKey',
  'createDeveloperApp',
  'deactivateMe',
  'deleteDeveloperApp',
  'deleteMe',
  'revokeApiKey',
  'revokeAuthorizedApp',
  'rotateDeveloperAppSecret',
  'unlinkAccount',
  'updateDeveloperApp',
  'verifyEmailChange'
])

/**
 * Reads whether this request is a token (API key or OAuth) and whether that key is read-only.
 */
export function tokenAccessFromRequest (req) {
  return {
    viaToken: !!(req?.api_key || req?.api_client),
    readOnly: req?.api_key?.scope === 'read'
  }
}

/**
 * Rejects mutations a token must not run. Read-only keys cannot run any mutation.
 */
export function guardTokenAccess (mutations, { viaToken, readOnly } = {}) {
  if (readOnly) {
    return Object.fromEntries(Object.keys(mutations).map(name => [
      name,
      () => { throw new GraphQLError(READ_ONLY_MESSAGE) }
    ]))
  }
  if (!viaToken) return mutations

  const guarded = { ...mutations }
  for (const name of BLOCKED_FOR_TOKENS) {
    if (guarded[name]) {
      guarded[name] = () => { throw new GraphQLError(TOKEN_BLOCKED_MESSAGE) }
    }
  }
  if (guarded.updateMe) {
    const updateMe = guarded.updateMe
    guarded.updateMe = (root, args, context) => {
      const changes = args?.changes || {}
      if (changes.email || changes.password) {
        throw new GraphQLError(TOKEN_BLOCKED_MESSAGE)
      }
      return updateMe(root, args, context)
    }
  }
  return guarded
}
