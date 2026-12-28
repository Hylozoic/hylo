import { redactInvitations, redactInvitationUrl } from './redactInvitation'

describe('redactInvitationUrl', () => {
  it.each([
    ['https://www.hylo.com/groups/garden/about?token=secret-1', 'https://www.hylo.com/groups/garden/about?token=redacted'],
    ['https://www.hylo.com/groups/garden/about?a=b&accessCode=secret-1&c=d#agreements', 'https://www.hylo.com/groups/garden/about?a=b&accessCode=redacted&c=d#agreements'],
    ['https://www.hylo.com/h/use-invitation?token=secret-1&email=x', 'https://www.hylo.com/h/use-invitation?token=redacted&email=x'],
    ['https://www.hylo.com/signup?returnToUrl=%2Fgroups%2Fgarden%2Fabout%3Ftoken%3Dsecret-1%26a%3Db', 'https://www.hylo.com/signup?returnToUrl=%2Fgroups%2Fgarden%2Fabout%3Ftoken%3Dredacted%26a%3Db'],
    ['https://www.hylo.com/groups/garden/join/secret-1', 'https://www.hylo.com/groups/garden/join/redacted'],
    ['/invite/secret-1?a=b', '/invite/redacted?a=b'],
    ['/view/secret-1', '/view/redacted']
  ])('takes the credential out of %s', (url, expected) => {
    expect(redactInvitationUrl(url)).toBe(expected)
  })

  it('leaves other addresses alone', () => {
    const url = 'https://www.hylo.com/groups/garden/view/12?search=token'
    expect(redactInvitationUrl(url)).toBe(url)
  })
})

describe('redactInvitations', () => {
  it('cleans nested payloads without changing the original', () => {
    const payload = { event: 'X', properties: { $current_url: '/a?token=secret', count: 2, list: ['/invite/secret'], none: null } }
    expect(redactInvitations(payload)).toEqual({ event: 'X', properties: { $current_url: '/a?token=redacted', count: 2, list: ['/invite/redacted'], none: null } })
    expect(payload.properties.$current_url).toBe('/a?token=secret')
  })
})
