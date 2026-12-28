/* eslint-disable camelcase */
import { URL } from 'url'
import { compact, some, sum, uniq } from 'lodash/fp'
import { DateTimeHelpers, TextHelpers } from '@hylo/shared'
import { normalizeLocaleToFull } from '../../../lib/localeHelpers'
import { senderNameForGroup } from '../../../lib/email/senderNameViaHylo'
import RedisClient from '../../services/RedisClient'
import sentry from '../../../lib/sentry'
import { getLocaleStrings } from '../../../lib/i18n/locales'
import { pushIdempotencyKey } from '../notification/pushGrouping'
import { findOutsideMembers } from '../group/outsideMentions'
const MAX_PUSH_NOTIFICATION_LENGTH = 140

export async function notifyAboutMessage ({ commentId }) {
  const comment = await Comment.find(commentId, { withRelated: ['media'] })
  const post = await Post.find(comment.get('post_id'))
  const followers = await post.followers().fetch()

  const { user_id, post_id } = comment.attributes
  const recipients = followers.filter(u => u.id !== user_id)
  const user = followers.find(u => u.id === user_id)
  const alert = comment.relations.media.length !== 0
    ? `${user.get('name')} sent an image`
    : `${user.get('name')}: ${TextHelpers.presentHTMLToText(comment.text(), { truncate: MAX_PUSH_NOTIFICATION_LENGTH })}`
  const path = new URL(Frontend.Route.thread({ id: post_id })).pathname

  return Promise.map(recipients, async user => {
    if (user.pivot.get('muted_at')) return

    // don't notify if the user has read the thread recently and respect the
    // dm_notifications setting.
    if (!(await user.enabledNotification(Notification.TYPE.Message, Notification.MEDIUM.Push))) return

    const lastReadAt = user.pivot.get('last_read_at')

    if (!lastReadAt || comment.get('created_at') > new Date(lastReadAt)) {
      // The job that runs this is retried as a whole, so a retry must not message anyone twice
      return user.sendPushNotification(alert, path, {
        idempotencyKey: pushIdempotencyKey('message', comment.id, user.id, comment.get('created_at').getTime())
      })
    }
  })
}

export const sendDigests = async () => {
  const redisClient = RedisClient.create()
  const now = new Date()
  const fallbackTime = () => new Date(now - 10 * 60000)

  let lastDigestAt = await redisClient.get(sendDigests.REDIS_TIMESTAMP_KEY)

  lastDigestAt = lastDigestAt ? new Date(Number(lastDigestAt)) : fallbackTime()

  try {
    const posts = await Post.query(q => {
      q.where('updated_at', '>', lastDigestAt)
      q.where('active', true)
    }).fetchAll({
      withRelated: [
        {
          comments: q => {
            q.where('created_at', '>', lastDigestAt)
            q.orderBy('created_at', 'asc')
          }
        },
        'user',
        'groups',
        'comments.user',
        'comments.media'
      ]
    })

    sails.log.info(`Comment.sendDigests: checking ${posts.length} posts updated since ${lastDigestAt.toISOString()}`)

    // One failing post or recipient must not stop the watermark from advancing,
    // or the next run would re-send every digest already delivered in this one.
    const numSends = await Promise.all(posts.map(async post => {
      const { comments } = post.relations
      if (comments.length === 0) return 0

      try {
        const followers = await post.followers().fetch()

        const recipients = followers.models.map(user => ({ user, comments }))
          .concat(await outsideMentionRecipients({ post, comments, followers }))

        const sends = await Promise.map(recipients, async ({ user, comments, outsideSpace }) => {
          try {
            return await sendDigestForUser({ post, comments, user, outsideSpace })
          } catch (err) {
            sails.log.error(`Comment.sendDigests: error sending digest for post ${post.id} to user ${user.id}: ${err.message}`, err.stack)
            sentry.error(err, null, { postId: post.id, userId: user.id })
            return null
          }
        })
        return compact(sends).length
      } catch (err) {
        sails.log.error(`Comment.sendDigests: error sending digests for post ${post.id}: ${err.message}`, err.stack)
        sentry.error(err, null, { postId: post.id })
        return 0
      }
    }))

    await redisClient.set(sendDigests.REDIS_TIMESTAMP_KEY, now.getTime().toString())
    sails.log.info(`Comment.sendDigests: sent ${sum(numSends)} digests, updated last sent timestamp to ${now.toISOString()}`)
    return sum(numSends)
  } catch (err) {
    sails.log.error(`Comment.sendDigests: run failed before updating last sent timestamp (lastDigestAt=${lastDigestAt.toISOString()}), digests will be re-sent next run: ${err.message}`, err.stack)
    throw err
  }
}

// Digests use the post's timezone because recipients have no timezone setting,
// and UTC when the post has none or one that Intl does not recognise.
function digestTimeZone (timeZone) {
  if (!timeZone) return 'UTC'
  try {
    Intl.DateTimeFormat('en-US', { timeZone })
    return timeZone
  } catch (err) {
    return 'UTC'
  }
}

/**
 * People mentioned in these comments from outside the post's space. They don't follow the post, so
 * they get only the comments that mention them, if their parent-group emails are on.
 * @returns {Promise<Array<{user: User, comments: Array<Comment>, outsideSpace: Group}>>}
 */
async function outsideMentionRecipients ({ post, comments, followers }) {
  if (post.get('type') === Post.Type.THREAD) return []
  const followerIds = followers.map(user => String(user.id))
  const recipients = new Map()
  for (const comment of comments.models) {
    const outsideMembers = await findOutsideMembers({
      actorId: comment.get('user_id'),
      groupIds: post.relations.groups.map(group => group.id),
      userIds: RichText.getUserMentions(comment.text()).filter(id => !followerIds.includes(id))
    })
    for (const [userId, { space, blocked }] of outsideMembers) {
      if (blocked) continue
      if (!recipients.has(userId)) recipients.set(userId, { comments: [], outsideSpace: space })
      recipients.get(userId).comments.push(comment)
    }
  }

  return compact(await Promise.all([...recipients].map(async ([userId, recipient]) => {
    const parentMembership = await GroupMembership.forPair(userId, recipient.outsideSpace.get('parent_id')).fetch()
    if (!parentMembership?.getSetting('sendEmail')) return null
    return { ...recipient, user: await User.find(userId) }
  })))
}

async function sendDigestForUser ({ post, comments, user, outsideSpace }) {
  if (user.pivot?.get('muted_at')) return

  // select comments not written by this user and newer than user's last
  // read time.
  let lastReadAt = user.pivot?.get('last_read_at')
  if (lastReadAt) lastReadAt = new Date(lastReadAt)
  const locale = normalizeLocaleToFull(user.get('settings')?.locale || 'en-US')
  const timeZone = digestTimeZone(post.get('timezone'))

  const filtered = comments.filter(c =>
    c.get('created_at') > (lastReadAt || 0) &&
    c.get('user_id') !== user.id)

  if (filtered.length === 0) return

  const presentComment = comment => {
    const presented = {
      id: comment.id,
      text: comment.text(),
      image: comment.relations?.media?.first?.()?.pick('url', 'thumbnail_url'),
      name: comment.relations.user.get('name'),
      avatar_url: comment.relations.user.get('avatar_url'),
      timestamp: comment.get('created_at').toLocaleString(locale, { hour: 'numeric', minute: 'numeric', timeZone })
    }
    return presented
  }

  if (post.get('type') === Post.Type.THREAD) {
    if (!(await user.enabledNotification(Notification.TYPE.Message, Notification.MEDIUM.Email))) return

    const others = filtered.map(comment => comment.relations.user)

    const otherNames = uniq(others.map(other => other.get('name')))

    const otherAvatarUrls = others.map(other => other.get('avatar_url'))

    const participantNames = otherNames.length === 1
      ? otherNames[0]
      : otherNames.slice(0, otherNames.length - 1).join(', ') + ' & ' + otherNames[otherNames.length - 1]

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'message_digest_email',
      cti: user.id
    }).toString()

    return Email.sendMessageDigest({
      email: user.get('email'),
      locale,
      data: {
        count: filtered.length,
        date: DateTimeHelpers.formatDatePair({ start: filtered[0].get('created_at'), locale }),
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, user),
        participant_avatars: otherAvatarUrls[0],
        participant_names: participantNames,
        other_names: otherNames,
        thread_url: Frontend.appendQueryString(Frontend.Route.thread(post), clickthroughParams),
        messages: filtered.map(presentComment)
      },
      sender: {
        reply_to: Email.postReplyAddress(post.id, user.id)
      }
    })
  } else {
    if (!(await user.enabledNotification(Notification.TYPE.Comment, Notification.MEDIUM.Email))) return

    const routeGroup = outsideSpace || await post.groupForFrontendRouteForUser(user.id)

    const commentData = filtered.map(presentComment)
    const hasMention = ({ text }) =>
      RichText.getUserMentions(text).includes(user.id)

    const clickthroughParams = '?' + new URLSearchParams({
      ctt: 'comment_digest_email',
      cti: user.id,
      ctcn: routeGroup?.get('name')
    }).toString()

    return Email.sendCommentDigest({
      email: user.get('email'),
      locale,
      data: {
        count: commentData.length,
        date: DateTimeHelpers.formatDatePair({ start: filtered[0].get('created_at'), timezone: timeZone, locale }),
        email_settings_url: Frontend.Route.notificationsSettings(clickthroughParams, user),
        post_title: post.summary(),
        post_creator_avatar_url: Frontend.appendQueryString(post.relations.user.get('avatar_url'), clickthroughParams),
        thread_url: Frontend.appendQueryString(Frontend.Route.comment({ comment: filtered[0], group: routeGroup, post }), clickthroughParams),
        comments: commentData,
        subject_prefix: some(hasMention, commentData)
          ? getLocaleStrings(locale).commentDigestMentionedIn()
          : getLocaleStrings(locale).commentDigestNewCommentsOn()
      },
      sender: {
        // Replying by email adds a comment, so someone who isn't in the space gets no reply address
        ...(!outsideSpace && { reply_to: Email.postReplyAddress(post.id, user.id) }),
        name: routeGroup ? await senderNameForGroup(routeGroup, locale) : getLocaleStrings(locale).theTeamAtHylo
      }
    })
  }
}

// we keep track of the last time we sent comment digests in Redis, so that the
// next time we send them, we can exclude any comments that were created before
// the last send.
sendDigests.REDIS_TIMESTAMP_KEY = 'Comment.sendDigests.lastSentAt'
