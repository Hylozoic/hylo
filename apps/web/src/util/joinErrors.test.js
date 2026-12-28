import { blockedMessage } from './joinErrors'

const t = key => `translated: ${key}`

describe('blockedMessage', () => {
  it('translates block errors by code', () => {
    expect(blockedMessage({ message: 'x', extensions: { code: 'BLOCKED_FROM_GROUP' } }, t)).toEqual("translated: You can't join this group.")
    expect(blockedMessage('MEMBER_BLOCKED', t)).toEqual('translated: This person is blocked. Remove the block first.')
  })

  it('returns null for other errors', () => {
    expect(blockedMessage(new Error('Nope'), t)).toBeNull()
    expect(blockedMessage(undefined, t)).toBeNull()
  })
})
