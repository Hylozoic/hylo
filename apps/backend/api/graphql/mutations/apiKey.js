import { GraphQLError } from 'graphql'
import { authenticateWithRateLimit } from '../../../lib/rateLimit'
import {
  createDeveloperApp,
  deleteDeveloperApp,
  listAuthorizedApps,
  listDeveloperApps,
  revokeAuthorizedApp,
  rotateDeveloperAppSecret,
  updateDeveloperApp
} from '../../services/DeveloperApps'

/**
 * GraphQL shape of an API key. Never includes the token.
 */
export function presentApiKey (key) {
  return {
    id: String(key.id),
    name: key.get('name'),
    lastFour: key.get('last_four'),
    scope: key.get('scope'),
    createdAt: key.get('created_at'),
    lastUsedAt: key.get('last_used_at'),
    expiresAt: key.get('expires_at')
  }
}

/**
 * Confirms the account password, then creates a key and emails the owner. The token is returned once.
 */
export async function createApiKey (userId, { name, scope, expiresInDays, password }, req) {
  const user = await User.find(userId)
  if (!user) throw new GraphQLError('Not logged in')

  const passwordAccount = await LinkedAccount.where({ user_id: userId, provider_key: 'password' }).fetch()
  if (!passwordAccount) {
    throw new GraphQLError('Add a password to your account before creating an API key')
  }

  try {
    await authenticateWithRateLimit(req, user.get('email'), password)
  } catch (err) {
    if (err.message === User.INVALID_LOGIN_ERROR) throw new GraphQLError('Incorrect password')
    throw err
  }

  const { key, token } = await ApiKey.createForUser(userId, { name, scope, expiresInDays })
  const email = user.get('email')
  if (email) {
    Email.sendRawEmail({
      email,
      data: {
        subject: 'A new Hylo API key was created',
        body: `An API key named "${key.get('name')}" (ending ${key.get('last_four')}) was just created for your Hylo account. If this was not you, revoke it at https://hylo.com/developer.`
      }
    }).catch(err => sails.log.error('Failed to send API key email', err))
  }

  return { apiKey: presentApiKey(key), token }
}

/**
 * Lists the current user's API keys.
 */
export async function myApiKeys (userId) {
  const keys = await ApiKey.forUser(userId)
  return keys.models.map(presentApiKey)
}

/**
 * Revokes one of the current user's API keys.
 */
export async function revokeApiKey (userId, id) {
  const key = await ApiKey.revokeForUser(userId, id)
  return presentApiKey(key)
}

export {
  createDeveloperApp,
  deleteDeveloperApp,
  listAuthorizedApps,
  listDeveloperApps,
  revokeAuthorizedApp,
  rotateDeveloperAppSecret,
  updateDeveloperApp
}
