import { cleanAcquisitionSource } from './AcquisitionSource'

describe('cleanAcquisitionSource', () => {
  it('keeps the known keys', () => {
    const source = { referrer: 'news.example.org', utm_source: 'newsletter', utm_medium: 'email', utm_campaign: 'spring', channel: 'invite' }
    expect(cleanAcquisitionSource(source)).toEqual(source)
    expect(cleanAcquisitionSource(JSON.stringify(source))).toEqual(source)
  })

  it('drops unknown keys, including prototype keys', () => {
    const input = JSON.parse('{"utm_source":"a","accessCode":"secret","__proto__":{"utm_medium":"x"},"constructor":{"prototype":{"polluted":true}}}')
    expect(cleanAcquisitionSource(input)).toEqual({ utm_source: 'a' })
    expect({}.polluted).toBeUndefined()
    expect(cleanAcquisitionSource(Object.create({ utm_source: 'inherited' }))).toBeNull()
  })

  it('drops values of the wrong type and unknown channels', () => {
    expect(cleanAcquisitionSource({ referrer: { host: 'x.org' }, utm_source: { a: 1 }, utm_medium: ['b'], utm_campaign: 5, channel: ['invite'] })).toBeNull()
    expect(cleanAcquisitionSource({ channel: 'other', utm_source: 'a' })).toEqual({ utm_source: 'a' })
  })

  it('returns null for anything that is not an object with a usable value', () => {
    for (const input of [undefined, null, '', 'not json', '[1]', '"text"', 'null', 42, true, [], {}, { utm_source: '  ' }, 'x'.repeat(100000)]) {
      expect(cleanAcquisitionSource(input)).toBeNull()
    }
  })

  it('never throws, even when reading a key does', () => {
    const input = { utm_source: 'a', get utm_medium () { throw new Error('no') } }
    expect(cleanAcquisitionSource(input)).toEqual({ utm_source: 'a' })
  })

  it('reduces the referrer to a host', () => {
    const referrer = value => cleanAcquisitionSource({ referrer: value })?.referrer
    expect(referrer('https://User:pw@News.Example.org:8080/path/secret?token=abc#x')).toBe('news.example.org')
    expect(referrer('news.example.org/path?token=abc')).toBe('news.example.org')
    for (const value of ['javascript:alert(1)', '<script>', 'a b', '', 'https://', 'a'.repeat(3000)]) { // eslint-disable-line no-script-url
      expect(referrer(value)).toBeUndefined()
    }
  })

  it("does not count Hylo's own hosts as a referrer", () => {
    for (const referrer of ['hylo.com', 'www.hylo.com', 'https://staging.hylo.com/x', 'WWW.HYLO.COM']) {
      expect(cleanAcquisitionSource({ referrer })).toBeNull()
    }
    expect(cleanAcquisitionSource({ referrer: 'nothylo.com' })).toEqual({ referrer: 'nothylo.com' })
  })

  it('limits tags to 64 characters and the host to 253', () => {
    expect(cleanAcquisitionSource({ utm_source: 'a'.repeat(65) }).utm_source).toHaveLength(64)
    const host253 = [...Array(4).fill('a'.repeat(62)), 'b'].join('.')
    expect(host253).toHaveLength(253)
    expect(cleanAcquisitionSource({ referrer: host253 })).toEqual({ referrer: host253 })
    expect(cleanAcquisitionSource({ referrer: `${host253}b` })).toBeNull()
  })

  it('removes characters Postgres cannot store, such as an emoji cut in half', () => {
    expect(cleanAcquisitionSource({ utm_source: 'a\u0000b\ud83d' })).toEqual({ utm_source: 'ab' })
    expect(cleanAcquisitionSource({ utm_source: 'a'.repeat(63) + '\ud83c\udf31' })).toEqual({ utm_source: 'a'.repeat(63) })
    expect(cleanAcquisitionSource({ utm_source: 'spring \ud83c\udf31' })).toEqual({ utm_source: 'spring \ud83c\udf31' })
  })
})
