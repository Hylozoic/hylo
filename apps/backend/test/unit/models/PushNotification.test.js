/* eslint-disable no-unused-expressions */
import factories from '../../setup/factories'
import { mockify, unspyify } from '../../setup/helpers'
require('../../setup')

describe('PushNotification', () => {
  let user, pushNotification, tmpEnvVar, notifyCall

  before(async () => {
    tmpEnvVar = process.env.PUSH_NOTIFICATIONS_ENABLED
    user = await factories.user().save()
  })

  beforeEach(async () => {
    notifyCall = null
    mockify(OneSignal, 'notify', spy(opts => {
      notifyCall = opts
    }))

    pushNotification = new PushNotification({
      alert: 'hi',
      path: '/post',
      badge_no: 7,
      platform: 'ios_macos',
      user_id: user.id
    })
    await pushNotification.save()
  })

  after(() => {
    process.env.PUSH_NOTIFICATIONS_ENABLED = tmpEnvVar
    unspyify(OneSignal, 'notify')
  })

  describe('without PUSH_NOTIFICATIONS_ENABLED', () => {
    let user, post, group

    before(() => {
      delete process.env.PUSH_NOTIFICATIONS_ENABLED
    })

    beforeEach(async () => {
      const username = 'username'
      const postname = 'My Post'
      user = await factories.user({ name: username, settings: { locale: 'en' } }).save()
      post = await factories.post({ user_id: user.id, name: postname }).save()
      group = await factories.group({ name: 'Friends of Cheese' }).save()
    })

    describe('text for posts', () => {
      const versions = { post: undefined, chat: 'chat', mention: 'mention' }
      const textsFor = (post, locale) => ({
        announcement: PushNotification.textForAnnouncement(post, locale),
        ...Object.fromEntries(Object.entries(versions).map(([name, version]) =>
          [name, PushNotification.textForPost(post, group, version, locale)]))
      })

      beforeEach(() => post.load(['user', 'media']))

      it('names the person and the post, not the group, in every locale', () => {
        expect(textsFor(post, 'en')).to.deep.equal({
          announcement: 'Announcement from username: My Post',
          post: 'username: My Post',
          chat: 'username: My Post',
          mention: 'username mentioned you: My Post'
        })
        expect(textsFor(post, 'de')).to.deep.equal({
          announcement: 'Ankündigung von username: My Post',
          post: 'username: My Post',
          chat: 'username: My Post',
          mention: 'username hat dich erwähnt: My Post'
        })
        expect(textsFor(post, 'es')).to.deep.equal({
          announcement: 'Anuncio de username: My Post',
          post: 'username: My Post',
          chat: 'username: My Post',
          mention: 'username te mencionó: My Post'
        })
        expect(textsFor(post, 'fr')).to.deep.equal({
          announcement: 'Annonce de username : My Post',
          post: 'username : My Post',
          chat: 'username : My Post',
          mention: 'username vous a mentionné·e : My Post'
        })
        expect(textsFor(post, 'hi')).to.deep.equal({
          announcement: 'username की ओर से घोषणा: My Post',
          post: 'username: My Post',
          chat: 'username: My Post',
          mention: 'username ने आपका उल्लेख किया: My Post'
        })
        expect(textsFor(post, 'pt')).to.deep.equal({
          announcement: 'Anúncio de username: My Post',
          post: 'username: My Post',
          chat: 'username: My Post',
          mention: 'username mencionou você: My Post'
        })
      })

      it('uses the first line of a post without a title, up to 140 characters', () => {
        const chatText = description => {
          post.set({ name: null, description })
          return PushNotification.textForPost(post, group, 'chat', 'en')
        }
        const longLine = 'word '.repeat(24).trim() // 119 characters, longer than html-to-text wraps at
        expect(chatText(`<p></p><p>${longLine}</p><p>Second line</p>`)).to.equal(`username: ${longLine}`)

        const text = chatText(`<p>${'x'.repeat(200)}</p>`)
        expect(text).to.equal(`username: ${'x'.repeat(139)}…`)
      })

      it('says so when a chat is only an image', () => {
        post.set({ name: null, description: '' })
        post.relations.media.add(new Media({ type: 'image', url: 'https://example.com/a.png' }))
        expect(PushNotification.textForPost(post, group, 'chat', 'en')).to.equal('username sent an image')
      })

      it('still names the group when votes were reset', () => {
        expect(PushNotification.textForPost(post, group, 'voteReset', 'en'))
          .to.equal('username changed the options for proposal: "My Post" in Friends of Cheese. This has reset the votes')
      })
    })

    it('sets sent_at and disabled', function () {
      return pushNotification.send()
        .then(() => {
          return pushNotification.fetch()
            .then(pn => {
              expect(pn.get('sent_at')).not.to.equal(null)
              expect(pn.get('disabled')).to.be.true
            })
        })
    })

    // describe('with PUSH_NOTIFICATIONS_TESTING_ENABLED', () => {
    //   let tmpEnvVar2

    //   before(() => {
    //     tmpEnvVar2 = process.env.PUSH_NOTIFICATIONS_TESTING_ENABLED
    //     process.env.PUSH_NOTIFICATIONS_TESTING_ENABLED = 'true'
    //   })

    //   after(() => {
    //     process.env.PUSH_NOTIFICATIONS_TESTING_ENABLED = tmpEnvVar2
    //   })

    //   it('sets sent_at and disabled for a non-test device', async () => {
    //     await pushNotification.send()
    //     const pn = await pushNotification.fetch()
    //     expect(pn.get('sent_at')).not.to.equal(null)
    //     expect(pn.get('disabled')).to.be.true
    //     expect(OneSignal.notify).not.to.have.been.called()
    //   })

    //   it('sends for a test device', async () => {
    //     const testUser = await factories.user({ tester: true }).save()
    //     pushNotification.set('user_id', testUser.id)
    //     await pushNotification.save()
    //     await pushNotification.send()
    //     const pn = await pushNotification.fetch()
    //     expect(pn.get('sent_at')).not.to.equal(null)
    //     expect(pn.get('disabled')).to.be.false
    //     expect(OneSignal.notify).to.have.been.called()
    //   })
    // })
  })

  describe('with PUSH_NOTIFICATIONS_ENABLED', () => {
    before(() => {
      process.env.PUSH_NOTIFICATIONS_ENABLED = 'true'
    })

    it('sends push notification', async () => {
      await pushNotification.send()
      const pn = await pushNotification.fetch()

      expect(pn.get('sent_at')).not.to.equal(null)
      expect(pn.get('disabled')).to.be.false
      expect(OneSignal.notify).to.have.been.called()

      expect(notifyCall).to.deep.equal({
        readerId: user.id,
        alert: 'hi',
        path: '/post',
        badgeNo: 7
      })
    })

    it('leaves sent_at empty and resolves false when OneSignal fails', async () => {
      mockify(OneSignal, 'notify', spy(() => Promise.resolve(false)))

      const result = await pushNotification.send()
      const pn = await pushNotification.fetch()

      expect(result).to.equal(false)
      expect(OneSignal.notify).to.have.been.called()
      expect(pn.get('sent_at')).to.equal(null)
    })
  })

  describe('OneSignal.createNotificationObject', () => {
    const base = { readerId: '1', alert: 'hi', path: '/groups/a/post/5' }

    it('sets the heading, stack, collapse and idempotency keys', () => {
      const notification = OneSignal.createNotificationObject({
        ...base, heading: 'My Group', groupKey: 'group-7', collapseKey: 'chat-7', idempotencyKey: 'key'
      })
      expect(notification.headings).to.deep.equal({ en: 'My Group' })
      expect(notification.thread_id).to.equal('group-7')
      expect(notification.android_group).to.equal('group-7')
      expect(notification.collapse_id).to.equal('chat-7')
      expect(notification.idempotency_key).to.equal('key')
    })

    it('leaves them out of a push without a group, and keeps both ways to open the page', () => {
      const notification = OneSignal.createNotificationObject(base)
      for (const key of ['headings', 'thread_id', 'android_group', 'collapse_id', 'idempotency_key']) {
        expect(notification[key], key).to.equal(undefined)
      }
      expect(notification.data).to.deep.equal({ path: '/groups/a/post/5' })
      expect(notification.app_url).to.equal('hyloapp://groups/a/post/5')
    })
  })

  describe('OneSignal.notify', () => {
    beforeEach(() => unspyify(OneSignal, 'notify'))

    it('resolves false when the notification cannot be sent', async () => {
      const result = await OneSignal.notify({ alert: 'hi', path: '/post' })
      expect(result).to.equal(false)
    })
  })
})
