import { createHash, randomBytes } from 'crypto'

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

export const API_KEY_PREFIX = 'hylo_pat_'

/**
 * Encodes random bytes as base62. Used for API keys and OAuth client secrets.
 */
export function randomBase62 (bytes = 32) {
  let n = BigInt('0x' + randomBytes(bytes).toString('hex'))
  const chars = []
  while (n > 0n) {
    chars.push(ALPHABET[Number(n % 62n)])
    n /= 62n
  }
  return chars.reverse().join('')
}

/**
 * SHA-256 hex digest of an API key. This is the only form stored.
 */
export function hashToken (token) {
  return createHash('sha256').update(token).digest('hex')
}

/**
 * Turns a pasted bearer value into the token itself.
 * Drops a repeated Bearer prefix, quotes, line breaks, and a trailing backslash from a copied curl line.
 */
export function normalizeApiToken (raw) {
  let token = String(raw || '').trim().replace(/^(?:bearer\s+)+/i, '')
  token = token.replace(/^['"]+|['"]+$/g, '').replace(/\s+/g, '')
  if (token.startsWith(API_KEY_PREFIX)) token = token.replace(/\\+$/g, '')
  return token
}
