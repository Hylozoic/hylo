import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import { generateHyloJWT, decodeHyloJWT, getHyloJWTPublicKey } from '../../../lib/HyloJWT'
import { getPublicKeyFromPem } from '../../../lib/util'

const generateKey = () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  })
  return Buffer.from(privateKey).toString('base64')
}

describe('HyloJWT', () => {
  const newKey = generateKey()
  const oldKey = generateKey()
  const unknownKey = generateKey()
  const originalEnv = {}

  before(() => {
    ['OIDC_KEYS', 'PROTOCOL', 'DOMAIN'].forEach(name => { originalEnv[name] = process.env[name] })
    process.env.PROTOCOL = 'https'
    process.env.DOMAIN = 'hylo.test'
    process.env.OIDC_KEYS = `${newKey},${oldKey}`
  })

  after(() => {
    Object.entries(originalEnv).forEach(([name, value]) => {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    })
  })

  const signWith = (key, claims = {}) => jwt.sign(
    { iss: 'https://hylo.test', sub: '42', ...claims },
    Buffer.from(key, 'base64'),
    { algorithm: 'RS256' }
  )

  it('signs new tokens with the first key', () => {
    const token = generateHyloJWT('42')
    expect(getHyloJWTPublicKey(token)).to.equal(getPublicKeyFromPem(newKey))
    expect(decodeHyloJWT(token).sub).to.equal('42')
  })

  it('accepts tokens signed with an older key that is still listed', () => {
    const token = signWith(oldKey)
    expect(getHyloJWTPublicKey(token)).to.equal(getPublicKeyFromPem(oldKey))
    expect(decodeHyloJWT(token).sub).to.equal('42')
  })

  it('rejects tokens signed with a key that is not listed', () => {
    expect(() => decodeHyloJWT(signWith(unknownKey))).to.throw('invalid signature')
  })

  it('still rejects expired tokens signed with an older key', () => {
    const token = signWith(oldKey, { exp: Math.floor(Date.now() / 1000) - 60 })
    expect(() => decodeHyloJWT(token)).to.throw('jwt expired')
  })
})
