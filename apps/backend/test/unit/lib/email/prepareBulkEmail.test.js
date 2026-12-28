/* eslint-disable no-unused-expressions */
/* global bookshelf */
import setup from '../../../setup'
import factories from '../../../setup/factories'
import { ESSENTIAL_TAGS, emailTags, parseEmailTags } from '../../../../lib/email/emailTags'
import { prepareBulkEmail } from '../../../../lib/email/prepareBulkEmail'
import { clearUndeliverable, markUndeliverable } from '../../../../lib/email/undeliverable'
import { readUnsubscribeToken } from '../../../../lib/email/unsubscribeToken'

const bulkHeaders = { Precedence: 'bulk' }

describe('prepareBulkEmail', () => {
  let user

  const options = (address = user.get('email')) => ({
    email_id: 'tem_x',
    recipient: { address },
    headers: bulkHeaders,
    email_data: { group_name: 'Gardeners' }
  })

  const tokenIn = header => {
    const [, url] = header.match(/^<(.+)>$/)
    return readUnsubscribeToken(new URL(url).searchParams.get('token'))
  }

  before(() => setup.clearDb())

  beforeEach(async () => {
    user = await factories.user({ active: true, settings: { locale: 'es' } }).save()
  })

  it('adds a one-click header and a link when the email has a single switch', async () => {
    const { headers, email_data: data, tags } = await prepareBulkEmail(options(), { kind: 'group_digest', groupId: '12' })
    expect(Object.keys(headers)).to.deep.equal(['Precedence', 'List-Unsubscribe', 'List-Unsubscribe-Post'])
    expect(headers['List-Unsubscribe-Post']).to.equal('List-Unsubscribe=One-Click')
    expect(headers['List-Unsubscribe']).to.contain('/noo/email/unsubscribe?token=')
    expect(headers['List-Unsubscribe'].length).to.be.below(900) // mail lines can't be longer than 998
    expect(tokenIn(headers['List-Unsubscribe'])).to.deep.equal({ userId: String(user.id), kind: 'group_digest', groupId: '12', frequency: undefined })

    expect(data.group_name).to.equal('Gardeners')
    const page = new URL(data.unsubscribe_url)
    expect(page.pathname + page.search).to.equal('/email/unsubscribe')
    expect(readUnsubscribeToken(new URLSearchParams(page.hash.slice(1)).get('token')).userId).to.equal(String(user.id))
    expect(tags).to.deep.equal(['hylo_kind:group_digest', 'hylo_group:12'])
  })

  it('adds only a List-Unsubscribe header to other bulk email', async () => {
    const { headers, email_data: data, tags } = await prepareBulkEmail(options())
    expect(Object.keys(headers)).to.deep.equal(['Precedence', 'List-Unsubscribe'])
    expect(tokenIn(headers['List-Unsubscribe']).kind).to.equal('other')
    expect(data).to.deep.equal({ group_name: 'Gardeners' })
    expect(tags).to.deep.equal(['hylo_kind:other'])
  })

  it('adds no header for an address without an active account', async () => {
    await user.save({ active: false }, { patch: true })
    for (const address of [user.get('email'), 'nobody@example.com']) {
      const prepared = await prepareBulkEmail(options(address), { kind: 'comment_digest' })
      expect(prepared.headers).to.deep.equal(bulkHeaders)
      expect(prepared.email_data).to.deep.equal({ group_name: 'Gardeners' })
    }
  })

  it('skips an undeliverable address until the mark is cleared', async () => {
    await user.save({ email: user.get('email').toLowerCase() }, { patch: true })
    await markUndeliverable(user.get('email'), 'bounce')
    expect(await prepareBulkEmail(options())).to.equal(null)
    expect(await prepareBulkEmail(options(user.get('email').toUpperCase()))).to.equal(null)

    await clearUndeliverable(user.id)
    expect(await prepareBulkEmail(options())).to.be.ok
    await user.refresh()
    expect(user.get('settings')).to.deep.equal({ locale: 'es' })
  })

  it('works on an account whose settings are null', async () => {
    await bookshelf.knex('users').where({ id: user.id }).update({ settings: null })
    expect(await prepareBulkEmail(options())).to.be.ok
    await clearUndeliverable(user.id)
    await markUndeliverable(user.get('email'), 'bounce')
    expect(await prepareBulkEmail(options())).to.equal(null)
  })
})

describe('email tags', () => {
  it('survive the trip through SendGrid categories', () => {
    const email = { kind: 'combined_digest', groupId: undefined, frequency: 'weekly' }
    expect(parseEmailTags(emailTags(email))).to.deep.equal(email)
    expect(parseEmailTags(ESSENTIAL_TAGS).kind).to.equal(null)
    expect(parseEmailTags(undefined).kind).to.equal(null)
    expect(parseEmailTags('hylo_kind:message_digest').kind).to.equal('message_digest')
  })
})
