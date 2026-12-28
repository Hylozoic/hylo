import { GraphQLError } from 'graphql'
import RedisClient from '../services/RedisClient'
import { API_KEY_PREFIX, hashToken, randomBase62 } from '../../lib/apiTokens'

const MAX_ACTIVE_KEYS = 20
const EXPIRY_DAYS = [30, 90, 365]
const USAGE_THROTTLE_MS = 5 * 60 * 1000
const RATE_LIMIT_MAX = 300
const RATE_LIMIT_WINDOW = 60
const EXPIRY_REMINDER_DAYS = 7

/* eslint-disable camelcase */
module.exports = bookshelf.Model.extend({
  tableName: 'api_keys',
  requireFetch: false,
  hasTimestamps: true,

  user: function () {
    return this.belongsTo(User, 'user_id')
  }
}, {
  /**
   * Finds an API key by its plaintext token. Returns null when the hash is unknown.
   */
  findByToken: function (token) {
    if (!token || !token.startsWith(API_KEY_PREFIX)) return Promise.resolve(null)
    return ApiKey.where({ token_hash: hashToken(token) }).fetch()
  },

  /**
   * Active keys for a user, newest first. Revoked keys are omitted. Expired keys stay so they can be revoked.
   */
  forUser: function (userId) {
    return ApiKey.query(q => {
      q.where({ user_id: userId })
      q.whereNull('revoked_at')
      q.orderBy('created_at', 'desc')
    }).fetchAll()
  },

  /**
   * Creates a key for the user and returns the model plus the plaintext token, which is not stored.
   */
  createForUser: async function (userId, { name, scope, expiresInDays }) {
    const trimmed = typeof name === 'string' ? name.trim() : ''
    if (!trimmed || trimmed.length > 80) {
      throw new GraphQLError('Give the key a name of 80 characters or fewer')
    }
    if (scope !== 'read' && scope !== 'read_write') {
      throw new GraphQLError('Choose read or read and write access')
    }
    if (!EXPIRY_DAYS.includes(Number(expiresInDays))) {
      throw new GraphQLError('Choose an expiry of 30, 90, or 365 days')
    }

    const activeRow = await bookshelf.knex('api_keys')
      .where({ user_id: userId })
      .whereNull('revoked_at')
      .where('expires_at', '>', new Date())
      .count('* as count')
      .first()
    if (Number(activeRow.count) >= MAX_ACTIVE_KEYS) {
      throw new GraphQLError('You can have at most 20 active API keys')
    }

    const token = API_KEY_PREFIX + randomBase62(32)
    const expiresAt = new Date(Date.now() + Number(expiresInDays) * 24 * 60 * 60 * 1000)
    const key = await ApiKey.forge({
      user_id: userId,
      name: trimmed,
      token_hash: hashToken(token),
      last_four: token.slice(-4),
      scope,
      expires_at: expiresAt
    }).save()

    return { key, token }
  },

  /**
   * Marks a key revoked. Only the owner can revoke it.
   */
  revokeForUser: async function (userId, id) {
    const key = await ApiKey.where({ id, user_id: userId }).fetch()
    if (!key || key.get('revoked_at')) throw new GraphQLError('API key not found')
    return key.save({ revoked_at: new Date() }, { patch: true })
  },

  /**
   * Revokes every key the user still has. Called when the account is deactivated or deleted.
   */
  revokeAllForUser: function (userId, { transacting } = {}) {
    const query = ApiKey.query()
    if (transacting) query.transacting(transacting)
    return query
      .where({ user_id: userId })
      .whereNull('revoked_at')
      .update({ revoked_at: new Date(), updated_at: new Date() })
  },

  /**
   * Counts one request against the key. Returns true when the key is over its per-minute limit.
   * Fails open if Redis is unavailable.
   */
  consumeRateLimit: async function (keyId) {
    try {
      const redis = RedisClient.create()
      const redisKey = `ratelimit:apiKey:${keyId}`
      const count = await redis.incr(redisKey)
      if (count === 1) await redis.expire(redisKey, RATE_LIMIT_WINDOW)
      return count > RATE_LIMIT_MAX
    } catch (err) {
      sails.log.error(`api key rate limit failed: ${err.message}`)
      return false
    }
  },

  /**
   * Records last use at most once every five minutes, without blocking the request.
   */
  touchUsage: function (key, ip) {
    const last = key.get('last_used_at')
    if (last && Date.now() - new Date(last).getTime() < USAGE_THROTTLE_MS) return
    key.save({
      last_used_at: new Date(),
      last_used_ip: ip || null
    }, { patch: true }).catch(err => {
      sails.log.error('Failed to record API key usage', err)
    })
  },

  /**
   * Emails owners whose keys expire within a week, once per key.
   */
  sendExpiryReminders: async function () {
    const soon = new Date(Date.now() + EXPIRY_REMINDER_DAYS * 24 * 60 * 60 * 1000)
    const keys = await ApiKey.query(q => {
      q.whereNull('revoked_at')
      q.whereNull('expiry_reminder_sent_at')
      q.where('expires_at', '>', new Date())
      q.where('expires_at', '<=', soon)
    }).fetchAll({ withRelated: ['user'] })

    let sent = 0
    for (const key of keys.models) {
      const user = key.relations.user
      const email = user && user.get('email')
      if (email) {
        const when = new Date(key.get('expires_at')).toUTCString()
        await Email.sendRawEmail({
          email,
          data: {
            subject: `Your Hylo API key "${key.get('name')}" expires soon`,
            body: `Your API key "${key.get('name')}" (ending ${key.get('last_four')}) expires on ${when}. Create a new key at https://hylo.com/developer if you still need it.`
          }
        })
        sent += 1
      }
      await key.save({ expiry_reminder_sent_at: new Date() }, { patch: true })
    }
    return sent
  }
})
