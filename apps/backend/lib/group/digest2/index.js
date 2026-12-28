import { compact, groupBy, merge, startCase } from 'lodash'
import sampleData from './sampleData.json'
import formatData from './formatData'
import personalizeData from './personalizeData'
import { mergeDigestData } from './mergeData'
import {
  defaultTimeRange,
  getPostsAndComments,
  getRecipients,
  onlyTestersUnlessEnabled,
  shouldSendData
} from './util'
import { claimCombinedSlot, claimSlot, dueMemberships, releaseSlot, startMarkers, windowFor } from './localMorning'
import { isDemoAddress } from '../../demo/addresses'
import { senderNameViaHylo } from '../../email/senderNameViaHylo'
import { UNSUBSCRIBE_KIND } from '../../email/unsubscribeKinds'
import sentry from '../../sentry'

const DIGEST_TEMPLATE_ID = 'tem_t7rmGfJKvqXrvmrVWJjjWkg4'
const SAVED_SEARCH_TEMPLATE_ID = 'tem_yfgPbhVHbRHYpy6Dc3hgKjcX'

// Each group load fans out into several relation queries, and the noon cron can
// run the daily and weekly digests at the same time. Stay under the knex pool
// (max 30) so those jobs do not time out waiting for a connection.
const DIGEST_GROUP_CONCURRENCY = 2
const DIGEST_USER_CONCURRENCY = 5

const timePeriod = type => {
  switch (type) {
    case 'daily': return 'day'
    case 'weekly': return 'week'
  }
}

export const prepareDigestData = async (id, type, opts = {}) => {
  let startTime = opts.startTime
  let endTime = opts.endTime
  if (!opts.startTime) {
    const range = defaultTimeRange(type)
    startTime = range[0]
    endTime = range[1]
  }
  const group = await Group.find(id)
  const spacesCollection = await group.spaces().query(q => q.where('active', true)).fetch()
  const spaces = spacesCollection.models
  spaces.forEach(space => {
    space.relations.parentGroup = group
  })
  const data = await getPostsAndComments(group, startTime, endTime, type, spaces)
  if (!data) return false
  const formattedData = await formatData(group, data)
  return merge({
    group_id: group.id,
    group_name: group.get('name'),
    group_avatar_url: group.get('avatar_url'),
    group_slug: group.get('slug'),
    group_url: Frontend.Route.group(group),
    time_period: timePeriod(type)
  }, formattedData)
}

export const sendToUser = (user, type, data, opts = {}) =>
  deliverToUser(user, type, data, opts).then(({ result }) => result)

/** sendToUser, also saying whether there was anything to send: { hasContent, result } */
const deliverToUser = (user, type, data, opts = {}) => {
  const templateId = data.search ? SAVED_SEARCH_TEMPLATE_ID : DIGEST_TEMPLATE_ID
  let senderName
  if (data.search) {
    senderName = data.context === 'all' ? 'All My Groups' : data.context === 'public' ? 'Public' : data.group_name
    senderName += ' Saved Search'
  } else if (data.unified) {
    senderName = type === 'weekly' ? 'Hylo Weekly Digest' : 'Hylo Daily Digest'
  } else {
    senderName = `${data.group_name} ${startCase(type)} Digest`
  }

  let unsubscribe // saved search emails have no switch of their own
  if (data.unified) {
    unsubscribe = { kind: UNSUBSCRIBE_KIND.COMBINED_DIGEST, frequency: type }
  } else if (!data.search) {
    unsubscribe = { kind: UNSUBSCRIBE_KIND.GROUP_DIGEST, groupId: data.group_id }
  }

  return personalizeData(user, type, data, opts)
    .then(async data => {
      if (!data) return { hasContent: false, result: false }
      if (opts.dryRun) return { hasContent: true, result: true }
      const locale = user.getLocale()
      const result = await Email.sendSimpleEmail(user.get('email'), templateId, data, {
        sender: {
          name: senderNameViaHylo(senderName, locale),
          reply_to: 'DoNotReply@hylo.com'
        },
        unsubscribe,
        version: 'Spaces'
      }, locale)
      return { hasContent: true, result }
    })
}

// One failing recipient must not stop the rest of the group's digest
const sendToEach = async (users, type, data, opts, groupId) => {
  let sent = 0
  for (const user of users) {
    try {
      if (await sendToUser(user, type, data, opts) !== false) sent += 1
    } catch (err) {
      sails.log.error(`digest2: error sending ${type} digest for group ${groupId} to user ${user.id}: ${err.message}`, err.stack)
      sentry.error(err, null, { groupId, userId: user.id, type })
    }
  }
  return sent
}

export const sendDigest = (id, type, opts = {}) => {
  return prepareDigestData(id, type, opts).then(data =>
    shouldSendData(data, id)
      .then(ok => ok && getRecipients(id, type)
        .then(users => sendToEach(users, type, data, opts, id))))
}

/** True when this person asked for one digest per frequency instead of one per group. */
const wantsUnifiedDigest = user => user.get('settings')?.unified_email_digest === true

/**
 * Send one digest covering every group in `datasets` for this frequency.
 */
export const sendUnifiedToUser = (user, type, datasets, opts = {}) =>
  deliverUnifiedToUser(user, type, datasets, opts).then(({ result }) => result)

const deliverUnifiedToUser = async (user, type, datasets, opts = {}) => {
  const merged = mergeDigestData(datasets)
  if (!merged) return { hasContent: false, result: false }
  const data = merge(merged, {
    unified: true,
    group_id: null,
    group_name: 'Hylo',
    group_avatar_url: null,
    group_slug: null,
    group_url: Frontend.Route.root(),
    time_period: timePeriod(type)
  })
  return deliverToUser(user, type, data, opts)
}

/**
 * Send this type of digest for every group. With opts.at (the hourly cron job's run time) only
 * members whose send time has come get one, once each (see localMorning.js). Without it everyone
 * does, for opts.startTime to opts.endTime or the last day or week.
 */
export const sendAllDigests = async (type, opts = {}) => {
  if (opts.groupIds && opts.groupIds.length === 0) return []
  if (opts.at) return sendDueDigests(type, opts)

  let query = bookshelf.knex('groups')
    .where({ active: true })
    .where(function () {
      this.whereNull('type').orWhere('type', '<>', 'space')
    })
  if (opts.groupIds) {
    query = query.whereIn('id', opts.groupIds)
  }

  const ids = await query.pluck('id')
  const unifiedByUserId = new Map()

  // A failure in one group (or for one person) is logged and skipped so the rest still go out
  const results = await Promise.map(ids, async id => {
    try {
      const data = await prepareDigestData(id, type, opts)
      if (!data || !(await shouldSendData(data, id))) return null

      const users = await getRecipients(id, type)
      const regular = []
      users.forEach(user => {
        if (wantsUnifiedDigest(user)) {
          const bucket = unifiedByUserId.get(user.id) || { user, datasets: [] }
          bucket.datasets.push(data)
          unifiedByUserId.set(user.id, bucket)
        } else {
          regular.push(user)
        }
      })

      const sent = await sendToEach(regular, type, data, opts, id)
      return sent ? [id, sent] : null
    } catch (err) {
      sails.log.error(`digest2: error sending ${type} digests for group ${id}: ${err.message}`, err.stack)
      sentry.error(err, null, { groupId: id, type })
      return null
    }
  }, { concurrency: DIGEST_GROUP_CONCURRENCY })

  await Promise.map([...unifiedByUserId.values()], async ({ user, datasets }) => {
    try {
      await sendUnifiedToUser(user, type, datasets, opts)
    } catch (err) {
      sails.log.error(`digest2: error sending unified ${type} digest to user ${user.id}: ${err.message}`, err.stack)
      sentry.error(err, null, { userId: user.id, type })
    }
  }, { concurrency: DIGEST_USER_CONCURRENCY })

  return compact(results)
}

// Claims the members' slots, then delivers. Gives the claim back when the send fails. Resolves true if an email went out.
const claimAndDeliver = async (type, members, opts, claim, deliver) => {
  if (opts.dryRun) return (await deliver(members)).hasContent
  const claimed = await claim()
  if (claimed.length === 0) return false
  let delivered
  try {
    delivered = await deliver(claimed)
  } catch (err) {
    await releaseSlot(type, claimed)
    throw err
  }
  const { hasContent, result } = delivered
  if (hasContent && result === false) await releaseSlot(type, claimed)
  return hasContent && result !== false
}

const logSendError = (err, type, groupId, userId) => {
  sails.log.error(`digest2: error sending ${type} digest${groupId ? ` for group ${groupId}` : ''}${userId ? ` to user ${userId}` : ''}: ${err.message}`, err.stack)
  sentry.error(err, null, { groupId, userId, type })
}

const sendDueDigests = async (type, opts) => {
  const members = await dueMemberships(type, opts.at, opts.groupIds)
  if (!opts.dryRun) await startMarkers(type, members)
  const combinedByUserId = new Map()

  const sendGroup = async (id, groupMembers) => {
    const users = await User.query(q => q.whereIn('id', groupMembers.map(m => m.userId)).where('active', true)).fetchAll()
    // Demo members never get email, which would look like a failed send every hour
    const recipients = await onlyTestersUnlessEnabled(users.models.filter(user => !isDemoAddress(user.get('email'))))
    const usersById = new Map(recipients.map(user => [String(user.id), user]))
    const byWindow = groupBy(
      groupMembers.filter(member => usersById.has(String(member.userId))),
      ({ slot, sentFor }) => windowFor(type, slot, sentFor).map(time => time.toMillis()).join('-')
    )

    let sent = 0
    for (const windowMembers of Object.values(byWindow)) {
      const [startTime, endTime] = windowFor(type, windowMembers[0].slot, windowMembers[0].sentFor)
      // The range includes both ends, and the last digest already had anything posted at startTime
      const prepared = await prepareDigestData(id, type, { ...opts, startTime: startTime.plus({ milliseconds: 1 }), endTime })
      const data = prepared && await shouldSendData(prepared, id) ? prepared : null

      const separate = []
      windowMembers.forEach(member => {
        const user = usersById.get(String(member.userId))
        if (!wantsUnifiedDigest(user)) return separate.push(member)
        const combined = combinedByUserId.get(user.id) || { user, members: [], datasets: new Map() }
        combined.members.push(member)
        if (data) combined.datasets.set(member.id, data)
        combinedByUserId.set(user.id, combined)
      })

      if (!data) {
        if (!opts.dryRun) await claimSlot(type, separate)
        continue
      }
      for (const member of separate) {
        try {
          const user = usersById.get(String(member.userId))
          if (await claimAndDeliver(type, [member], opts,
            () => claimSlot(type, [member]),
            () => deliverToUser(user, type, data, opts)
          )) sent += 1
        } catch (err) {
          logSendError(err, type, id, member.userId)
        }
      }
    }
    return sent
  }

  // A failure in one group (or for one person) is logged and skipped so the rest still go out
  const results = await Promise.map(Object.entries(groupBy(members, 'groupId')), async ([id, groupMembers]) => {
    try {
      const sent = await sendGroup(id, groupMembers)
      return sent ? [id, sent] : null
    } catch (err) {
      logSendError(err, type, id)
      return null
    }
  }, { concurrency: DIGEST_GROUP_CONCURRENCY })

  await Promise.map([...combinedByUserId.values()], async ({ user, members, datasets }) => {
    try {
      await claimAndDeliver(type, members, opts,
        () => claimCombinedSlot(type, user.id, members),
        claimed => deliverUnifiedToUser(user, type, compact(claimed.map(({ id }) => datasets.get(id))), opts)
      )
    } catch (err) {
      logSendError(err, type, null, user.id)
    }
  }, { concurrency: DIGEST_USER_CONCURRENCY })

  return compact(results)
}

export const sendSampleData = address =>
  Email.sendSimpleEmail(address, DIGEST_TEMPLATE_ID, sampleData, { version: 'Spaces' })
