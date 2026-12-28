/* eslint-disable no-unused-expressions */
import '../../setup'
import factories from '../../setup/factories'
import path from 'path'
import { dependencyOf, spyify, unspyify, mockify } from '../../setup/helpers'

const notificationSentry = () => dependencyOf(
  path.resolve(__dirname, '../../../api/models/Notification.js'),
  path.resolve(__dirname, '../../../lib/sentry.js')
)

const destroyAllPushNotifications = () => {
  return PushNotification.fetchAll()
    .then(pns => pns.map(pn => pn.destroy()))
}

const relations = [
  'activity',
  'activity.post',
  'activity.post.user',
  'activity.post.groups',
  'activity.comment',
  'activity.comment.user',
  'activity.comment.post',
  'activity.comment.post.groups',
  'activity.parentComment',
  'activity.group',
  'activity.reader',
  'activity.actor'
]

// Alleviate some code duplication: grab the notification for an activity and
// load its relations
const preloadNotification = (activity, medium) =>
  new Activity(activity)
    .save()
    .then(a => new Notification({
      activity_id: a.id,
      medium
    }).save())
    .then(n => n.load(relations))

describe('Notification', function () {
  let activities, activity, actor, comment, group, post, reader

  before(() => {
    return factories.user({ avatar_url: 'http://joe.com/headshot.jpg', name: 'Joe' }).save()
      .then(u => { actor = u })
      .then(() => factories.post({ name: 'My Post', user_id: actor.id, description: 'The body of the post' }).save())
      .then(p => { post = p })
      .then(() => new Comment({ text: 'hi', user_id: actor.id, post_id: post.id }).save())
      .then(c => { comment = c })
      .then(() => factories.group({ name: 'My Group', slug: 'my-group' }).save())
      .then(c => { group = c })
      .then(() => group.posts().attach(post))
      .then(() => factories.user({ email: 'readersemail@hylo.com' }).save())
      .then(u => { reader = u })
      .then(() => group.members().attach(reader))
      .then(() => new Activity({
        post_id: post.id
      }).save())
      .then(a => {
        activity = a
        activities = {
          approvedJoinRequest: {
            meta: { reasons: ['approvedJoinRequest'] },
            reader_id: reader.id,
            actor_id: actor.id,
            group_id: group.id
          },
          newComment: {
            comment_id: comment.id,
            meta: { reasons: ['newComment'] },
            reader_id: reader.id,
            actor_id: actor.id
          },
          commentMention: {
            comment_id: comment.id,
            meta: { reasons: ['commentMention'] },
            reader_id: reader.id,
            actor_id: actor.id
          },
          joinRequest: {
            meta: { reasons: ['joinRequest'] },
            reader_id: reader.id,
            actor_id: actor.id,
            group_id: group.id
          },
          groupInvitation: {
            meta: { reasons: ['groupInvitation'] },
            reader_id: reader.id,
            actor_id: actor.id,
            group_id: group.id
          },
          mention: {
            post_id: post.id,
            meta: { reasons: ['mention'] },
            reader_id: reader.id,
            actor_id: actor.id
          },
          newPost: {
            post_id: post.id,
            meta: { reasons: [`newPost: ${group.id}`] },
            reader_id: reader.id,
            actor_id: actor.id,
            group_id: group.id
          }
        }
      })
  })

  beforeEach(() => destroyAllPushNotifications())

  describe('.send', () => {
    let originalEmailNotificationsEnabled
    beforeEach(() => mockify(OneSignal, 'notify'))
    beforeEach(() => {
      originalEmailNotificationsEnabled = process.env.EMAIL_NOTIFICATIONS_ENABLED
      process.env.EMAIL_NOTIFICATIONS_ENABLED = 'true'
    })
    afterEach(() => unspyify(OneSignal, 'notify'))
    afterEach(() => { process.env.EMAIL_NOTIFICATIONS_ENABLED = originalEmailNotificationsEnabled })

    it('sends a push for a new post', () => {
      return preloadNotification(activities.newPost, Notification.MEDIUM.Push)
        .then(notification => notification.send())
        .then(() => PushNotification.where({ user_id: reader.id }).fetchAll())
        .then(pns => {
          expect(pns.length).to.equal(1)
          const pn = pns.first()
          expect(pn.get('alert')).to.equal('Joe: My Post')
        })
    })

    it('sends a push for a mention in a post', () => {
      return preloadNotification(activities.mention, Notification.MEDIUM.Push)
        .then(notification => notification.send())
        .then(() => PushNotification.where({ user_id: reader.id }).fetchAll())
        .then(pns => {
          expect(pns.length).to.equal(1)
          const pn = pns.first()
          expect(pn.get('alert')).to.equal('Joe mentioned you: My Post')
        })
    })

    describe('with a user with push notifications for comments enabled', () => {
      it('sends no push for a comment', () => {
        return preloadNotification(activities.newComment, Notification.MEDIUM.Push)
          .then(notification => notification.send())
          .then(() => PushNotification.where({ user_id: reader.id }).fetchAll())
          .then(pns => expect(pns.length).to.equal(0))
      })
    })

    describe('to a user with push notifications for comments enabled', () => {
      beforeEach(() => reader.addSetting({ comment_notifications: 'push' }, true))
      afterEach(() => reader.removeSetting('comment_notifications', true))

      it('sends a push for a comment', () => {
        return preloadNotification(activities.newComment, Notification.MEDIUM.Push)
          .then(notification => notification.send())
          .then(() => PushNotification.where({ user_id: reader.id }).fetchAll())
          .then(pns => {
            expect(pns.length).to.equal(1)
            const pn = pns.first()
            expect(pn.get('alert')).to.equal(`Joe: "${comment.text()}" (in "My Post")`)
          })
      })

      it('uses a public post URL for comment push when the post is public and the reader is not in the linked group', () => {
        return group.members().detach(reader)
          .then(() => post.save({ is_public: true }, { patch: true }))
          .then(() => preloadNotification(activities.newComment, Notification.MEDIUM.Push))
          .then(notification => notification.send())
          .then(() => PushNotification.where({ user_id: reader.id }).fetchAll())
          .then(pns => {
            expect(pns.length).to.equal(1)
            const pn = pns.first()
            expect(pn.get('path')).to.match(/\/public\/post\//)
          })
          .finally(() => group.members().attach(reader))
      })

      it('includes commentId as a query param in the comment push path', () => {
        return preloadNotification(activities.newComment, Notification.MEDIUM.Push)
          .then(notification => notification.send())
          .then(() => PushNotification.where({ user_id: reader.id }).fetchAll())
          .then(pns => {
            expect(pns.length).to.equal(1)
            expect(pns.first().get('path')).to.contain(`commentId=${comment.id}`)
          })
      })

      it('uses activity.group_id for the comment push path when set', () => {
        const activityWithGroup = {
          comment_id: comment.id,
          meta: { reasons: ['newComment'] },
          reader_id: reader.id,
          actor_id: actor.id,
          group_id: group.id
        }
        return preloadNotification(activityWithGroup, Notification.MEDIUM.Push)
          .then(notification => notification.send())
          .then(() => PushNotification.where({ user_id: reader.id }).fetchAll())
          .then(pns => {
            expect(pns.length).to.equal(1)
            const path = pns.first().get('path')
            expect(path).to.contain('/groups/my-group/')
            expect(path).to.contain(`commentId=${comment.id}`)
          })
      })

      it('sends a push for a mention in a comment', () => {
        return preloadNotification(activities.commentMention, Notification.MEDIUM.Push)
          .then(notification => notification.send())
          .then(() => PushNotification.where({ user_id: reader.id }).fetchAll())
          .then(pns => {
            expect(pns.length).to.equal(1)
            const pn = pns.first()
            expect(pn.get('alert')).to.equal('Joe mentioned you: "hi" (in "My Post")')
          })
      })
    })

    it('sends a push for a join request', () => {
      return preloadNotification(activities.joinRequest, Notification.MEDIUM.Push)
        .then(notification => notification.send())
        .then(() => PushNotification.where({ user_id: reader.id }).fetchAll())
        .then(pns => {
          expect(pns.length).to.equal(1)
          const pn = pns.first()
          expect(pn.get('alert')).to.equal('Joe asked to join My Group')
        })
    })

    it('sends a push for a space join request naming the space and parent group', async () => {
      const parentGroup = await factories.group({ name: 'Parent Group', slug: `parent-jr-${Date.now()}` }).save()
      const space = await factories.group({
        name: 'The Space',
        slug: `the-space-jr-${Date.now()}`,
        type: 'space',
        parent_id: parentGroup.id
      }).save()
      const notification = await preloadNotification({
        meta: { reasons: ['joinRequest'] },
        reader_id: reader.id,
        actor_id: actor.id,
        group_id: space.id,
        other_group_id: parentGroup.id
      }, Notification.MEDIUM.Push)
      await notification.send()
      const pns = await PushNotification.where({ user_id: reader.id }).fetchAll()
      expect(pns.length).to.equal(1)
      const pn = pns.first()
      expect(pn.get('alert')).to.equal('Joe asked to join The Space in Parent Group')
      expect(pn.get('path')).to.contain(`/groups/${parentGroup.get('slug')}/spaces/${space.get('slug')}/requests`)
    })

    it('sends a push for a group invitation', () => {
      return preloadNotification(activities.groupInvitation, Notification.MEDIUM.Push)
        .then(notification => notification.send())
        .then(() => PushNotification.where({ user_id: reader.id }).fetchAll())
        .then(pns => {
          expect(pns.length).to.equal(1)
          const pn = pns.first()
          expect(pn.get('alert')).to.equal('Joe has invited you to join them in My Group')
          expect(pn.get('path')).to.contain('/my/invitations')
        })
    })

    it('sends a push for a space invitation naming the space and parent group', async () => {
      const parentGroup = await factories.group({ name: 'Parent Group', slug: `parent-inv-${Date.now()}` }).save()
      const space = await factories.group({
        name: 'The Space',
        slug: `the-space-inv-${Date.now()}`,
        type: 'space',
        parent_id: parentGroup.id
      }).save()
      const notification = await preloadNotification({
        meta: { reasons: ['groupInvitation'] },
        reader_id: reader.id,
        actor_id: actor.id,
        group_id: space.id,
        other_group_id: parentGroup.id
      }, Notification.MEDIUM.Push)
      await notification.send()
      const pns = await PushNotification.where({ user_id: reader.id }).fetchAll()
      expect(pns.length).to.equal(1)
      const pn = pns.first()
      expect(pn.get('alert')).to.equal('Joe has invited you to join them in space The Space in Parent Group')
      expect(pn.get('path')).to.contain('/my/invitations')
    })

    it('sends a push for an approved join request', () => {
      return preloadNotification(activities.approvedJoinRequest, Notification.MEDIUM.Push)
        .then(notification => notification.send())
        .then(() => PushNotification.where({ user_id: reader.id }).fetchAll())
        .then(pns => {
          expect(pns.length).to.equal(1)
          const pn = pns.first()
          expect(pn.get('alert')).to.equal('Joe approved your request to join My Group')
        })
    })

    it('sends an email for a mention in a post', () => {
      spyify(Email, 'sendPostMentionNotification', opts => {
        expect(opts).to.contain({
          email: 'readersemail@hylo.com'
        })

        expect(opts.sender).to.contain({
          name: 'Joe (via Hylo)'
        })

        expect(opts.data.group_name).to.equal('My Group')
        expect(opts.data.post).to.exist
      })

      return preloadNotification(activities.mention, Notification.MEDIUM.Email)
        .then(notification => notification.send())
        .then(() => {
          expect(Email.sendPostMentionNotification).to.have.been.called()
        })
        .then(() => unspyify(Email, 'sendPostMentionNotification'))
    })

    it('names the parent group and space in a new post email', async () => {
      const parentGroup = await factories.group({ name: 'Parent Group', slug: `parent-post-email-${Date.now()}` }).save()
      const space = await factories.group({
        name: 'doughnut_economics',
        slug: `doughnut-econ-${Date.now()}`,
        type: 'space',
        parent_id: parentGroup.id
      }).save()
      await space.members().attach(reader)
      const spacePost = await factories.post({
        name: 'A Space Post',
        user_id: actor.id,
        description: 'Posted in a space'
      }).save()
      await space.posts().attach(spacePost)
      spyify(Email, 'sendPostNotification', opts => {
        expect(opts.data.group_name).to.equal('Parent Group > doughnut_economics')
      })
      const notification = await preloadNotification({
        post_id: spacePost.id,
        meta: { reasons: [`newPost: ${space.id}`] },
        reader_id: reader.id,
        actor_id: actor.id,
        group_id: space.id
      }, Notification.MEDIUM.Email)
      await notification.send()
      expect(Email.sendPostNotification).to.have.been.called()
      unspyify(Email, 'sendPostNotification')
    })

    it('names a member group in a new post email when the post is also in a group the reader is not in', async () => {
      const otherGroup = await factories.group({ name: 'GroupX', slug: `group-x-${Date.now()}` }).save()
      const sharedPost = await factories.post({
        name: 'Shared Post',
        user_id: actor.id,
        description: 'Posted to two groups'
      }).save()
      // Attach the non-member group first so Activity.groupIds[0] would be GroupX
      await otherGroup.posts().attach(sharedPost)
      await group.posts().attach(sharedPost)
      spyify(Email, 'sendPostNotification', opts => {
        expect(opts.data.group_name).to.equal('My Group')
        expect(opts.data.group_name).not.to.equal('GroupX')
      })
      const notification = await preloadNotification({
        post_id: sharedPost.id,
        meta: { reasons: [`newPost: ${group.id}`] },
        reader_id: reader.id,
        actor_id: actor.id,
        group_id: group.id
      }, Notification.MEDIUM.Email)
      await notification.send()
      expect(Email.sendPostNotification).to.have.been.called()
      unspyify(Email, 'sendPostNotification')
    })

    it('does not name a non-member group even when that group is set on the activity', async () => {
      const otherGroup = await factories.group({ name: 'GroupX', slug: `group-x-act-${Date.now()}` }).save()
      const sharedPost = await factories.post({
        name: 'Shared Post',
        user_id: actor.id,
        description: 'Posted to two groups'
      }).save()
      await otherGroup.posts().attach(sharedPost)
      await group.posts().attach(sharedPost)
      spyify(Email, 'sendPostNotification', opts => {
        expect(opts.data.group_name).to.equal('My Group')
      })
      const notification = await preloadNotification({
        post_id: sharedPost.id,
        meta: { reasons: [`newPost: ${otherGroup.id}`] },
        reader_id: reader.id,
        actor_id: actor.id,
        group_id: otherGroup.id
      }, Notification.MEDIUM.Email)
      await notification.send()
      expect(Email.sendPostNotification).to.have.been.called()
      unspyify(Email, 'sendPostNotification')
    })

    it('sends no email for a comment', () => {
      spyify(Email, 'sendPostNotification')

      return preloadNotification(activities.newComment, Notification.MEDIUM.Email)
        .then(notification => notification.send())
        .then(() => {
          expect(Email.sendPostNotification).not.to.have.been.called()
        })
        .finally(() => unspyify(Email, 'sendPostNotification'))
    })

    it('sends no email for a mention in a comment', () => {
      spyify(Email, 'sendPostNotification')

      return preloadNotification(activities.commentMention, Notification.MEDIUM.Email)
        .then(notification => notification.send())
        .then(() => {
          expect(Email.sendPostNotification).not.to.have.been.called()
        })
        .then(() => unspyify(Email, 'sendPostNotification'))
    })

    it('sends an email for a joinRequest', () => {
      spyify(Email, 'sendJoinRequestNotification', opts => {
        expect(opts).to.contain({
          email: 'readersemail@hylo.com'
        })

        expect(opts.sender).to.contain({
          name: 'My Group (via Hylo)'
        })

        expect(opts.data).to.contain({
          group_name: 'My Group',
          requester_name: 'Joe'
        })
      })

      return preloadNotification(activities.joinRequest, Notification.MEDIUM.Email)
        .then(notification => notification.send())
        .then(() => {
          expect(Email.sendJoinRequestNotification).to.have.been.called()
        })
        .then(() => unspyify(Email, 'sendJoinRequestNotification'))
    })

    it('sends an email for a space joinRequest naming the space and parent group', async () => {
      const parentGroup = await factories.group({ name: 'Parent Group', slug: `parent-jr-email-${Date.now()}` }).save()
      const space = await factories.group({
        name: 'The Space',
        slug: `the-space-jr-email-${Date.now()}`,
        type: 'space',
        parent_id: parentGroup.id
      }).save()
      spyify(Email, 'sendJoinRequestNotification', opts => {
        expect(opts.sender).to.contain({
          name: 'Parent Group > The Space (via Hylo)'
        })
        expect(opts.data).to.contain({
          group_name: 'The Space in Parent Group',
          requester_name: 'Joe'
        })
        expect(opts.data.settings_url).to.contain(`/groups/${parentGroup.get('slug')}/spaces/${space.get('slug')}/requests`)
      })
      const notification = await preloadNotification({
        meta: { reasons: ['joinRequest'] },
        reader_id: reader.id,
        actor_id: actor.id,
        group_id: space.id,
        other_group_id: parentGroup.id
      }, Notification.MEDIUM.Email)
      await notification.send()
      expect(Email.sendJoinRequestNotification).to.have.been.called()
      unspyify(Email, 'sendJoinRequestNotification')
    })

    it('sends an email for an approvedJoinRequest', () => {
      spyify(Email, 'sendApprovedJoinRequestNotification', opts => {
        expect(opts).to.contain({
          email: 'readersemail@hylo.com'
        })

        expect(opts.sender).to.contain({
          name: 'My Group (via Hylo)'
        })

        expect(opts.data).to.contain({
          group_name: 'My Group',
          approver_name: 'Joe'
        })
        expect(opts.data.group_url).to.match(/\/groups\/my-group\//)
        const introduceUrl = new URL(opts.data.introduce_url)
        expect(introduceUrl.pathname).to.match(/^\/groups\/my-group\//)
        expect(introduceUrl.searchParams.get('create')).to.equal('post')
        expect(introduceUrl.searchParams.get('ctt')).to.equal('approved_join_request_introduce_email')
      })

      return preloadNotification(activities.approvedJoinRequest, Notification.MEDIUM.Email)
        .then(notification => notification.send())
        .then(() => {
          expect(Email.sendApprovedJoinRequestNotification).to.have.been.called()
        })
        .then(() => unspyify(Email, 'sendApprovedJoinRequestNotification'))
    })

    it('throws and leaves sent_at empty when the email is not delivered', async () => {
      mockify(Email, 'sendApprovedJoinRequestNotification', () => Promise.resolve(false))
      const notification = await preloadNotification(activities.approvedJoinRequest, Notification.MEDIUM.Email)
      try {
        await expect(notification.send()).to.be.rejectedWith(/not delivered/)
      } finally {
        unspyify(Email, 'sendApprovedJoinRequestNotification')
      }
      const reloaded = await Notification.find(notification.id)
      expect(reloaded.get('sent_at')).to.equal(null)
    })

    it('throws when the push is not delivered', async () => {
      mockify(OneSignal, 'notify', () => Promise.resolve(false))
      const notification = await preloadNotification(activities.approvedJoinRequest, Notification.MEDIUM.Push)
      await expect(notification.send()).to.be.rejectedWith(/not delivered/)
      const reloaded = await Notification.find(notification.id)
      expect(reloaded.get('sent_at')).to.equal(null)
    })

    it('skips a reason that has no email without throwing', async () => {
      const sentry = notificationSentry()
      mockify(sentry, 'captureException', () => {})
      const captureException = sentry.captureException
      const notification = await preloadNotification(activities.newComment, Notification.MEDIUM.Email)
      try {
        expect(await notification.sendEmail()).to.equal(Notification.EMAIL_SKIPPED)
        await notification.send()
      } finally {
        unspyify(sentry, 'captureException')
      }
      expect(captureException).to.have.been.called()
      expect(captureException.__spy.calls[0][1].level).to.equal('warning')
      const reloaded = await Notification.find(notification.id)
      expect(reloaded.get('sent_at')).not.to.equal(null)
    })
  })

  describe('.sendUnsent', () => {
    let originalEmailNotificationsEnabled

    beforeEach(async () => {
      await bookshelf.knex('notifications').del()
      originalEmailNotificationsEnabled = process.env.EMAIL_NOTIFICATIONS_ENABLED
      process.env.EMAIL_NOTIFICATIONS_ENABLED = 'true'
    })

    afterEach(() => {
      process.env.EMAIL_NOTIFICATIONS_ENABLED = originalEmailNotificationsEnabled
      unspyify(Email, 'sendApprovedJoinRequestNotification')
    })

    it('records failed_at and leaves sent_at empty when the email is not delivered', async () => {
      mockify(Email, 'sendApprovedJoinRequestNotification', () => Promise.resolve(false))
      const notification = await preloadNotification(activities.approvedJoinRequest, Notification.MEDIUM.Email)

      await Notification.sendUnsent()

      const reloaded = await Notification.find(notification.id)
      expect(reloaded.get('sent_at')).to.equal(null)
      expect(reloaded.get('failed_at')).not.to.equal(null)
      expect(reloaded.get('processing_started_at')).to.equal(null)
    })
  })

  describe('#claimUnsentIds', () => {
    beforeEach(() => bookshelf.knex('notifications').del())

    it('claims only unsent notifications', () => {
      return Promise.join(
        new Notification({
          activity_id: activity.id,
          medium: Notification.MEDIUM.Email,
          sent_at: (new Date()).toISOString(),
          created_at: new Date()
        }).save(),
        new Notification({
          activity_id: activity.id,
          medium: Notification.MEDIUM.Push,
          created_at: new Date()
        }).save(),
        new Notification({
          activity_id: activity.id,
          medium: Notification.MEDIUM.InApp,
          created_at: new Date()
        }).save())
        .then(() => Notification.claimUnsentIds())
        .then(ids => {
          expect(ids).to.have.length(2)
          return Notification.query(q => q.whereIn('id', ids)).fetchAll()
        })
        .then(notifications => {
          expect(notifications.pluck('medium').sort()).to.deep.equal([
            Notification.MEDIUM.Push,
            Notification.MEDIUM.InApp
          ].sort())
        })
    })

    const minutesAgo = minutes => new Date(Date.now() - minutes * 60000)

    const unsentNotification = async timestamps => {
      const notification = await new Notification({
        activity_id: activity.id,
        medium: Notification.MEDIUM.Email
      }).save()
      await bookshelf.knex('notifications').where({ id: notification.id }).update(timestamps)
      return Number(notification.id)
    }

    it('reclaims a failed notification an hour after it failed', async () => {
      const id = await unsentNotification({ created_at: minutesAgo(180), failed_at: minutesAgo(120) })
      expect(await Notification.claimUnsentIds()).to.deep.equal([id])
    })

    it('waits an hour before reclaiming a failed notification', async () => {
      await unsentNotification({ created_at: minutesAgo(60), failed_at: minutesAgo(20) })
      expect(await Notification.claimUnsentIds()).to.deep.equal([])
    })

    it('does not claim notifications older than six hours', async () => {
      await unsentNotification({ created_at: minutesAgo(7 * 60) })
      expect(await Notification.claimUnsentIds()).to.deep.equal([])
    })

    describe('for pushes', () => {
      const unsentPush = async timestamps => {
        const id = await unsentNotification(timestamps)
        await bookshelf.knex('notifications').where({ id }).update({ medium: Notification.MEDIUM.Push })
        return id
      }

      it('reclaims a failed push two minutes after it failed', async () => {
        await unsentPush({ created_at: minutesAgo(5), failed_at: minutesAgo(1) })
        const id = await unsentPush({ created_at: minutesAgo(5), failed_at: minutesAgo(2.1) })
        expect(await Notification.claimUnsentIds()).to.deep.equal([id])
      })

      it('does not claim a push created more than 15 minutes ago', async () => {
        await unsentPush({ created_at: minutesAgo(16), failed_at: minutesAgo(5) })
        await unsentPush({ created_at: minutesAgo(16) })
        const id = await unsentPush({ created_at: minutesAgo(14), failed_at: minutesAgo(5) })
        expect(await Notification.claimUnsentIds()).to.deep.equal([id])
      })
    })

    it('skips notifications claimed in the last 30 minutes and reclaims stale claims', async () => {
      await unsentNotification({ created_at: minutesAgo(20), processing_started_at: minutesAgo(10) })
      const staleId = await unsentNotification({ created_at: minutesAgo(60), processing_started_at: minutesAgo(40) })
      expect(await Notification.claimUnsentIds()).to.deep.equal([staleId])
    })
  })

  describe('.sendUnsent retries', () => {
    let originalEmailNotificationsEnabled

    beforeEach(async () => {
      await bookshelf.knex('notifications').del()
      originalEmailNotificationsEnabled = process.env.EMAIL_NOTIFICATIONS_ENABLED
      process.env.EMAIL_NOTIFICATIONS_ENABLED = 'true'
      mockify(Email, 'sendApprovedJoinRequestNotification', () => Promise.resolve({ success: true }))
    })

    afterEach(() => {
      process.env.EMAIL_NOTIFICATIONS_ENABLED = originalEmailNotificationsEnabled
      unspyify(Email, 'sendApprovedJoinRequestNotification')
    })

    it('sends a notification that failed more than an hour ago', async () => {
      const notification = await preloadNotification(activities.approvedJoinRequest, Notification.MEDIUM.Email)
      const threeHoursAgo = new Date(Date.now() - 3 * 3600000)
      const twoHoursAgo = new Date(Date.now() - 2 * 3600000)
      await bookshelf.knex('notifications').where({ id: notification.id })
        .update({ created_at: threeHoursAgo, failed_at: twoHoursAgo })

      await Notification.sendUnsent()

      const reloaded = await Notification.find(notification.id)
      expect(Email.sendApprovedJoinRequestNotification).to.have.been.called.exactly(1)
      expect(reloaded.get('sent_at')).not.to.equal(null)
    })
  })

  describe('.sendUnsent push retries', () => {
    let originalPushEnabled

    beforeEach(async () => {
      await bookshelf.knex('notifications').del()
      originalPushEnabled = process.env.PUSH_NOTIFICATIONS_ENABLED
      process.env.PUSH_NOTIFICATIONS_ENABLED = 'true'
      mockify(Queue, 'classMethod', () => Promise.resolve())
    })

    afterEach(() => {
      process.env.PUSH_NOTIFICATIONS_ENABLED = originalPushEnabled
      unspyify(Queue, 'classMethod')
      unspyify(OneSignal, 'notify')
      unspyify(global, 'fetch')
    })

    const failPushes = () => mockify(OneSignal, 'notify', () => Promise.resolve(false))
    const makeRetryable = notification => bookshelf.knex('notifications').where({ id: notification.id })
      .update({ failed_at: new Date(Date.now() - 3 * 60000) })

    it('queues one retry for the pushes that failed', async () => {
      failPushes()
      const notification = await preloadNotification(activities.newPost, Notification.MEDIUM.Push)
      await preloadNotification(activities.mention, Notification.MEDIUM.Push)

      await Notification.sendUnsent()

      const reloaded = await Notification.find(notification.id)
      expect(reloaded.get('sent_at')).to.equal(null)
      expect(reloaded.get('failed_at')).not.to.equal(null)
      expect(Queue.classMethod).to.have.been.called.exactly(1)
      expect(Queue.classMethod).to.have.been.called.with('Notification', 'sendUnsent', {}, 135000)
    })

    it('queues no retry that would run more than 15 minutes after the push was created', async () => {
      failPushes()
      const notification = await preloadNotification(activities.newPost, Notification.MEDIUM.Push)
      await bookshelf.knex('notifications').where({ id: notification.id })
        .update({ created_at: new Date(Date.now() - 14 * 60000) })

      await Notification.sendUnsent()

      expect(OneSignal.notify).to.have.been.called.exactly(1)
      expect(Queue.classMethod).not.to.have.been.called()
    })

    it('queues no quick retry for a failed email', async () => {
      const originalEmailEnabled = process.env.EMAIL_NOTIFICATIONS_ENABLED
      process.env.EMAIL_NOTIFICATIONS_ENABLED = 'true'
      mockify(Email, 'sendApprovedJoinRequestNotification', () => Promise.resolve(false))
      try {
        await preloadNotification(activities.approvedJoinRequest, Notification.MEDIUM.Email)
        await Notification.sendUnsent()
        expect(Email.sendApprovedJoinRequestNotification).to.have.been.called.exactly(1)
        expect(Queue.classMethod).not.to.have.been.called()
      } finally {
        process.env.EMAIL_NOTIFICATIONS_ENABLED = originalEmailEnabled
        unspyify(Email, 'sendApprovedJoinRequestNotification')
      }
    })

    it('delivers a push once when OneSignal accepted it but the answer was lost', async () => {
      // Like OneSignal: a push whose idempotency key was already accepted isn't sent again.
      // The OneSignal client uses the built-in fetch, which nock can't intercept.
      const requests = []
      const delivered = new Map()
      mockify(global, 'fetch', async (url, { body }) => {
        expect(url).to.contain('api.onesignal.com')
        const push = JSON.parse(body)
        requests.push(push)
        if (!delivered.has(push.idempotency_key)) delivered.set(push.idempotency_key, push)
        if (requests.length === 1) throw new Error('socket hang up')
        return new Response(JSON.stringify({ id: 'accepted-the-first-time' }), { headers: { 'content-type': 'application/json' } })
      })
      const notification = await preloadNotification(activities.newPost, Notification.MEDIUM.Push)

      await Notification.sendUnsent()
      expect((await Notification.find(notification.id)).get('sent_at')).to.equal(null)

      await makeRetryable(notification)
      await Notification.sendUnsent()

      expect((await Notification.find(notification.id)).get('sent_at')).not.to.equal(null)
      expect(requests.length).to.equal(2)
      expect(requests[0].idempotency_key).to.match(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
      expect(delivered.size).to.equal(1)
    })

    it('uses a different key for each notification', async () => {
      const keys = []
      mockify(OneSignal, 'notify', opts => { keys.push(opts.idempotencyKey) })
      await preloadNotification(activities.newPost, Notification.MEDIUM.Push)
      await preloadNotification(activities.newPost, Notification.MEDIUM.Push)
      await Notification.sendUnsent()
      expect(keys.length).to.equal(2)
      expect(keys[0]).not.to.equal(keys[1])
    })
  })

  describe('how pushes look and stack', () => {
    let originalPushEnabled, sent, space

    before(async () => {
      space = await factories.group({ name: 'My Space', slug: 'my-group-space', type: 'space', parent_id: group.id }).save()
      await space.members().attach(reader)
    })

    beforeEach(() => {
      originalPushEnabled = process.env.PUSH_NOTIFICATIONS_ENABLED
      process.env.PUSH_NOTIFICATIONS_ENABLED = 'true'
      mockify(OneSignal, 'notify', opts => { sent = opts })
    })

    afterEach(() => {
      process.env.PUSH_NOTIFICATIONS_ENABLED = originalPushEnabled
      unspyify(OneSignal, 'notify')
    })

    const push = async activity => {
      sent = null
      await (await preloadNotification(activity, Notification.MEDIUM.Push)).send()
      return sent
    }

    it('has the group as heading and stack for posts, join requests and tasks', async () => {
      const reasons = ['announcement', 'approvedJoinRequest', 'joinRequest', 'groupInvitation', 'eventInvitation',
        'postFulfilled', 'taskAssigned', 'taskStatusChanged', 'taskDueSoon', 'memberJoinedGroup']
      for (const reason of reasons) {
        const opts = await push({ ...activities.newPost, meta: { reasons: [reason], statusName: 'Done', when: 'today' } })
        expect(opts.heading, reason).to.equal('My Group')
        expect(opts.groupKey, reason).to.equal(`group-${group.id}`)
        expect(opts.collapseKey, reason).to.equal(undefined)
      }
    })

    it('stacks a space with its parent group, under its own name', async () => {
      const opts = await push({ ...activities.newPost, group_id: space.id })
      expect(opts.heading).to.equal('My Space')
      expect(opts.groupKey).to.equal(`group-${group.id}`)
    })

    it('collapses chat pushes per room, but not a mention in a chat', async () => {
      const chat = { ...activities.newPost, meta: { reasons: [`chat: ${group.id}`] } }
      expect((await push(chat)).collapseKey).to.equal(`chat-${group.id}`)

      const spaceChat = await push({ ...chat, group_id: space.id })
      expect(spaceChat.collapseKey).to.equal(`chat-${space.id}`)
      expect(spaceChat.groupKey).to.equal(`group-${group.id}`)

      const mention = await push({ ...chat, meta: { reasons: [`chat: ${group.id}`, 'mention'] } })
      expect(mention.alert).to.equal('Joe mentioned you: My Post')
      expect(mention.collapseKey).to.equal(undefined)
    })
  })

  describe('.updateUserSocketRoom', () => {
    const payloadFor = async activity => {
      const originalSockets = sails.sockets
      let payload
      sails.sockets = { broadcast: (room, type, data) => { payload = data } }
      try {
        const notification = await preloadNotification(activity, Notification.MEDIUM.InApp)
        await notification.updateUserSocketRoom(reader.id)
      } finally {
        sails.sockets = originalSockets
      }
      return payload
    }

    it('says whether a comment replies to the reader', async () => {
      const readersPost = await factories.post({ user_id: reader.id }).save()
      const readersComment = await new Comment({ text: 'mine', user_id: reader.id, post_id: post.id }).save()
      const newComment = { ...activities.newComment, post_id: post.id }

      expect((await payloadFor(newComment)).activity.replyToYou).to.equal(false)
      expect((await payloadFor({ ...newComment, post_id: readersPost.id })).activity.replyToYou).to.equal(true)
      expect((await payloadFor({ ...newComment, parent_comment_id: readersComment.id })).activity.replyToYou).to.equal(true)
    })

    it("includes a space's parent group so the web app can link to it", async () => {
      const space = await factories.group({ type: 'space', parent_id: group.id }).save()
      const { activity } = await payloadFor({ ...activities.mention, group_id: space.id })
      expect(activity.group.type).to.equal('space')
      expect(activity.group.parentGroup.slug).to.equal('my-group')
    })
  })

  // NOTE: Notification no longer has sendCommentNotificationEmail and
  // comment emails are not sent via this model anymore.

  describe('.priorityReason', () => {
    it('picks higher-priority reasons', () => {
      expect(Notification.priorityReason([
        'approvedJoinRequest: yay', 'followAdd: your face', 'newPost: yes'
      ])).to.equal('newPost')
    })

    it('returns the empty string as a fallthrough', () => {
      expect(Notification.priorityReason(['wat', 'lol'])).to.equal('')
    })

    it('recognizes groupInvitation', () => {
      expect(Notification.priorityReason(['groupInvitation'])).to.equal('groupInvitation')
    })
  })

  // The workflow here is roughly:
  //  - create a socket server (attached to Redis via the adapter)
  //  - for each test, create a fresh socket client
  //  - once the client has connected, create the activity and load its relations
  //  - within each fixture, add a socket listener for `newNotification`
  //  - make the assertion and call `done` within the socket listener
  //  - end each fixture with the call to `updateUserSocketRoom`
  //  - take down the socket server
  //  Nothing is mocked here, so may not be the most rapid tests in the world.
  // describe('updateUserSocketRoom', () => {
  //   let notification, socketActivity, socketClient, socketServer, ioServer

  //   before(() => {
  //     const app = express();
  //     const server = http.createServer(app);
  //     const io = new SocketServer(server);
  //     ioServer = io.listen(3333)

  //     socketServer = ioServer.adapter(redis(process.env.REDIS_URL))
  //     socketServer.on('connection', s => {
  //       s.join(userRoom(reader.id))
  //     })
  //   })

  //   after(() => {
  //     ioServer.close()
  //   })

  //   beforeEach(done => {
  //     socketClient = ioClient.connect('http://localhost:3333', {
  //       transports: ['websocket'],
  //       'force new connection': true
  //     })
  //     socketClient.on('connect', () => {
  //       return preloadNotification(socketActivity, Notification.MEDIUM.InApp)
  //         .then(n => {
  //           notification = n
  //           done()
  //         })
  //     })
  //   })

  //   afterEach(() => {
  //     if (socketClient.connected) {
  //       socketClient.disconnect()
  //     }
  //   })

  //   // TODO: Feels like a good place for snapshots...
  //   describe('new posts', () => {
  //     before(() => {
  //       socketActivity = activities.newPost
  //     })

  //     it('updates socket room with the correct action', done => {
  //       socketClient.on('newNotification', data => {
  //         expect(data.activity.action).to.equal('newPost')
  //         done()
  //       })

  //       notification.updateUserSocketRoom(reader.id)
  //     })

  //     it('updates socket room with the correct actor', done => {
  //       socketClient.on('newNotification', data => {
  //         const expected = {
  //           avatarUrl: 'http://joe.com/headshot.jpg',
  //           name: 'Joe',
  //           id: actor.id
  //         }
  //         const actual = data.activity.actor
  //         expect(actual).to.deep.equal(expected)
  //         done()
  //       })

  //       notification.updateUserSocketRoom(reader.id)
  //     })

  //     it('updates socket room with the correct post', done => {
  //       socketClient.on('newNotification', data => {
  //         const expected = {
  //           details: 'The body of the post',
  //           id: post.id,
  //           title: 'My Post'
  //         }
  //         const actual = data.activity.post
  //         expect(actual).to.deep.equal(expected)
  //         done()
  //       })

  //       notification.updateUserSocketRoom(reader.id)
  //     })

  //     it('updates socket room with the correct group', done => {
  //       socketClient.on('newNotification', data => {
  //         const expected = {
  //           id: group.id,
  //           name: 'My Group',
  //           slug: 'my-group'
  //         }
  //         const actual = data.activity.group
  //         expect(actual).to.deep.equal(expected)
  //         done()
  //       })

  //       notification.updateUserSocketRoom(reader.id)
  //     })
  //   })

  //   describe('post mentions', () => {
  //     before(() => {
  //       socketActivity = activities.mention
  //     })

  //     it('updates socket room with the correct action', done => {
  //       socketClient.on('newNotification', data => {
  //         expect(data.activity.action).to.equal('mention')
  //         done()
  //       })

  //       notification.updateUserSocketRoom(reader.id)
  //     })
  //   })

  //   describe('comment mentions', () => {
  //     before(() => {
  //       socketActivity = activities.commentMention
  //     })

  //     it('updates socket room with the correct action', done => {
  //       socketClient.on('newNotification', data => {
  //         expect(data.activity.action).to.equal('commentMention')
  //         done()
  //       })

  //       notification.updateUserSocketRoom(reader.id)
  //     })
  //   })

  //   describe('join requests', () => {
  //     before(() => {
  //       socketActivity = activities.joinRequest
  //     })

  //     it('updates socket room with the correct action', done => {
  //       socketClient.on('newNotification', data => {
  //         expect(data.activity.action).to.equal('joinRequest')
  //         done()
  //       })

  //       notification.updateUserSocketRoom(reader.id)
  //     })
  //   })

  //   describe('approved join requests', () => {
  //     before(() => {
  //       socketActivity = activities.approvedJoinRequest
  //     })

  //     it('updates socket room with the correct action', done => {
  //       socketClient.on('newNotification', data => {
  //         expect(data.activity.action).to.equal('approvedJoinRequest')
  //         done()
  //       })

  //       notification.updateUserSocketRoom(reader.id)
  //     })
  //   })

  //   describe('comments', () => {
  //     before(() => {
  //       socketActivity = activities.newComment
  //     })

  //     it('updates socket room with the correct action', done => {
  //       socketClient.on('newNotification', data => {
  //         expect(data.activity.action).to.equal('newComment')
  //         done()
  //       })

  //       notification.updateUserSocketRoom(reader.id)
  //     })
  //   })
  // })

  // sendPushAnnouncement is not a function, so no test for you!
  // describe('sendPushAnnouncement', () => {
  //   let post, notification, reader, group, activity, user, alertText, path

  //   before(async () => {
  //     reader = await factories.user().save()
  //     user = await factories.user().save()
  //     group = await factories.group({ name: 'This is the best group' }).save()
  //     post = await factories.post({ user_id: user.id }).save()
  //     await group.posts().attach(post)
  //     activity = await factories.activity({ post_id: post.id, reader_id: reader.id, group_id: group.id }).save()
  //     notification = await factories.notification({ activity_id: activity.id }).save()
  //     await post.load('user')
  //     await notification.load(['activity', 'activity.group', 'activity.post.groups', 'activity.reader', 'activity.post.user'])
  //     notification.relations.activity.relations.reader.sendPushNotification = spy((inAlertText, inPath) => {
  //       alertText = inAlertText
  //       path = inPath
  //     })
  //   })

  //   it('calls sendPushNotification with the correct params', async () => {
  //     await notification.sendPushAnnouncement()
  //     expect(notification.relations.activity.relations.reader.sendPushNotification).to.have.been.called()
  //     expect(alertText).to.equal(PushNotification.textForAnnouncement(post, 'en'))
  //     expect(path).to.equal(new URL(Frontend.Route.post(post, group)).pathname)
  //   })
  // })
})

describe('former group member notifications', () => {
  async function groupMentionActivity (reader, actor, group) {
    const post = await factories.post({ user_id: actor.id }).save()
    await group.posts().attach(post)
    const activity = await Activity.forge({
      reader_id: reader.id,
      actor_id: actor.id,
      post_id: post.id,
      meta: { reasons: ['mention'] }
    }).save()
    await activity.load(['reader', 'post', 'post.groups'])
    return activity
  }

  // Notifications created for a reader through activities matching `where`
  const notificationsFor = (reader, where) => Notification.query(q => {
    q.join('activities', 'activities.id', 'notifications.activity_id')
    q.where('activities.reader_id', reader.id)
    q.where(where)
  }).fetchAll().then(notifications => notifications.length)

  it('does not create notification media for a former group member', async () => {
    const reader = await factories.user().save()
    const actor = await factories.user().save()
    const group = await factories.group().save()
    await group.addMembers([reader, actor])
    await group.removeMembers([reader])
    const activity = await groupMentionActivity(reader, actor, group)

    expect(await Activity.generateNotificationMedia(activity)).to.deep.equal([])
  })

  it('still creates notification media for someone who was never a member, e.g. following a public post', async () => {
    const reader = await factories.user().save()
    const actor = await factories.user().save()
    const group = await factories.group().save()
    await group.addMembers([actor])
    const activity = await groupMentionActivity(reader, actor, group)

    expect(await Activity.generateNotificationMedia(activity)).to.include(Notification.MEDIUM.InApp)
  })

  it('does not notify a former member about a new comment on a post they follow, but does notify an active follower', async () => {
    const formerMember = await factories.user().save()
    const activeMember = await factories.user().save()
    const commenter = await factories.user().save()
    const group = await factories.group().save()
    await group.addMembers([formerMember, activeMember, commenter])
    const post = await factories.post({ user_id: commenter.id, type: Post.Type.DISCUSSION }).save()
    await group.posts().attach(post)
    await post.addFollowers([formerMember.id, activeMember.id, commenter.id])
    await group.removeMembers([formerMember])

    // Leaving a group doesn't unfollow its posts, so the former member still gets a comment activity
    const comment = await factories.comment({ post_id: post.id, user_id: commenter.id, text: 'A new comment' }).save()
    await comment.createActivities()

    expect(await notificationsFor(formerMember, { 'activities.comment_id': comment.id })).to.equal(0)
    expect(await notificationsFor(activeMember, { 'activities.comment_id': comment.id })).to.be.above(0)
  })

  it('does not notify a former member about a mention or an event invite in a new post, but does notify an active member', async () => {
    const formerMember = await factories.user().save()
    const activeMember = await factories.user().save()
    const author = await factories.user().save()
    const group = await factories.group().save()
    await group.addMembers([formerMember, activeMember, author])
    await group.removeMembers([formerMember])

    const mention = user => `<span class="mention" data-type="mention" data-id="${user.id}" data-label="person">person</span>`
    const post = await factories.post({
      user_id: author.id,
      type: Post.Type.EVENT,
      description: `${mention(formerMember)} ${mention(activeMember)}`
    }).save()
    await group.posts().attach(post)
    await EventInvitation.create({ userId: formerMember.id, inviterId: author.id, eventId: post.id })
    await EventInvitation.create({ userId: activeMember.id, inviterId: author.id, eventId: post.id })

    await post.createActivities()

    expect(await notificationsFor(formerMember, { 'activities.post_id': post.id })).to.equal(0)
    const activeMemberActivity = await Activity.where({ reader_id: activeMember.id, post_id: post.id }).fetch()
    expect(activeMemberActivity.get('meta').reasons).to.include.members(['mention', 'eventInvitation'])
    expect(await notificationsFor(activeMember, { 'activities.post_id': post.id })).to.be.above(0)
  })

  it('does not send a notification queued before the reader left the group', async () => {
    const reader = await factories.user().save()
    const actor = await factories.user().save()
    const group = await factories.group().save()
    await group.addMembers([reader, actor])
    const activity = await groupMentionActivity(reader, actor, group)
    const notification = await Notification.forge({
      user_id: reader.id,
      activity_id: activity.id,
      medium: Notification.MEDIUM.InApp
    }).save()
    await group.removeMembers([reader])
    await notification.load(['activity', 'activity.post', 'activity.post.groups'])

    expect(await notification.isForGroupsReaderLeft()).to.equal(true)
    // Leaving a group is not the same as blocking someone
    expect(await notification.shouldBeBlocked()).to.equal(false)
  })

  it('keeps active members eligible for group-post notifications', async () => {
    const reader = await factories.user().save()
    const actor = await factories.user().save()
    const group = await factories.group().save()
    await group.addMembers([reader, actor])
    const activity = await groupMentionActivity(reader, actor, group)
    const notification = await Notification.forge({
      user_id: reader.id,
      activity_id: activity.id,
      medium: Notification.MEDIUM.InApp
    }).save()
    await notification.load(['activity', 'activity.post', 'activity.post.groups'])

    expect(await notification.isForGroupsReaderLeft()).to.equal(false)
    expect(await notification.shouldBeBlocked()).to.equal(false)
  })
})
