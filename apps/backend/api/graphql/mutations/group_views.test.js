/* eslint-disable no-unused-expressions */
import setup from '../../../test/setup'
import factories from '../../../test/setup/factories'
import { assignAdministrator } from '../../../test/setup/roleHelpers'
import { createGroupView } from './group_views'

describe('createGroupView', () => {
  let admin

  before(async () => {
    admin = await factories.user().save()
  })

  after(() => setup.clearDb())

  const acceptedPostTypes = async groupId => (await Group.find(groupId)).get('accepted_post_types')

  describe('a Tasks view', () => {
    it('makes a group with limited post types accept tasks', async () => {
      const group = await factories.group({ accepted_post_types: JSON.stringify(['discussion', 'event']) }).save()
      await assignAdministrator(admin, group)

      const view = await createGroupView({ userId: admin.id, groupId: group.id, type: 'tasks' })
      expect(view.get('type')).to.equal('tasks')
      expect(await acceptedPostTypes(group.id)).to.deep.equal(['discussion', 'event', 'task'])

      // Already accepted: left as it is
      await createGroupView({ userId: admin.id, groupId: group.id, type: 'tasks' })
      expect(await acceptedPostTypes(group.id)).to.deep.equal(['discussion', 'event', 'task'])
    })

    it('leaves a group that accepts every post type as it is', async () => {
      const group = await factories.group().save()
      await assignAdministrator(admin, group)
      await createGroupView({ userId: admin.id, groupId: group.id, type: 'tasks' })
      expect(await acceptedPostTypes(group.id)).to.equal(null)
    })
  })

  it('leaves post types alone for other views', async () => {
    const group = await factories.group({ accepted_post_types: JSON.stringify(['discussion']) }).save()
    await assignAdministrator(admin, group)
    await createGroupView({ userId: admin.id, groupId: group.id, type: 'members' })
    expect(await acceptedPostTypes(group.id)).to.deep.equal(['discussion'])
  })
})
