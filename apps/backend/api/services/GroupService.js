import { GraphQLError } from 'graphql'
import { newBlock } from '../../lib/groupBlocks'

module.exports = {
  /**
   * Removes a person from a group. With blockedById (the steward) they also can't join again,
   * and their paid subscriptions to the group's offerings are cancelled.
   */
  async removeMember (userToRemoveId, groupId, { blockedById } = {}) {
    const group = await Group.find(groupId)
    const user = await User.find(userToRemoveId)
    if (!blockedById) return user.leaveGroup(group, true)

    if (group.get('type') === 'space') {
      throw new GraphQLError('People can be blocked from a group, not from a space')
    }

    await bookshelf.transaction(async transacting => {
      const membership = await GroupMembership.forPair(user, group, { includeInactive: true }).fetch({ transacting })
      if (!membership) throw new GraphQLError('This person is not a member of the group')
      if (membership.get('active')) {
        await user.leaveGroup(group, true, { blockedById, transacting })
      } else {
        // They left before the steward confirmed, so there is only the block to record
        await GroupMembership.mergeSettings(membership.id, { blocked: newBlock(blockedById) }, { transacting })
      }
    })

    // Not awaited: the block is saved, and must not wait for the queue or Stripe
    ContentAccess.queueCancellationAfterBlock({ userId: user.id, groupId: group.id, blockedById, blockedAt: new Date() })
  }
}
