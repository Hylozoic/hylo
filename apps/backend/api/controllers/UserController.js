import { filter, includes, isEmpty, mapKeys, merge, omitBy, pick, snakeCase, uniq } from 'lodash'
import { decodeHyloJWT } from '../../lib/HyloJWT'
import { joinRoom, leaveRoom } from '../services/Websockets'

// Values each membership-level setting accepts, with what a missing key behaves as
// (no digest is sent and new posts are not notified).
const MEMBERSHIP_SETTING_VALUES = {
  digestFrequency: { values: ['daily', 'weekly', 'never'], missing: 'never' },
  postNotifications: { values: ['none', 'important', 'all'], missing: 'none' }
}

const MIXED = 'mixed'

function sharedMembershipSetting (memberships, key, fallback) {
  if (memberships.length === 0) return fallback
  const values = uniq(memberships.map(m => m.getSetting(key) || MEMBERSHIP_SETTING_VALUES[key].missing))
  return values.length === 1 ? values[0] : MIXED
}

module.exports = {

  getNotificationSettings: async function (req, res) {
    const { token } = req.allParams()

    let decodedToken
    try {
      decodedToken = decodeHyloJWT(token)
    } catch {
      return res.status(403).json({ error: 'Unauthorized' })
    }

    const user = await User.find(decodedToken.sub)
    if (!user || decodedToken.action !== 'notification_settings') {
      return res.status(403).json({ error: 'Unauthorized' })
    }

    const memberships = await user.memberships().fetch({ withRelated: 'group' })
    const emailable = filter(memberships.models, mem => mem.getSetting('sendEmail'))
    const pushable = filter(memberships.models, mem => mem.getSetting('sendPushNotifications'))
    // Spaces are included in their parent group's digest and have none of their own
    const digestMemberships = filter(memberships.models, mem => mem.related('group').get('type') !== 'space')
    const userSettings = user.get('settings') || {}

    return res.ok({
      digestFrequency: sharedMembershipSetting(digestMemberships, 'digestFrequency', userSettings.digest_frequency || null),
      dmNotifications: userSettings.dm_notifications || 'both',
      commentNotifications: userSettings.comment_notifications || 'both',
      postNotifications: sharedMembershipSetting(memberships.models, 'postNotifications', userSettings.post_notifications || null),
      sendEmail: !isEmpty(emailable),
      sendPushNotifications: !isEmpty(pushable),
      hasDevice: false // DEPRECATED, remove after 2025-08-15
    })
  },

  // Update a user's notification settings
  // Autheticate them with a JWT token, and then allow them to update their notification settings
  updateNotificationSettings: async function (req, res) {
    const { token } = req.allParams()
    const { unsubscribeAll, allGroupNotifications } = req.body

    let decodedToken
    try {
      decodedToken = decodeHyloJWT(token)
    } catch {
      return res.status(403).json({ error: 'Unauthorized' })
    }

    const user = await User.find(decodedToken.sub)

    if (!user || decodedToken.action !== 'notification_settings') {
      return res.status(403).json({ error: 'Unauthorized' })
    }

    // 'mixed' is what getNotificationSettings reports when memberships differ; sending it back means unchanged
    const requested = omitBy(
      pick(req.body, ['digestFrequency', 'dmNotifications', 'commentNotifications', 'postNotifications']),
      value => value === undefined || value === null || value === MIXED
    )
    const membershipSettings = pick(requested, Object.keys(MEMBERSHIP_SETTING_VALUES))
    for (const [key, value] of Object.entries(membershipSettings)) {
      if (!includes(MEMBERSHIP_SETTING_VALUES[key].values, value)) {
        return res.status(400).json({ error: `Invalid value for ${key}` })
      }
    }

    // Update the user's notification settings
    const userSettings = unsubscribeAll
      ? {
          digest_frequency: 'never',
          dm_notifications: 'none',
          comment_notifications: 'none',
          post_notifications: 'none'
        }
      : mapKeys(requested, (v, k) => snakeCase(k))

    await user.save({ settings: merge({}, user.get('settings'), userSettings) }, { patch: true })

    // Digests and new-post notifications read these from each membership, not from the user
    if (!unsubscribeAll && !isEmpty(membershipSettings)) {
      await bookshelf.knex('group_memberships')
        .where({ user_id: user.id, active: true })
        .update({ settings: bookshelf.knex.raw('settings || ?::jsonb', [JSON.stringify(membershipSettings)]) })
    }

    let newMembershipSettings = false

    // Update the settings for their group memberships
    if (unsubscribeAll || allGroupNotifications === 'none' || allGroupNotifications === 'push') {
      newMembershipSettings = '\'sendEmail\', false'
    } else if (allGroupNotifications === 'email' || allGroupNotifications === 'both') {
      newMembershipSettings = '\'sendEmail\', true'
    }

    if (unsubscribeAll || allGroupNotifications === 'none' || allGroupNotifications === 'email') {
      newMembershipSettings = (newMembershipSettings ? newMembershipSettings + ',' : '') + '\'sendPushNotifications\', false'
    } else if (allGroupNotifications === 'push' || allGroupNotifications === 'both') {
      newMembershipSettings = (newMembershipSettings ? newMembershipSettings + ',' : '') + '\'sendPushNotifications\', true'
    }

    if (newMembershipSettings) {
      await bookshelf.knex.raw('update group_memberships set settings = settings || jsonb_build_object(' + newMembershipSettings + ') where user_id = ' + user.id)
    }

    return res.ok({ message: 'Notification settings updated' })
  },

  subscribeToUpdates: function (req, res) {
    joinRoom(req, res, 'user', req.session.userId)
  },

  unsubscribeFromUpdates: function (req, res) {
    leaveRoom(req, res, 'group', req.session.userId)
  }

}
