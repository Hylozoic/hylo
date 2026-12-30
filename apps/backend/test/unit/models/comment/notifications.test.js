import { compact } from 'lodash'
import { notifyAboutMessage } from '../../../../api/models/comment/notifications'
import '../../../setup'
import factories from '../../../setup/factories'
import { mockify, unspyify } from '../../../setup/helpers'

describe('notifyAboutMessage', () => {
  let comment
  const sent = []
  const originalPushEnabled = process.env.PUSH_NOTIFICATIONS_ENABLED

  before(async () => {
    process.env.PUSH_NOTIFICATIONS_ENABLED = 'true'
    mockify(OneSignal, 'notify', opts => {
      sent.push(opts)
      return Promise.resolve({ id: 'onesignal-notification' })
    })

    const u1 = await factories.user().save() // should receive
    const u2 = await factories.user().save() // recently read
    const u3 = await factories.user().save() // notifications disabled
    const u4 = await factories.user().save() // commenter

    const post = await factories.post({ type: Post.Type.THREAD }).save()
    await post.addFollowers([u1.id, u2.id, u3.id, u4.id])
    comment = await factories.comment({
      user_id: u4.id, post_id: post.id
    }).save()

    await u1.addSetting({ dm_notifications: 'push' }, true)
    await post.markAsRead(u2.id)
  })

  after(() => {
    process.env.PUSH_NOTIFICATIONS_ENABLED = originalPushEnabled
    unspyify(OneSignal, 'notify')
  })

  beforeEach(() => { sent.length = 0 })

  it('sends push notifications', async () => {
    const results = await notifyAboutMessage({ commentId: comment.id })
    const validResults = compact(results)
    expect(validResults.length).to.equal(1)
  })

  it('has no heading and is never replaced by a later message', async () => {
    await notifyAboutMessage({ commentId: comment.id })
    expect(sent.length).to.equal(1)
    expect(sent[0]).not.to.have.any.keys('heading', 'groupKey', 'collapseKey')
  })

  it('uses the same key when the job runs again, so nobody gets the message twice', async () => {
    await notifyAboutMessage({ commentId: comment.id })
    await notifyAboutMessage({ commentId: comment.id })
    expect(sent.length).to.equal(2)
    expect(sent[0].idempotencyKey).to.be.a('string')
    expect(sent[1].idempotencyKey).to.equal(sent[0].idempotencyKey)
  })
})
