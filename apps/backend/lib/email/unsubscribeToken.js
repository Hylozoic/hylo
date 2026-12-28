import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import { isUnsubscribeKind } from './unsubscribeKinds'

export const UNSUBSCRIBE_TOKEN_DAYS = 60

const PURPOSE = 'email-unsubscribe'
const ALGORITHM = 'HS256'

// Signed with secrets derived for this purpose only, not with the OIDC keys themselves. A login link or any other
// Hylo token can't pass here, and an unsubscribe token can't pass anywhere else.
// One secret per OIDC key, newest first, so links in sent email survive a key rotation.
const secrets = () => process.env.OIDC_KEYS.split(',')
  .map(key => Buffer.from(crypto.hkdfSync('sha256', key, '', PURPOSE, 32)))

/** A token that lets its holder stop one kind of email to one person. */
export function createUnsubscribeToken ({ userId, kind, groupId, frequency }) {
  return jwt.sign(
    { kind, ...(groupId && { group: String(groupId) }), ...(frequency && { frequency }) },
    secrets()[0],
    { algorithm: ALGORITHM, audience: PURPOSE, subject: String(userId), expiresIn: `${UNSUBSCRIBE_TOKEN_DAYS}d` }
  )
}

/** What the token stops, or null if it is missing, expired, altered or made for something else. */
export function readUnsubscribeToken (token) {
  if (typeof token !== 'string') return null
  for (const secret of secrets()) {
    try {
      const { sub, kind, group, frequency } = jwt.verify(token, secret, { algorithms: [ALGORITHM], audience: PURPOSE })
      return isUnsubscribeKind(kind) ? { userId: sub, kind, groupId: group, frequency } : null
    } catch (err) {
      // try the next secret
    }
  }
  return null
}

const siteUrl = path => `${process.env.PROTOCOL}://${process.env.DOMAIN}${path}`

/** For the List-Unsubscribe header: a POST unsubscribes, a GET redirects to the page. */
export const oneClickUrl = token => siteUrl(`/noo/email/unsubscribe?token=${encodeURIComponent(token)}`)

/** The web page that asks first. The token is in the fragment, which browsers don't send to servers. */
export const unsubscribePageUrl = token => siteUrl(`/email/unsubscribe#token=${encodeURIComponent(token)}`)
