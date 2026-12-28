import { omitBy, isNil } from 'lodash/fp'
import { Validators } from '@hylo/shared'
import sentry from '../../lib/sentry'
import RedisClient from './RedisClient'

const blockedUserKey = userId => `sessionsBlocked:${userId}`

// Longer than a session lives (60 days, see config/session.js), in seconds
const BLOCK_TTL = 61 * 86400

/**
 * Replaces the session with a fresh one (new ID) so a session ID planted before login
 * can't be reused afterwards (session fixation). Non-auth data such as the OAuth
 * popup's returnDomain/authContext is carried over. req.userId makes config/session.js
 * genid prefix the new ID with the user id, which User.clearSessionsFor relies on.
 */
function regenerateSession (req, userId) {
  if (typeof req.session?.regenerate !== 'function') return Promise.resolve()
  const { cookie, userId: _userId, userEmail, ...carryOver } = req.session
  req.userId = userId
  return new Promise(resolve => {
    req.session.regenerate(err => {
      if (err) sails.log.error(`UserSession.login: could not regenerate session: ${err.message}`)
      Object.assign(req.session, carryOver)
      resolve()
    })
  })
}

module.exports = {
  // logic for setting up the session when a user logs in
  login: async function (req, user, providerKey, { transacting } = {}) {
    if (user.isDeleted()) throw new Error('This account has been deleted')

    // 'token' authenticates individual API requests, not an interactive login
    if (providerKey !== 'token') await regenerateSession(req, user.id)

    req.session.userId = user.id
    req.session.userEmail = user.get('email')
    // Set when an admin logs in as this person (AdminController.loginAsUser)
    if (providerKey === 'admin') req.session.isAdminLogin = true
    else delete req.session.isAdminLogin

    sentry.setUser(user.pick('id', 'name', 'email'))

    if (providerKey === 'admin' || providerKey === 'token') return

    if (req.headers['ios-version'] || req.headers['android-version']) {
      const properties = omitBy(isNil, {
        iosVersion: req.headers['ios-version'],
        androidVersion: req.headers['android-version']
      })

      Analytics.track({
        userId: user.id,
        event: 'Login from mobile app',
        properties
      })
    }

    // Never activate an account without a valid name — email-verification stubs
    // start with name null; they must complete register() or OAuth that supplies a name.
    const updates = { last_login_at: new Date() }
    if (!Validators.validateUser.name(user.get('name'))) {
      updates.active = true
    }

    return user.save(updates, { patch: true, autoRefresh: true, transacting })
  },

  /**
   * Gives the request a new session ID (prefixed with userId) before a user is written into it.
   * For login paths that set up the session themselves instead of calling login.
   */
  regenerate: regenerateSession,

  /** Ends the request's own session. */
  destroy: function (req) {
    if (typeof req?.session?.destroy !== 'function') return Promise.resolve()
    return new Promise(resolve => {
      req.session.destroy(err => {
        if (err) sails.log.error(`UserSession.destroy: ${err.message}`)
        resolve()
      })
    })
  },

  /**
   * Makes every session of a deleted user worthless, for good. Removing them from Redis isn't enough:
   * sessions are saved again at the end of each request (resave), so a request or subscription that is
   * still open on another device would bring its session back.
   */
  blockUser: function (userId) {
    return RedisClient.create().set(blockedUserKey(userId), '1', 'EX', BLOCK_TTL)
  },

  isUserBlocked: async function (userId) {
    try {
      if (!(await RedisClient.create().exists(blockedUserKey(userId)))) return false
      // Redis can outlive the database (reset or restored locally, in tests, on staging), so the id may be someone else's now
      const user = await User.find(userId, {}, false)
      return !user || user.isDeleted()
    } catch (err) {
      sails.log.error(`UserSession.isUserBlocked: ${err.message}`)
      return false
    }
  },

  isLoggedIn: function (req) {
    return !!req?.session?.userId
  },

  /**
   * For requests authenticated by an API token: the session can still be read and changed
   * for this request, but is never saved to Redis or sent back as a cookie, so a token
   * can't take over the session of the browser it was sent from.
   */
  keepOutOfCookieSession: function (req) {
    // express-session skips saving, touching and Set-Cookie when req.sessionID is not a string
    req.sessionID = undefined
  }
}
