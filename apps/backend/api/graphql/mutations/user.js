import { GraphQLError } from 'graphql'
import request from 'request'
import validator from 'validator'
import { Validators } from '@hylo/shared'
import { clearUndeliverable } from '../../../lib/email/undeliverable'
import { decodeHyloJWT } from '../../../lib/HyloJWT'
import { RATE_LIMITED_ERROR, authenticateWithRateLimit, isRateLimited, recordAttempt } from '../../../lib/rateLimit'
import sentry from '../../../lib/sentry'
import { EVENT_TYPES } from '../../../lib/analytics/trackActivity'
import { track } from '../../../lib/analytics/track'
import { linkAnonymousEvents } from '../../../lib/analytics/clientEvents'

// Sign-up Related

/**
 * Returns the email trimmed and lowercased, or null if it isn't a valid email address.
 * Email verification logs the user in, so it must never reach User.find, which also matches user IDs and names.
 */
const normalizeEmail = (email) => {
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : ''
  return validator.isEmail(normalized) ? normalized : null
}

/**
 * Finds a user (active or not) by email address only.
 */
const findUserByEmail = (email) => User.query(q => q.whereRaw('lower(email) = ?', email)).fetch()

/**
 * Returns the path if it is a path on this site ('/groups/x?y=z'), otherwise null, so the
 * verification email never links anywhere else.
 */
export const sanitizeReturnToUrl = (returnToUrl) => {
  if (typeof returnToUrl !== 'string' || returnToUrl.length > 2000) return null
  if (!returnToUrl.startsWith('/') || returnToUrl.startsWith('//') || returnToUrl.includes('\\')) return null
  return returnToUrl
}

export const sendEmailVerification = async (_, { email: providedEmail, returnToUrl }, context) => {
  try {
    const email = normalizeEmail(providedEmail)
    if (!email) return { success: false, error: 'Invalid email address' }

    const identifiers = { ip: context?.req?.ip, email }
    if (await isRateLimited('sendEmailVerification', identifiers)) return { success: false, error: RATE_LIMITED_ERROR }
    await recordAttempt('sendEmailVerification', identifiers)

    let user = await findUserByEmail(email)

    if (!user) {
      user = await User.create({ email, active: false })
    }

    const { code, token } = await UserVerificationCode.create(email)
    const verifyUrl = Frontend.Route.verifyEmail(email, token, sanitizeReturnToUrl(returnToUrl))

    if (process.env.NODE_ENV === 'development') {
      console.log(`!!! Verification for ${email} -- code: ${code} link: ${verifyUrl}`)
    }

    Queue.classMethod('Email', 'sendEmailVerification', {
      email,
      version: 'with link',
      templateData: {
        code,
        verify_url: verifyUrl
      }
    })

    return { success: true }
  } catch (error) {
    return { success: false, error: error.message }
  }
}

export const verifyEmail = (fetchOne) => async (_, { email: providedEmail, code: providedCode, token }, context) => {
  try {
    const decodedToken = token && decodeHyloJWT(token)
    const email = normalizeEmail(decodedToken?.sub || providedEmail)
    const code = decodedToken?.code || providedCode

    if (!email || !code) throw new Error('Must provide an email and code, or a token')

    // Codes are only 6 digits, so guesses have to be limited
    const identifiers = { ip: context.req?.ip, email }
    if (await isRateLimited('verifyCode', identifiers)) return { error: RATE_LIMITED_ERROR }

    const verified = await UserVerificationCode.verify({ email, code })

    if (!verified) {
      await recordAttempt('verifyCode', identifiers)
      return { error: token ? 'invalid-link' : 'invalid-code' }
    }

    const user = await findUserByEmail(email)

    await user.save({ email_validated: true })
    await clearUndeliverable(user.id)

    await UserSession.regenerate(context.req, user.id)
    context.req.session.userId = user.id

    return { me: fetchOne('Me', user.id) }
  } catch (error) {
    return { error: token ? 'invalid-link' : 'invalid-code' }
  }
}

export const register = (fetchOne) => async (_, { name, password, anonymousId }, context) => {
  try {
    const user = await User.find(context.currentUserId, {}, false)

    if (!user) {
      throw new GraphQLError('Not authorized')
    }

    if (!user.get('email_validated')) {
      throw new GraphQLError('Email not validated')
    }

    const invalidName = Validators.validateUser.name(name)
    if (invalidName) throw new GraphQLError(invalidName)

    const invalidPassword = Validators.validateUser.password(password)
    if (invalidPassword) throw new GraphQLError(invalidPassword)

    await bookshelf.transaction(async transacting => {
      await user.save({ name: name.trim(), active: true }, { transacting })
      await UserSession.login(context.req, user, 'password', { transacting }) // XXX: this does another save of the user, ideally we just do one of those
      await LinkedAccount.create(context.currentUserId, { type: 'password', password }, { transacting })
      await Analytics.trackSignup(user.id, context.req)
      track({
        type: EVENT_TYPES.SIGNUP_COMPLETED,
        userId: user.id,
        object: { type: 'user', id: user.id },
        occurredAt: user.get('created_at') || new Date()
      })
    })
    await linkAnonymousEvents(bookshelf.knex, user.id, anonymousId)

    return { me: fetchOne('Me', user.id) }
  } catch (error) {
    // Use a generic message?: 'Error registering user'
    return { error: error.message }
  }
}

// Login and Logout

export const login = (fetchOne) => async (_, { email, password }, context) => {
  try {
    const user = await authenticateWithRateLimit(context.req, email, password)

    await UserSession.login(context.req, user, 'password')

    return { me: fetchOne('Me', user.id) }
  } catch (error) {
    return { error: error.message }
  }
}

export const logout = async (root, args, context) => {
  sentry.setUser(null)
  await context.req.session.destroy()

  return { success: true }
}

// Other User resolvers

export const sendPasswordReset = async (_, { email }, context) => {
  try {
    const identifiers = { ip: context?.req?.ip, email }
    if (await isRateLimited('sendPasswordReset', identifiers)) return { success: false, error: RATE_LIMITED_ERROR }
    await recordAttempt('sendPasswordReset', identifiers)

    const user = await User.query(q => q.whereRaw('lower(email) = ?', email.toLowerCase())).fetch()

    if (user) {
      const nextUrl = Frontend.Route.evo.passwordSetting()
      const token = user.generateJWT()

      Queue.classMethod('Email', 'sendPasswordReset', {
        email: user.get('email'),
        templateData: {
          login_url: Frontend.Route.jwtLogin(user, token, nextUrl)
        }
      })
    }

    return { success: true }
  } catch (error) {
    return { success: false }
  }
}

export async function deactivateUser ({ userId, sessionId }) {
  const user = await User.find(userId)

  await user.deactivate(sessionId)
  track({
    type: EVENT_TYPES.ACCOUNT_DEACTIVATED,
    userId,
    object: { type: 'user', id: userId },
    occurredAt: new Date()
  })

  return { success: true }
}

export async function reactivateUser ({ userId }) {
  const user = await User.find(userId, {}, false)

  await user.reactivate()

  return { success: true }
}

export async function deleteUser ({ userId, sessionId }) {
  const user = await User.find(userId, {}, false)

  await user.sanelyDeleteUser({ sessionId })
  // The deletion removes this person's earlier events. Record the deletion after that.
  track({
    type: EVENT_TYPES.ACCOUNT_DELETED,
    userId,
    object: { type: 'user', id: userId },
    occurredAt: new Date()
  })

  return { success: true }
}

export async function blockUser (userId, blockedUserId) {
  const blocked = await BlockedUser.create(userId, blockedUserId)
  track({
    type: EVENT_TYPES.USER_BLOCKED,
    userId,
    object: { type: 'blocked_user', id: blocked && blocked.id },
    targetUserId: blockedUserId,
    occurredAt: (blocked && blocked.get && blocked.get('created_at')) || new Date()
  })

  return { success: true }
}

export async function unblockUser (userId, blockedUserId) {
  const blockedUser = await BlockedUser.find(userId, blockedUserId)

  if (!blockedUser) throw new GraphQLError('user is not blocked')

  track({
    type: EVENT_TYPES.USER_UNBLOCKED,
    userId,
    object: { type: 'blocked_user', id: blockedUser.id },
    targetUserId: blockedUserId
  })

  await blockedUser.destroy()

  return { success: true }
}

// Stripe related

export async function updateStripeAccount (userId, accountId) {
  // TODO: add validation on accountId
  const user = await User.find(userId, { withRelated: 'stripeAccount' })

  await user.updateStripeAccount(accountId)

  return { success: true }
}

export async function registerStripeAccount (userId, authorizationCode) {
  const user = await User.find(userId, { withRelated: 'stripeAccount' })
  const options = {
    uri: 'https://connect.stripe.com/oauth/token',
    form: {
      client_secret: process.env.STRIPE_API_KEY,
      code: authorizationCode,
      grant_type: 'authorization_code'
    },
    json: true
  }

  // TODO: this should be in a promise chain
  request.post(options, async (_err, response, body) => {
    const accountId = body.stripe_user_id
    const refreshToken = body.refresh_token
    if (accountId && refreshToken) {
      await user.updateStripeAccount(accountId, refreshToken)
    }
  })

  return { success: true }
}
