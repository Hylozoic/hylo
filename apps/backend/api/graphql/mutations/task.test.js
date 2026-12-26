/* eslint-disable no-unused-expressions */
import setup from '../../../test/setup'
import factories from '../../../test/setup/factories'
import { assignAdministrator } from '../../../test/setup/roleHelpers'
import { spyify, unspyify } from '../../../test/setup/helpers'
import { createPost, deletePost, fulfillPost, unfulfillPost, updatePost } from './post'
import { createSpace } from './spaces'
import {
  assignTask,
  createTaskStatus,
  deleteTaskStatus,
  moveTask,
  unassignTask,
  undoTaskDone,
  updateTaskStatus
} from './task'
import { pushTaskBoardUpdated } from '../../models/task/liveUpdates'
import { placementsForPost } from '../../models/task/placement'
import { sendTaskDueReminders } from '../../models/task/notifications'
import { createRequestHandler } from '../index'

describe('tasks', () => {
  let steward, member, outsider, group, otherGroup

  const newTask = (userId, attrs = {}) =>
    createPost(userId, { type: 'task', title: `Task ${Math.random()}`, groupIds: [group.id], ...attrs })

  const columns = async groupId => (await TaskStatus.forGroup(groupId))
  const columnNamed = async (groupId, name) => (await columns(groupId)).find(s => s.get('name') === name)
  const placementIn = async (postId, groupId) =>
    (await placementsForPost(postId)).find(p => p.groupId === String(groupId))
  const eventTypes = async (postId, groupId) =>
    (await bookshelf.knex('task_events').where({ post_id: postId, group_id: groupId }).orderBy('id')).map(e => e.type)

  /** The titles of a column's tasks, top to bottom. */
  const columnOrder = async statusId => {
    const rows = await bookshelf.knex('groups_posts')
      .join('posts', 'posts.id', 'groups_posts.post_id')
      .where('task_status_id', statusId)
      .orderBy('task_position')
      .select('posts.name')
    return rows.map(r => r.name)
  }

  before(async () => {
    steward = await factories.user().save()
    member = await factories.user().save()
    outsider = await factories.user().save()
    group = await factories.group().save()
    otherGroup = await factories.group().save()
    await assignAdministrator(steward, group)
    await assignAdministrator(steward, otherGroup)
    await member.joinGroup(group)
  })

  after(() => setup.clearDb())

  describe('creating a task', () => {
    it('seeds the default columns and puts the task at the bottom of the first one', async () => {
      const first = await newTask(steward.id, { title: 'first' })
      const second = await newTask(steward.id, { title: 'second' })

      const statuses = await columns(group.id)
      expect(statuses.map(s => s.get('name'))).to.deep.equal(['To do', 'In progress', 'Complete'])
      expect(statuses.map(s => s.get('category'))).to.deep.equal(['todo', 'active', 'done'])

      const task = await Post.find(first.id)
      expect(task.get('type')).to.equal('task')
      expect(task.get('fulfilled_at')).to.not.exist
      expect((await placementIn(first.id, group.id)).taskStatusId).to.equal(String(statuses[0].id))
      expect((await columnOrder(statuses[0].id)).slice(-2)).to.deep.equal(['first', 'second'])
      expect(await eventTypes(second.id, group.id)).to.deep.equal(['created'])
    })

    it('starts in the requested column', async () => {
      const doing = await columnNamed(group.id, 'In progress')
      const post = await newTask(member.id, { taskStatusId: doing.id })
      const task = await Post.find(post.id)
      expect(task.get('fulfilled_at')).to.not.exist
      expect((await placementIn(post.id, group.id)).taskStatusId).to.equal(String(doing.id))
    })

    it('is completed when it starts in a done column', async () => {
      const done = await columnNamed(group.id, 'Complete')
      const post = await newTask(member.id, { taskStatusId: done.id })
      const task = await Post.find(post.id)
      expect(task.get('fulfilled_at')).to.exist
      expect((await placementIn(post.id, group.id)).taskStatusId).to.equal(String(done.id))
    })

    it('creates a project post when the group still accepts that type', async () => {
      const title = `Kept project ${Math.random()}`
      const post = await newTask(steward.id, { type: 'project', title, memberIds: [member.id] })
      const saved = await Post.find(post.id)
      expect(saved.get('type')).to.equal('project')
      expect(saved.get('name')).to.equal(title)
    })

    it('refuses a project post when the group does not accept that type, and saves nothing', async () => {
      const title = `Blocked project ${Math.random()}`
      const closed = await factories.group({
        name: 'No Projects',
        accepted_post_types: JSON.stringify(['discussion', 'task'])
      }).save()
      await assignAdministrator(steward, closed)
      await expect(createPost(steward.id, { type: 'project', title, groupIds: [closed.id] }))
        .to.be.rejectedWith('No Projects does not accept project posts')
      expect(await Post.where({ name: title }).fetch()).to.not.exist
    })

    it('gives an older client calling createProject a clear error', async () => {
      const title = `Old client project ${Math.random()}`
      const req = factories.mock.request()
      req.url = '/noo/graphql'
      req.method = 'POST'
      req.headers = { 'Content-Type': 'application/json' }
      req.session = { userId: steward.id, destroy: () => {} }
      req.user = steward
      const send = async document => (await createRequestHandler().inject({
        document,
        serverContext: { req, res: factories.mock.response() }
      })).executionResult

      const result = await send(`mutation {
        createProject(data: { type: "project", title: "${title}", groupIds: ["${group.id}"], memberIds: ["${member.id}"] }) { id }
      }`)
      expect(result.errors.map(e => e.message)).to.deep.equal(['Projects can no longer be created. Create a task, or a space for a larger project.'])
      expect(result.data.createProject).to.equal(null)
      expect(await Post.where({ name: title }).fetch()).to.not.exist
    })

    it('leaves an existing project post a project when it is edited', async () => {
      const project = await factories.post({ type: 'project', user_id: steward.id, name: 'Old project' }).save()
      await project.groups().attach(group)
      await updatePost(steward.id, { id: project.id, data: { type: 'project', title: 'Old project, renamed', groupIds: [group.id] } })
      const saved = await Post.find(project.id)
      expect(saved.get('type')).to.equal('project')
      expect(saved.get('name')).to.equal('Old project, renamed')
    })

    it('assigns the people passed as members', async () => {
      const post = await newTask(steward.id, { memberIds: [member.id] })
      const members = await (await Post.find(post.id)).members().fetch()
      expect(members.map(m => m.id)).to.deep.equal([member.id])
      expect(await eventTypes(post.id, group.id)).to.deep.equal(['created', 'assigned'])
    })
  })

  describe('choosing the starting column on each board (taskPlacements)', () => {
    let boardA, boardB, boardC, aDoing, aReview, aDone, bLater, bDone, onlyA

    const asUser = async (user, document) => {
      const req = factories.mock.request()
      req.url = '/noo/graphql'
      req.method = 'POST'
      req.headers = { 'Content-Type': 'application/json' }
      req.session = { userId: user.id, destroy: () => {} }
      req.user = user
      const { executionResult } = await createRequestHandler().inject({ document, serverContext: { req, res: factories.mock.response() } })
      return executionResult
    }

    before(async () => {
      boardA = await factories.group().save()
      boardB = await factories.group().save()
      boardC = await factories.group().save()
      for (const board of [boardA, boardB, boardC]) await assignAdministrator(steward, board)
      await TaskStatus.ensureForGroup(boardA.id)
      await TaskStatus.ensureForGroup(boardB.id)
      aDoing = await columnNamed(boardA.id, 'In progress')
      aReview = await createTaskStatus(steward.id, { groupId: boardA.id, name: 'Review' })
      aDone = await columnNamed(boardA.id, 'Complete')
      bLater = await createTaskStatus(steward.id, { groupId: boardB.id, name: 'Later' })
      bDone = await columnNamed(boardB.id, 'Complete')
      onlyA = await factories.user().save()
      await onlyA.joinGroup(boardA)
    })

    it('creates the task in the column chosen on each of two boards, at the bottom', async () => {
      const earlier = await newTask(steward.id, { title: 'already in review', groupIds: [boardA.id], taskStatusId: aReview.id })
      const post = await newTask(steward.id, {
        title: 'placed',
        groupIds: [boardA.id, boardB.id],
        taskPlacements: [{ groupId: boardA.id, taskStatusId: aReview.id }, { groupId: boardB.id, taskStatusId: bLater.id }]
      })
      expect((await placementIn(post.id, boardA.id)).taskStatusId).to.equal(String(aReview.id))
      expect((await placementIn(post.id, boardB.id)).taskStatusId).to.equal(String(bLater.id))
      expect(await columnOrder(aReview.id)).to.deep.equal(['already in review', 'placed'])
      expect((await Post.find(post.id)).get('fulfilled_at')).to.not.exist
      expect(earlier.id).to.exist
    })

    it('puts the task in the first column on a board without a choice', async () => {
      const post = await newTask(steward.id, {
        groupIds: [boardA.id, boardB.id],
        taskPlacements: [{ groupId: boardB.id, taskStatusId: bLater.id }]
      })
      expect((await placementIn(post.id, boardA.id)).taskStatusId).to.equal(String((await columns(boardA.id))[0].id))
      expect((await placementIn(post.id, boardB.id)).taskStatusId).to.equal(String(bLater.id))
    })

    it('completes the task when a done column is chosen, and uses a done column on its other boards', async () => {
      const post = await newTask(steward.id, {
        groupIds: [boardA.id, boardB.id],
        taskPlacements: [{ groupId: boardA.id, taskStatusId: aDone.id }, { groupId: boardB.id, taskStatusId: bLater.id }]
      })
      expect((await Post.find(post.id)).get('fulfilled_at')).to.exist
      expect((await placementIn(post.id, boardA.id)).taskStatusId).to.equal(String(aDone.id))
      // Done is shared by every board, so a column that isn't done can't hold it on the other board
      expect((await placementIn(post.id, boardB.id)).taskStatusId).to.equal(String(bDone.id))
    })

    it('starts a task in the chosen columns through GraphQL', async () => {
      const title = `graphql placed ${Math.random()}`
      const result = await asUser(steward, `mutation {
        createPost(data: {
          type: "task", title: "${title}", groupIds: ["${boardA.id}", "${boardB.id}"],
          taskPlacements: [{ groupId: "${boardA.id}", taskStatusId: "${aDoing.id}" }, { groupId: "${boardB.id}", taskStatusId: "${bLater.id}" }]
        }) { id taskPlacements { groupId taskStatusId } }
      }`)
      expect(result.errors).to.not.exist
      const placements = result.data.createPost.taskPlacements
      expect(placements).to.deep.include({ groupId: String(boardA.id), taskStatusId: String(aDoing.id) })
      expect(placements).to.deep.include({ groupId: String(boardB.id), taskStatusId: String(bLater.id) })
    })

    it('refuses a column from another board, a board the task is not on, a missing column or two choices for a board, and saves nothing', async () => {
      const refused = [
        // a column of board B given for board A
        [[{ groupId: boardA.id, taskStatusId: bLater.id }], [boardA.id, boardB.id], 'That column is not on this board'],
        // board B's own column, but the task isn't posted to board B
        [[{ groupId: boardB.id, taskStatusId: bLater.id }], [boardA.id], 'A task can only start in one column on each of its own boards'],
        [[{ groupId: boardA.id, taskStatusId: '999999999' }], [boardA.id], 'That column is not on this board'],
        [[{ groupId: boardA.id, taskStatusId: aDoing.id }, { groupId: boardA.id, taskStatusId: aReview.id }], [boardA.id], 'A task can only start in one column on each of its own boards']
      ]
      for (const [taskPlacements, groupIds, message] of refused) {
        const title = `refused ${Math.random()}`
        await expect(newTask(steward.id, { title, groupIds, taskPlacements })).to.be.rejectedWith(message)
        expect(await Post.where({ name: title }).fetch()).to.not.exist
      }
    })

    it('refuses columns for a post that is not a task', async () => {
      const title = `discussion ${Math.random()}`
      await expect(newTask(steward.id, { type: 'discussion', title, groupIds: [boardA.id], taskPlacements: [{ groupId: boardA.id, taskStatusId: aDoing.id }] }))
        .to.be.rejectedWith('Only tasks can be placed on a board')
      expect(await Post.where({ name: title }).fetch()).to.not.exist
    })

    it('only lets someone choose columns on boards of groups they are a member of', async () => {
      const title = `not a member ${Math.random()}`
      // onlyA can't post to board B at all, so they can't choose its column either
      await expect(newTask(onlyA.id, { title, groupIds: [boardA.id, boardB.id], taskPlacements: [{ groupId: boardB.id, taskStatusId: bLater.id }] }))
        .to.be.rejected
      expect(await Post.where({ name: title }).fetch()).to.not.exist
      // Choosing a column on their own board works
      const post = await newTask(onlyA.id, { groupIds: [boardA.id], taskPlacements: [{ groupId: boardA.id, taskStatusId: aReview.id }] })
      expect((await placementIn(post.id, boardA.id)).taskStatusId).to.equal(String(aReview.id))
    })

    it('lists only a board\'s existing columns with existingOnly, without creating the default ones', async () => {
      const result = await asUser(steward, `{
        used: group(id: "${boardA.id}") { taskStatuses(existingOnly: true) { id name } }
        unused: group(id: "${boardC.id}") { taskStatuses(existingOnly: true) { id } }
      }`)
      expect(result.errors).to.not.exist
      expect(result.data.used.taskStatuses.map(s => s.name)).to.deep.equal(['To do', 'In progress', 'Review', 'Complete'])
      expect(result.data.unused.taskStatuses).to.deep.equal([])
      expect(await columns(boardC.id)).to.have.length(0)
    })
  })

  describe('moveTask', () => {
    it('lets any group member move a task, and completes it in a done column', async () => {
      const post = await newTask(steward.id)
      const done = await columnNamed(group.id, 'Complete')
      await moveTask(member.id, { postId: post.id, groupId: group.id, taskStatusId: done.id })

      const task = await Post.find(post.id)
      expect(task.get('fulfilled_at')).to.exist
      expect(await eventTypes(post.id, group.id)).to.deep.equal(['created', 'moved', 'completed'])

      const todo = await columnNamed(group.id, 'To do')
      await moveTask(member.id, { postId: post.id, groupId: group.id, taskStatusId: todo.id })
      const reopened = await Post.find(post.id)
      expect(reopened.get('fulfilled_at')).to.not.exist
      expect((await eventTypes(post.id, group.id)).slice(-2)).to.deep.equal(['moved', 'reopened'])
    })

    it('places the task at the given index within the column', async () => {
      const doing = await createTaskStatus(steward.id, { groupId: group.id, name: 'Ordering' })
      const a = await newTask(steward.id, { title: 'a', taskStatusId: doing.id })
      const b = await newTask(steward.id, { title: 'b', taskStatusId: doing.id })
      const c = await newTask(steward.id, { title: 'c', taskStatusId: doing.id })
      expect(await columnOrder(doing.id)).to.deep.equal(['a', 'b', 'c'])

      await moveTask(member.id, { postId: c.id, groupId: group.id, taskStatusId: doing.id, index: 0 })
      expect(await columnOrder(doing.id)).to.deep.equal(['c', 'a', 'b'])

      await moveTask(member.id, { postId: c.id, groupId: group.id, taskStatusId: doing.id, index: 1 })
      expect(await columnOrder(doing.id)).to.deep.equal(['a', 'c', 'b'])

      await moveTask(member.id, { postId: a.id, groupId: group.id, taskStatusId: doing.id })
      expect(await columnOrder(doing.id)).to.deep.equal(['c', 'b', 'a'])
      expect(b.id).to.exist
    })

    it('shares only done / not done between a cross-posted task\'s boards', async () => {
      const post = await newTask(steward.id, { groupIds: [group.id, otherGroup.id] })
      const otherColumns = await columns(otherGroup.id)
      expect((await placementIn(post.id, otherGroup.id)).taskStatusId).to.equal(String(otherColumns[0].id))

      // To do vs in progress is per board: the other board keeps its column
      const doing = await columnNamed(group.id, 'In progress')
      await moveTask(steward.id, { postId: post.id, groupId: group.id, taskStatusId: doing.id })
      expect((await placementIn(post.id, otherGroup.id)).taskStatusId).to.equal(String(otherColumns[0].id))

      // Done on one board is done on both
      const done = await columnNamed(group.id, 'Complete')
      await moveTask(steward.id, { postId: post.id, groupId: group.id, taskStatusId: done.id })
      const otherDone = otherColumns.find(s => s.get('category') === 'done')
      expect((await placementIn(post.id, otherGroup.id)).taskStatusId).to.equal(String(otherDone.id))
      expect(await eventTypes(post.id, otherGroup.id)).to.deep.equal(['created', 'completed'])

      // Reopening it on one board puts it back in the other board's first column that isn't done
      await moveTask(steward.id, { postId: post.id, groupId: group.id, taskStatusId: doing.id })
      expect((await Post.find(post.id)).get('fulfilled_at')).to.not.exist
      expect((await placementIn(post.id, otherGroup.id)).taskStatusId).to.equal(String(otherColumns[0].id))
      expect(await eventTypes(post.id, otherGroup.id)).to.deep.equal(['created', 'completed', 'reopened'])
    })

    it('puts a task added to another group in that board\'s first column that isn\'t done, or its done column if it is done', async () => {
      const doing = await columnNamed(group.id, 'In progress')
      const done = await columnNamed(group.id, 'Complete')
      const otherColumns = await TaskStatus.ensureForGroup(otherGroup.id)
      const otherDone = otherColumns.find(s => s.get('category') === 'done')

      const started = await newTask(steward.id, { taskStatusId: doing.id })
      await updatePost(steward.id, { id: started.id, data: { groupIds: [group.id, otherGroup.id] } })
      expect((await placementIn(started.id, group.id)).taskStatusId).to.equal(String(doing.id))
      expect((await placementIn(started.id, otherGroup.id)).taskStatusId).to.equal(String(otherColumns[0].id))

      const finished = await newTask(steward.id, { taskStatusId: done.id })
      await updatePost(steward.id, { id: finished.id, data: { groupIds: [group.id, otherGroup.id] } })
      expect((await placementIn(finished.id, otherGroup.id)).taskStatusId).to.equal(String(otherDone.id))
    })

    it('rejects people outside the task\'s groups, and columns from another board', async () => {
      const post = await newTask(steward.id)
      const done = await columnNamed(group.id, 'Complete')
      const otherDone = (await TaskStatus.ensureForGroup(otherGroup.id)).find(s => s.get('category') === 'done')

      await expect(moveTask(outsider.id, { postId: post.id, groupId: group.id, taskStatusId: done.id }))
        .to.be.rejectedWith(/permission/)
      await expect(moveTask(steward.id, { postId: post.id, groupId: group.id, taskStatusId: otherDone.id }))
        .to.be.rejectedWith(/not on this board/)
    })
  })

  describe('a task shared by two groups', () => {
    // Done or not is shared by every board the task is on; its column is per board, and
    // moving a card on a board needs membership of that board's group
    let boardA, boardB, onlyB, post

    const asUser = async (user, document) => {
      const req = factories.mock.request()
      req.url = '/noo/graphql'
      req.method = 'POST'
      req.headers = { 'Content-Type': 'application/json' }
      req.session = { userId: user.id, destroy: () => {} }
      req.user = user
      const { executionResult } = await createRequestHandler().inject({ document, serverContext: { req, res: factories.mock.response() } })
      expect(executionResult.errors).to.not.exist
      return executionResult.data
    }

    before(async () => {
      boardA = await factories.group({ visibility: Group.Visibility.PUBLIC }).save()
      boardB = await factories.group().save()
      await assignAdministrator(steward, boardA)
      await assignAdministrator(steward, boardB)
      onlyB = await factories.user().save()
      await onlyB.joinGroup(boardB)
    })

    beforeEach(async () => {
      post = await newTask(steward.id, { title: 'shared', groupIds: [boardA.id, boardB.id], memberIds: [onlyB.id] })
    })

    it('lets a member of one group move the card only on that group\'s board', async () => {
      const doingA = await columnNamed(boardA.id, 'In progress')
      const doingB = await columnNamed(boardB.id, 'In progress')
      await expect(moveTask(onlyB.id, { postId: post.id, groupId: boardA.id, taskStatusId: doingA.id }))
        .to.be.rejectedWith(/Only members of this group/)
      expect((await placementIn(post.id, boardA.id)).taskStatusId).to.equal(String((await columns(boardA.id))[0].id))

      await moveTask(onlyB.id, { postId: post.id, groupId: boardB.id, taskStatusId: doingB.id })
      expect((await placementIn(post.id, boardB.id)).taskStatusId).to.equal(String(doingB.id))
    })

    it('shows a member only their own groups\' columns for the task', async () => {
      const columnA = (await columns(boardA.id))[0]
      const data = await asUser(onlyB, `{
        post(id: "${post.id}") { taskPlacements { groupId taskStatusId } }
        group(id: "${boardA.id}") {
          taskStatus(id: "${columnA.id}") { id tasksTotal tasks { id } }
          taskStatuses { tasksTotal tasks { id } }
        }
      }`)
      expect(data.post.taskPlacements.map(p => p.groupId)).to.deep.equal([String(boardB.id)])
      expect(data.group.taskStatus).to.include({ tasksTotal: 0 })
      expect(data.group.taskStatus.tasks).to.deep.equal([])
      expect(data.group.taskStatuses.every(s => s.tasksTotal === 0 && s.tasks.length === 0)).to.equal(true)

      // A member of both sees both
      const both = await asUser(steward, `{ post(id: "${post.id}") { taskPlacements { groupId } } }`)
      expect(both.post.taskPlacements.map(p => p.groupId)).to.have.members([String(boardA.id), String(boardB.id)])
    })

    it('still lets a member of either group complete it, which moves it on every board', async () => {
      expect(await fulfillPost(onlyB.id, post.id)).to.deep.equal({ success: true })
      const doneA = (await columns(boardA.id)).find(s => s.get('category') === 'done')
      const doneB = (await columns(boardB.id)).find(s => s.get('category') === 'done')
      expect((await placementIn(post.id, boardA.id)).taskStatusId).to.equal(String(doneA.id))
      expect((await placementIn(post.id, boardB.id)).taskStatusId).to.equal(String(doneB.id))
    })

    it('tells people about a column change only on boards they belong to', async () => {
      const statusChanges = async readerId =>
        (await bookshelf.knex('activities').where({ post_id: post.id, reader_id: readerId }).orderBy('id'))
          .filter(a => a.meta.reasons.includes('taskStatusChanged'))

      // Moving it between columns on A's board isn't news on B's board
      await moveTask(steward.id, { postId: post.id, groupId: boardA.id, taskStatusId: (await columnNamed(boardA.id, 'In progress')).id })
      expect(await statusChanges(onlyB.id)).to.have.length(0)

      // Completing it on A moves it on B too, so the assignee hears about it, as on B's board
      await moveTask(steward.id, { postId: post.id, groupId: boardA.id, taskStatusId: (await columnNamed(boardA.id, 'Complete')).id })
      const told = await statusChanges(onlyB.id)
      expect(told).to.have.length(1)
      expect(String(told[0].group_id)).to.equal(String(boardB.id))
      expect(told[0].meta.statusCategory).to.equal('done')
    })
  })

  describe('fulfillPost / unfulfillPost on a task', () => {
    it('lets any group member complete and reopen it, and moves it on all of its boards', async () => {
      const post = await newTask(steward.id, { title: 'switch', groupIds: [group.id, otherGroup.id] })
      const done = await columnNamed(group.id, 'Complete')
      const otherColumns = await columns(otherGroup.id)
      const otherDone = otherColumns.find(s => s.get('category') === 'done')

      // The post's fulfil switch, used by a member who didn't create the task
      expect(await fulfillPost(member.id, post.id)).to.deep.equal({ success: true })
      expect((await Post.find(post.id)).get('fulfilled_at')).to.exist
      expect((await placementIn(post.id, group.id)).taskStatusId).to.equal(String(done.id))
      expect((await placementIn(post.id, otherGroup.id)).taskStatusId).to.equal(String(otherDone.id))
      expect((await columnOrder(done.id))[0]).to.equal('switch')
      expect(await eventTypes(post.id, group.id)).to.deep.equal(['created', 'completed'])

      // Again: nothing changes and nothing is logged
      await fulfillPost(member.id, post.id)
      expect(await eventTypes(post.id, group.id)).to.deep.equal(['created', 'completed'])

      await unfulfillPost(member.id, post.id)
      expect((await Post.find(post.id)).get('fulfilled_at')).to.not.exist
      expect((await placementIn(post.id, group.id)).taskStatusId).to.equal(String((await columns(group.id))[0].id))
      expect((await placementIn(post.id, otherGroup.id)).taskStatusId).to.equal(String(otherColumns[0].id))
      expect(await eventTypes(post.id, otherGroup.id)).to.deep.equal(['created', 'completed', 'reopened'])
    })

    it('rejects people outside the task\'s groups', async () => {
      const post = await newTask(steward.id)
      await expect(fulfillPost(outsider.id, post.id)).to.be.rejectedWith(/permission/)
      expect((await Post.find(post.id)).get('fulfilled_at')).to.not.exist
    })
  })

  describe('undoTaskDone', () => {
    // A task on two boards, in the middle of a column on each, between two other tasks
    let boardA, boardB, post

    const columnOf = async (groupId, name) => columnNamed(groupId, name)
    const boardState = async postId => (await placementsForPost(postId))
      .map(p => ({ groupId: p.groupId, taskStatusId: p.taskStatusId, position: p.position }))
    const statusChanges = async (postId, readerId) =>
      (await bookshelf.knex('activities').where({ post_id: postId, reader_id: readerId }).orderBy('id'))
        .filter(a => a.meta.reasons.includes('taskStatusChanged'))

    before(async () => {
      boardA = await factories.group().save()
      boardB = await factories.group().save()
      await assignAdministrator(steward, boardA)
      await assignAdministrator(steward, boardB)
      await member.joinGroup(boardA)
      await member.joinGroup(boardB)
    })

    beforeEach(async () => {
      const groupIds = [boardA.id, boardB.id]
      const above = await newTask(steward.id, { title: 'above', groupIds })
      post = await newTask(steward.id, { title: 'middle', groupIds })
      const below = await newTask(steward.id, { title: 'below', groupIds })
      // On A: In progress, between "above" and "below". On B: the top of To do
      const doingA = await columnOf(boardA.id, 'In progress')
      for (const task of [above, post, below]) {
        await moveTask(steward.id, { postId: task.id, groupId: boardA.id, taskStatusId: doingA.id })
      }
      await moveTask(steward.id, { postId: post.id, groupId: boardA.id, taskStatusId: doingA.id, index: 1 })
      await moveTask(steward.id, { postId: post.id, groupId: boardB.id, taskStatusId: (await columnOf(boardB.id, 'To do')).id, index: 0 })
    })

    it('puts a task completed on one board back in its column and place on every board', async () => {
      const doingA = await columnOf(boardA.id, 'In progress')
      const todoB = await columnOf(boardB.id, 'To do')
      const before = await boardState(post.id)
      const orderA = await columnOrder(doingA.id)
      const orderB = await columnOrder(todoB.id)
      expect(orderA.slice(-3)).to.deep.equal(['above', 'middle', 'below'])

      // Dragged to the top of A's done column: it goes to the top of B's done column too
      await moveTask(steward.id, { postId: post.id, groupId: boardA.id, taskStatusId: (await columnOf(boardA.id, 'Complete')).id, index: 0 })
      expect((await Post.find(post.id)).get('fulfilled_at')).to.exist
      expect((await placementIn(post.id, boardB.id)).taskStatusId).to.equal(String((await columnOf(boardB.id, 'Complete')).id))

      const result = await undoTaskDone(steward.id, { postId: post.id })
      expect(result.get('fulfilled_at')).to.not.exist
      expect(await boardState(post.id)).to.deep.equal(before)
      expect(await columnOrder(doingA.id)).to.deep.equal(orderA)
      expect(await columnOrder(todoB.id)).to.deep.equal(orderB)
      expect(await eventTypes(post.id, boardB.id)).to.deep.equal(['created', 'completed', 'reopened'])

      // The undo itself can't be undone
      await expect(undoTaskDone(steward.id, { postId: post.id })).to.be.rejectedWith('This change can no longer be undone')
    })

    it('puts a task completed or reopened from the post back where it was, with its completion time', async () => {
      const before = await boardState(post.id)
      await fulfillPost(member.id, post.id)
      await undoTaskDone(member.id, { postId: post.id })
      expect((await Post.find(post.id)).get('fulfilled_at')).to.not.exist
      expect(await boardState(post.id)).to.deep.equal(before)

      // Completed on A, second in its done column; reopened from the post, then undone
      const doneA = await columnOf(boardA.id, 'Complete')
      const doneB = await columnOf(boardB.id, 'Complete')
      const other = await newTask(steward.id, { title: 'done first', groupIds: [boardA.id, boardB.id] })
      await moveTask(steward.id, { postId: other.id, groupId: boardA.id, taskStatusId: doneA.id })
      await moveTask(steward.id, { postId: post.id, groupId: boardA.id, taskStatusId: doneA.id, index: 1 })
      const completedAt = (await Post.find(post.id)).get('fulfilled_at')
      const done = await boardState(post.id)
      const doneOrderB = await columnOrder(doneB.id)

      await unfulfillPost(member.id, post.id)
      await undoTaskDone(member.id, { postId: post.id })
      expect((await Post.find(post.id)).get('fulfilled_at').getTime()).to.equal(completedAt.getTime())
      expect(await boardState(post.id)).to.deep.equal(done)
      expect(await columnOrder(doneB.id)).to.deep.equal(doneOrderB)
    })

    it('leaves a board where the task was moved since, bringing it in line with the done state', async () => {
      const archive = await createTaskStatus(steward.id, { groupId: boardB.id, name: 'Archive', category: 'done' })
      const before = await placementIn(post.id, boardA.id)
      await moveTask(steward.id, { postId: post.id, groupId: boardA.id, taskStatusId: (await columnOf(boardA.id, 'Complete')).id })
      // Someone files it in B's other done column
      await moveTask(member.id, { postId: post.id, groupId: boardB.id, taskStatusId: archive.id })

      await undoTaskDone(steward.id, { postId: post.id })
      expect(await placementIn(post.id, boardA.id)).to.deep.equal(before)
      // Not done any more, so it leaves the done column for the bottom of B's first column
      const todoB = await columnOf(boardB.id, 'To do')
      expect((await placementIn(post.id, boardB.id)).taskStatusId).to.equal(String(todoB.id))
      expect((await columnOrder(todoB.id)).slice(-1)).to.deep.equal(['middle'])
    })

    it('falls back to the first column of the right kind when its old column was deleted', async () => {
      const blocked = await createTaskStatus(steward.id, { groupId: boardA.id, name: 'Blocked' })
      await moveTask(steward.id, { postId: post.id, groupId: boardA.id, taskStatusId: blocked.id })
      const beforeB = await placementIn(post.id, boardB.id)
      await fulfillPost(steward.id, post.id)
      await deleteTaskStatus(steward.id, { id: blocked.id })

      await undoTaskDone(steward.id, { postId: post.id })
      const todoA = await columnOf(boardA.id, 'To do')
      expect((await placementIn(post.id, boardA.id)).taskStatusId).to.equal(String(todoA.id))
      expect((await columnOrder(todoA.id)).slice(-1)).to.deep.equal(['middle'])
      expect(await placementIn(post.id, boardB.id)).to.deep.equal(beforeB)
    })

    it('only undoes the person\'s own latest change, within the undo window', async () => {
      await fulfillPost(member.id, post.id)
      await expect(undoTaskDone(outsider.id, { postId: post.id })).to.be.rejectedWith(/permission/)
      await expect(undoTaskDone(steward.id, { postId: post.id })).to.be.rejectedWith('This change can no longer be undone')

      // Eleven minutes later it's too late
      await bookshelf.knex('task_events').where({ post_id: post.id, type: 'completed' })
        .update({ created_at: new Date(Date.now() - 11 * 60 * 1000) })
      await expect(undoTaskDone(member.id, { postId: post.id })).to.be.rejectedWith('This change can no longer be undone')
      expect((await Post.find(post.id)).get('fulfilled_at')).to.exist

      // Reopened by someone else since: there is nothing of this person's left to undo
      await bookshelf.knex('task_events').where({ post_id: post.id }).update({ created_at: new Date() })
      await unfulfillPost(steward.id, post.id)
      await expect(undoTaskDone(member.id, { postId: post.id })).to.be.rejectedWith('This change can no longer be undone')
    })

    it('updates the notification the change sent instead of sending another', async () => {
      const assignee = await factories.user().save()
      await assignee.joinGroup(boardA)
      await assignTask(steward.id, { postId: post.id, userId: assignee.id })
      await moveTask(steward.id, { postId: post.id, groupId: boardA.id, taskStatusId: (await columnOf(boardA.id, 'Complete')).id })
      const told = await statusChanges(post.id, assignee.id)
      expect(told.map(a => a.meta.statusName)).to.deep.equal(['Complete'])

      await undoTaskDone(steward.id, { postId: post.id })
      const after = await statusChanges(post.id, assignee.id)
      expect(after.map(a => a.id)).to.deep.equal(told.map(a => a.id))
      expect(after[0].meta.statusName).to.equal('In progress')
    })

    it('returns the task with only the caller\'s own boards through GraphQL', async () => {
      const onlyA = await factories.user().save()
      await onlyA.joinGroup(boardA)
      await fulfillPost(onlyA.id, post.id)

      const req = factories.mock.request()
      req.url = '/noo/graphql'
      req.method = 'POST'
      req.headers = { 'Content-Type': 'application/json' }
      req.session = { userId: onlyA.id, destroy: () => {} }
      req.user = onlyA
      const { executionResult } = await createRequestHandler().inject({
        document: `mutation { undoTaskDone(postId: "${post.id}") { id fulfilledAt taskPlacements { groupId taskStatusId } } }`,
        serverContext: { req, res: factories.mock.response() }
      })
      expect(executionResult.errors).to.not.exist
      const { fulfilledAt, taskPlacements } = executionResult.data.undoTaskDone
      expect(fulfilledAt).to.equal(null)
      expect(taskPlacements).to.deep.equal([{ groupId: String(boardA.id), taskStatusId: String((await columnOf(boardA.id, 'In progress')).id) }])
    })
  })

  describe('editing', () => {
    it('lets a group member who is not the creator edit a task, and logs it', async () => {
      const post = await newTask(steward.id, { title: 'before' })
      await updatePost(member.id, { id: post.id, data: { title: 'after', groupIds: [group.id] } })
      expect((await Post.find(post.id)).get('name')).to.equal('after')
      const events = await bookshelf.knex('task_events').where({ post_id: post.id, type: 'edited' })
      expect(events.length).to.equal(1)
      expect(events[0].meta.fields).to.include('title')
      expect(String(events[0].actor_id)).to.equal(String(member.id))
    })

    it('does not let an outsider edit a task', async () => {
      const post = await newTask(steward.id)
      await expect(updatePost(outsider.id, { id: post.id, data: { title: 'nope', groupIds: [group.id] } }))
        .to.be.rejectedWith(/permission/)
    })
  })

  describe('assignTask / unassignTask', () => {
    it('lets a member take a task and step off it', async () => {
      const post = await newTask(steward.id)
      await assignTask(member.id, { postId: post.id })
      let members = await (await Post.find(post.id)).members().fetch()
      expect(members.map(m => m.id)).to.deep.equal([member.id])

      await unassignTask(member.id, { postId: post.id })
      members = await (await Post.find(post.id)).members().fetch()
      expect(members.length).to.equal(0)
      expect(await eventTypes(post.id, group.id)).to.deep.equal(['created', 'assigned', 'unassigned'])
    })

    it('only assigns people who belong to one of the task\'s groups', async () => {
      const post = await newTask(steward.id)
      await expect(assignTask(steward.id, { postId: post.id, userId: outsider.id }))
        .to.be.rejectedWith(/Only members of the group/)
    })
  })

  describe('project spaces', () => {
    const projectSpace = (attrs = {}) => createSpace(steward.id, {
      parentGroupId: group.id,
      name: `Project ${Math.random()}`,
      acceptedPostTypes: ['task'],
      viewTypes: ['tasks', 'chat', 'members'],
      accessibility: Group.Accessibility.OPEN,
      ...attrs
    })

    it('starts with the columns given when the space is created, and opens on Tasks', async () => {
      const space = await projectSpace({
        taskStatuses: [
          { name: 'Ideas', category: 'todo' },
          { name: ' Building ' },
          { name: 'Shipped', category: 'done' }
        ]
      })
      const statuses = await columns(space.id)
      expect(statuses.map(s => [s.get('name'), s.get('category'), s.get('order')])).to.deep.equal([
        ['Ideas', 'todo', 0], ['Building', 'active', 1], ['Shipped', 'done', 2]
      ])
      expect(space.get('home_route')).to.match(/tasks/)
    })

    it('refuses starting columns with no done column, and creates no space', async () => {
      const name = `No done ${Math.random()}`
      await expect(projectSpace({ name, taskStatuses: [{ name: 'Only', category: 'todo' }] }))
        .to.be.rejectedWith(/finished tasks/)
      expect(Number(await Group.where({ name }).count())).to.equal(0)
    })

    it('falls back to the default columns when none are given', async () => {
      const space = await projectSpace()
      const statuses = await TaskStatus.ensureForGroup(space.id)
      expect(statuses.map(s => s.get('name'))).to.deep.equal(TaskStatus.DEFAULTS.map(d => d.name))
    })

    it('taking a task in an open project space joins the space', async () => {
      const space = await projectSpace()
      const post = await createPost(steward.id, { type: 'task', title: 'open task', groupIds: [space.id] })
      expect(await GroupMembership.forPair(member.id, space.id).fetch()).to.not.exist

      await assignTask(member.id, { postId: post.id })
      expect(await GroupMembership.forPair(member.id, space.id).fetch()).to.exist
      const members = await (await Post.find(post.id)).members().fetch()
      expect(members.map(m => m.id)).to.deep.equal([member.id])
    })

    it('does not let someone into a space they could not join themselves', async () => {
      const closed = await projectSpace({ accessibility: Group.Accessibility.CLOSED })
      const post = await createPost(steward.id, { type: 'task', title: 'closed task', groupIds: [closed.id] })
      await expect(assignTask(member.id, { postId: post.id })).to.be.rejectedWith(/permission/)
      await expect(assignTask(outsider.id, { postId: post.id })).to.be.rejectedWith(/permission/)
      expect(await GroupMembership.forPair(member.id, closed.id).fetch()).to.not.exist
    })
  })

  describe('notifications', () => {
    const activitiesFor = async (postId, readerId) =>
      (await bookshelf.knex('activities').where({ post_id: postId, reader_id: readerId }).orderBy('id'))

    it('tells someone when another person assigns them, but not when they take a task themselves', async () => {
      const post = await newTask(steward.id)
      await assignTask(steward.id, { postId: post.id, userId: member.id })
      const activities = await activitiesFor(post.id, member.id)
      expect(activities.map(a => a.meta.reasons)).to.deep.equal([['taskAssigned']])
      expect(String(activities[0].actor_id)).to.equal(String(steward.id))

      const own = await newTask(steward.id)
      await assignTask(member.id, { postId: own.id })
      expect(await activitiesFor(own.id, member.id)).to.have.length(0)
    })

    it('tells the creator and assignees about a status change, once for several quick moves', async () => {
      const post = await newTask(steward.id, { memberIds: [member.id] })
      const doing = await columnNamed(group.id, 'In progress')
      const todo = await columnNamed(group.id, 'To do')
      const statusChanges = async readerId =>
        (await activitiesFor(post.id, readerId)).filter(a => a.meta.reasons.includes('taskStatusChanged'))

      // The steward (creator) moves it: only the assignee hears about it
      await moveTask(steward.id, { postId: post.id, groupId: group.id, taskStatusId: doing.id })
      expect(await statusChanges(steward.id)).to.have.length(0)
      expect((await statusChanges(member.id)).map(a => a.meta.statusName)).to.deep.equal(['In progress'])

      // A second move straight after updates that notification rather than adding one
      await moveTask(steward.id, { postId: post.id, groupId: group.id, taskStatusId: todo.id })
      expect((await statusChanges(member.id)).map(a => a.meta.statusName)).to.deep.equal(['To do'])

      // The assignee moves it: the creator hears about it
      await moveTask(member.id, { postId: post.id, groupId: group.id, taskStatusId: doing.id })
      expect((await statusChanges(steward.id)).map(a => a.meta.statusName)).to.deep.equal(['In progress'])
    })

    it('reminds assignees the day before and on the day a task is due, once each', async () => {
      const now = new Date('2026-11-20T15:00:00Z') // 3pm UTC
      const dueTomorrow = await newTask(steward.id, { title: 'due tomorrow', memberIds: [member.id], endTime: new Date('2026-11-21T17:00:00Z').getTime(), timezone: 'UTC' })
      const dueNextWeek = await newTask(steward.id, { title: 'due later', memberIds: [member.id], endTime: new Date('2026-11-27T17:00:00Z').getTime(), timezone: 'UTC' })
      const dueReasons = async postId =>
        (await activitiesFor(postId, member.id)).filter(a => a.meta.reasons.includes('taskDueSoon')).map(a => a.meta.when)

      await sendTaskDueReminders(now)
      await sendTaskDueReminders(now)
      expect(await dueReasons(dueTomorrow.id)).to.deep.equal(['tomorrow'])
      expect(await dueReasons(dueNextWeek.id)).to.deep.equal([])

      // Before 8am on the due day nothing goes out; later that day the "today" reminder does
      await sendTaskDueReminders(new Date('2026-11-21T06:00:00Z'))
      expect(await dueReasons(dueTomorrow.id)).to.deep.equal(['tomorrow'])
      await sendTaskDueReminders(new Date('2026-11-21T09:00:00Z'))
      expect(await dueReasons(dueTomorrow.id)).to.deep.equal(['tomorrow', 'today'])

      // Completed tasks are not reminded about
      const done = await columnNamed(group.id, 'Complete')
      const finished = await newTask(steward.id, { memberIds: [member.id], endTime: new Date('2026-11-21T17:00:00Z').getTime(), timezone: 'UTC' })
      await moveTask(steward.id, { postId: finished.id, groupId: group.id, taskStatusId: done.id })
      await sendTaskDueReminders(now)
      expect(await dueReasons(finished.id)).to.deep.equal([])
    })

    describe('by email', () => {
      let quiet

      /** How many notifications of this medium a person has for this task and reason. */
      const notificationCount = async (postId, readerId, reason, medium = Notification.MEDIUM.Email) => {
        const rows = await bookshelf.knex('notifications')
          .join('activities', 'activities.id', 'notifications.activity_id')
          .where({ 'activities.post_id': postId, 'activities.reader_id': readerId, 'notifications.medium': medium })
          .whereRaw("activities.meta->'reasons' @> ?::jsonb", [JSON.stringify([reason])])
          .select('notifications.id')
        return rows.length
      }

      before(async () => {
        // Someone who turned off email for the group, but not push or in-app notifications
        quiet = await factories.user().save()
        await quiet.joinGroup(group)
        const membership = await GroupMembership.forPair(quiet, group).fetch()
        await membership.addSetting({ sendEmail: false }, true)
      })

      it('emails someone another person assigns, but not someone who takes a task themselves', async () => {
        const post = await newTask(steward.id)
        await assignTask(steward.id, { postId: post.id, userId: member.id })
        expect(await notificationCount(post.id, member.id, 'taskAssigned')).to.equal(1)

        const own = await newTask(steward.id)
        await assignTask(member.id, { postId: own.id })
        expect(await notificationCount(own.id, member.id, 'taskAssigned')).to.equal(0)
      })

      it('does not email someone who turned email off for the group, but still tells them in the app', async () => {
        const post = await newTask(steward.id)
        await assignTask(steward.id, { postId: post.id, userId: quiet.id })
        expect(await notificationCount(post.id, quiet.id, 'taskAssigned')).to.equal(0)
        expect(await notificationCount(post.id, quiet.id, 'taskAssigned', Notification.MEDIUM.InApp)).to.equal(1)
      })

      it('emails a status change at most once per collapse window, and never to the person who moved it', async () => {
        const post = await newTask(steward.id, { memberIds: [member.id, quiet.id] })
        const doing = await columnNamed(group.id, 'In progress')
        const todo = await columnNamed(group.id, 'To do')
        const move = (userId, status) => moveTask(userId, { postId: post.id, groupId: group.id, taskStatusId: status.id })

        await move(steward.id, doing)
        await move(steward.id, todo)
        await move(steward.id, doing)
        expect(await notificationCount(post.id, member.id, 'taskStatusChanged')).to.equal(1)
        expect(await notificationCount(post.id, steward.id, 'taskStatusChanged')).to.equal(0)
        expect(await notificationCount(post.id, quiet.id, 'taskStatusChanged')).to.equal(0)

        // Once the window has passed, the next move is a new notification and a new email
        await bookshelf.knex('activities').where({ post_id: post.id })
          .update({ created_at: new Date(Date.now() - 11 * 60 * 1000) })
        await move(steward.id, todo)
        expect(await notificationCount(post.id, member.id, 'taskStatusChanged')).to.equal(2)
      })

      it('emails due reminders to assignees who get email from the group', async () => {
        const now = new Date('2026-12-10T15:00:00Z')
        const post = await newTask(steward.id, { memberIds: [member.id, quiet.id], endTime: new Date('2026-12-11T17:00:00Z').getTime(), timezone: 'UTC' })
        await sendTaskDueReminders(now)
        expect(await notificationCount(post.id, member.id, 'taskDueSoon')).to.equal(1)
        expect(await notificationCount(post.id, quiet.id, 'taskDueSoon')).to.equal(0)
        expect(await notificationCount(post.id, quiet.id, 'taskDueSoon', Notification.MEDIUM.InApp)).to.equal(1)
      })

      describe('sending', () => {
        let originalEmailNotificationsEnabled

        beforeEach(() => {
          originalEmailNotificationsEnabled = process.env.EMAIL_NOTIFICATIONS_ENABLED
          process.env.EMAIL_NOTIFICATIONS_ENABLED = 'true'
        })

        afterEach(() => {
          process.env.EMAIL_NOTIFICATIONS_ENABLED = originalEmailNotificationsEnabled
          unspyify(Email, 'sendTaskNotification')
        })

        const sendEmailNotification = async (postId, readerId) => {
          const row = await bookshelf.knex('notifications')
            .join('activities', 'activities.id', 'notifications.activity_id')
            .where({ 'activities.post_id': postId, 'activities.reader_id': readerId, 'notifications.medium': Notification.MEDIUM.Email })
            .first('notifications.id')
          const notification = await Notification.where({ id: row.id }).fetch({
            withRelated: ['activity', 'activity.post', 'activity.post.groups', 'activity.post.user', 'activity.reader', 'activity.actor', 'activity.group']
          })
          await notification.send()
        }

        it('sends the task email with the push text, from the person who acted', async () => {
          let sent
          spyify(Email, 'sendTaskNotification', opts => { sent = opts })
          const post = await newTask(steward.id, { title: 'Mend the fence' })
          await assignTask(steward.id, { postId: post.id, userId: member.id })
          await sendEmailNotification(post.id, member.id)

          expect(Email.sendTaskNotification).to.have.been.called()
          expect(sent.email).to.equal(member.get('email'))
          expect(sent.sender.name).to.equal(`${steward.get('name')} (via Hylo)`)
          expect(sent.data.subject).to.equal(`${steward.get('name')} assigned you to "Mend the fence"`)
          expect(sent.data.message).to.equal(sent.data.subject)
          expect(sent.data.task_title).to.equal('Mend the fence')
          expect(sent.data.group_name).to.equal(group.get('name'))
          expect(sent.data.task_url).to.contain(`/post/${post.id}`)
          expect(sent.data.task_url).to.contain('ctt=task_email')
          expect(sent.data.email_settings_url).to.contain('/notifications')
        })

        it('sends due reminders from the group', async () => {
          let sent
          spyify(Email, 'sendTaskNotification', opts => { sent = opts })
          const post = await newTask(steward.id, { title: 'Water the plants', memberIds: [member.id], endTime: new Date('2026-12-20T17:00:00Z').getTime(), timezone: 'UTC' })
          await sendTaskDueReminders(new Date('2026-12-20T09:00:00Z'))
          await sendEmailNotification(post.id, member.id)

          expect(sent.sender.name).to.equal(`${group.get('name')} (via Hylo)`)
          expect(sent.data.subject).to.equal('"Water the plants" is due today')
        })
      })
    })
  })

  describe('through GraphQL', () => {
    it('moves a task and returns its board placement and the group\'s columns', async () => {
      const post = await newTask(steward.id, { title: 'via graphql' })
      const done = await columnNamed(group.id, 'Complete')
      const req = factories.mock.request()
      req.url = '/noo/graphql'
      req.method = 'POST'
      req.headers = { 'Content-Type': 'application/json' }
      req.session = { userId: member.id, destroy: () => {} }
      req.user = member

      const { executionResult } = await createRequestHandler().inject({
        document: `mutation {
          moveTask(postId: "${post.id}", groupId: "${group.id}", taskStatusId: "${done.id}", index: 0) {
            id
            type
            fulfilledAt
            canEdit
            taskPlacements { groupId taskStatusId position }
            groups { id taskStatuses { id name category order } }
          }
        }`,
        serverContext: { req, res: factories.mock.response() }
      })

      expect(executionResult.errors).to.not.exist
      const task = executionResult.data.moveTask
      expect(task.type).to.equal('task')
      expect(task.fulfilledAt).to.exist
      expect(task.canEdit).to.equal(true)
      expect(task.taskPlacements).to.have.length(1)
      expect(task.taskPlacements[0]).to.include({ groupId: String(group.id), taskStatusId: String(done.id) })
      const { executionResult: events } = await createRequestHandler().inject({
        document: `{ group(id: "${group.id}") { taskEvents { type meta actor { id name } post { id title } } } }`,
        serverContext: { req, res: factories.mock.response() }
      })
      expect(events.errors).to.not.exist
      const mine = events.data.group.taskEvents.filter(e => e.post.id === String(post.id))
      expect(mine.map(e => e.type)).to.deep.equal(['created', 'moved', 'completed'])
      expect(mine[1].meta.toStatusName).to.equal('Complete')
      expect(mine[1].actor.id).to.equal(String(member.id))

      // The board: each column with its tasks in order, and a "my tasks" filter
      const ordering = await createTaskStatus(steward.id, { groupId: group.id, name: 'Board order' })
      const one = await newTask(steward.id, { title: 'board one', taskStatusId: ordering.id })
      const two = await newTask(steward.id, { title: 'board two', taskStatusId: ordering.id, memberIds: [member.id] })
      await moveTask(steward.id, { postId: two.id, groupId: group.id, taskStatusId: ordering.id, index: 0 })
      const { executionResult: board } = await createRequestHandler().inject({
        document: `{ group(id: "${group.id}") { taskStatuses {
          id tasksTotal tasks { id title } mine: tasks(assigneeId: "${member.id}") { title } mineTotal: tasksTotal(assigneeId: "${member.id}")
        } } }`,
        serverContext: { req, res: factories.mock.response() }
      })
      expect(board.errors).to.not.exist
      const column = board.data.group.taskStatuses.find(s => s.id === String(ordering.id))
      expect(column.tasks.map(t => t.title)).to.deep.equal(['board two', 'board one'])
      expect(column.tasksTotal).to.equal(2)
      expect(column.mine.map(t => t.title)).to.deep.equal(['board two'])
      expect(column.mineTotal).to.equal(1)
      expect(one.id).to.exist

      // "Load more": the next page of one column, read through its own group only
      const otherColumn = (await columns(otherGroup.id))[0] || (await TaskStatus.ensureForGroup(otherGroup.id))[0]
      const { executionResult: page } = await createRequestHandler().inject({
        document: `{ group(id: "${group.id}") {
          next: taskStatus(id: "${ordering.id}") { id tasksTotal tasks(first: 1, offset: 1) { title } }
          elsewhere: taskStatus(id: "${otherColumn.id}") { id }
        } }`,
        serverContext: { req, res: factories.mock.response() }
      })
      expect(page.errors).to.not.exist
      expect(page.data.group.next.tasks.map(t => t.title)).to.deep.equal(['board one'])
      expect(page.data.group.next.tasksTotal).to.equal(2)
      expect(page.data.group.elsewhere).to.equal(null)

      const statuses = task.groups[0].taskStatuses
      expect(statuses.map(s => s.category)).to.include.members(['todo', 'active', 'done'])
      expect(statuses.map(s => s.order)).to.deep.equal(statuses.map((s, i) => i))
    })

    it('counts and pages a task posted to several groups once', async () => {
      // Each task here is on two boards the viewer is in, so the visibility join finds two
      // groups_posts rows for it. A column must still count it once and page past it once.
      const viewer = await factories.user().save()
      await viewer.joinGroup(group)
      await viewer.joinGroup(otherGroup)
      const column = await createTaskStatus(steward.id, { groupId: group.id, name: 'Shared' })
      const titles = ['shared one', 'shared two', 'shared three']
      for (const title of titles) {
        await newTask(steward.id, { title, taskStatusId: column.id, groupIds: [group.id, otherGroup.id] })
      }

      const req = factories.mock.request()
      req.url = '/noo/graphql'
      req.method = 'POST'
      req.headers = { 'Content-Type': 'application/json' }
      req.session = { userId: viewer.id, destroy: () => {} }
      req.user = viewer
      const query = async document => {
        const { executionResult } = await createRequestHandler().inject({ document, serverContext: { req, res: factories.mock.response() } })
        expect(executionResult.errors).to.not.exist
        return executionResult.data.group.taskStatus
      }

      const first = await query(`{ group(id: "${group.id}") { taskStatus(id: "${column.id}") { tasksTotal tasks(first: 2) { title } } } }`)
      expect(first.tasksTotal).to.equal(3)
      expect(first.tasks.map(t => t.title)).to.deep.equal(['shared one', 'shared two'])

      const next = await query(`{ group(id: "${group.id}") { taskStatus(id: "${column.id}") { tasksTotal tasks(first: 2, offset: 2) { title } } } }`)
      expect(next.tasksTotal).to.equal(3)
      expect(next.tasks.map(t => t.title)).to.deep.equal(['shared three'])

      const all = await query(`{ group(id: "${group.id}") { taskStatus(id: "${column.id}") { tasks { title } } } }`)
      expect(all.tasks.map(t => t.title)).to.deep.equal(titles)
    })

    it('searches a column by title, details and creator name, and counts only the matches', async () => {
      const creator = await factories.user({ name: 'Ozymandias Quill' }).save()
      await creator.joinGroup(group)
      const column = await createTaskStatus(steward.id, { groupId: group.id, name: 'Searchable' })
      await newTask(steward.id, { title: 'Paint the fence', taskStatusId: column.id })
      await newTask(steward.id, { title: 'Water plants', details: '<p>the FENCE side too</p>', taskStatusId: column.id })
      await newTask(creator.id, { title: 'Buy bread', taskStatusId: column.id })
      await newTask(steward.id, { title: '100% done', taskStatusId: column.id })

      const req = factories.mock.request()
      req.url = '/noo/graphql'
      req.method = 'POST'
      req.headers = { 'Content-Type': 'application/json' }
      req.session = { userId: member.id, destroy: () => {} }
      req.user = member
      const search = async term => {
        const arg = JSON.stringify(term)
        const { executionResult } = await createRequestHandler().inject({
          document: `{ group(id: "${group.id}") { taskStatus(id: "${column.id}") { tasksTotal(search: ${arg}) tasks(search: ${arg}) { title } } } }`,
          serverContext: { req, res: factories.mock.response() }
        })
        expect(executionResult.errors).to.not.exist
        const { tasksTotal, tasks } = executionResult.data.group.taskStatus
        return { total: tasksTotal, titles: tasks.map(t => t.title) }
      }

      expect(await search('fence')).to.deep.equal({ total: 2, titles: ['Paint the fence', 'Water plants'] })
      expect(await search('ozymandias')).to.deep.equal({ total: 1, titles: ['Buy bread'] })
      // % is matched as itself, not as a wildcard
      expect(await search('100%')).to.deep.equal({ total: 1, titles: ['100% done'] })
      expect((await search('   ')).total).to.equal(4)
      expect(await search('nothing like this')).to.deep.equal({ total: 0, titles: [] })
      // Surrounding spaces don't count
      expect(await search('  fence ')).to.deep.equal({ total: 2, titles: ['Paint the fence', 'Water plants'] })

      // It is the stream's search: the creator is joined per post. Matching the creator with
      // `user_id IN (users whose name matches)` made Postgres scan every post's text first
      // (about 4.5 s a query with 600,000 posts, against 5 to 50 ms this way)
      const sql = []
      const record = q => sql.push(q.sql)
      bookshelf.knex.on('query', record)
      try {
        await search('fence')
      } finally {
        bookshelf.knex.removeListener('query', record)
      }
      const columnQueries = sql.filter(text => text.includes('"task_status_id" = ?') && text.includes('ilike'))
      expect(columnQueries).to.have.length(2)
      columnQueries.forEach(text => {
        expect(text).to.include('left join "users" as "post_creators" on "posts"."user_id" = "post_creators"."id"')
        expect(text).to.not.include('from "users" where "name" ilike')
      })
    })
  })

  describe('due date filter', () => {
    // A task's due date is its end time. hasDueDate true keeps the tasks with one, false those
    // without, and leaving it out keeps both, on the board and in the posts lists
    let board, column, viewer
    const day = 24 * 60 * 60 * 1000

    const asViewer = async document => {
      const req = factories.mock.request()
      req.url = '/noo/graphql'
      req.method = 'POST'
      req.headers = { 'Content-Type': 'application/json' }
      req.session = { userId: viewer.id, destroy: () => {} }
      req.user = viewer
      const { executionResult } = await createRequestHandler().inject({ document, serverContext: { req, res: factories.mock.response() } })
      expect(executionResult.errors).to.not.exist
      return executionResult.data
    }
    const arg = hasDueDate => hasDueDate === undefined ? '' : `hasDueDate: ${hasDueDate}`

    before(async () => {
      board = await factories.group().save()
      await assignAdministrator(steward, board)
      viewer = await factories.user().save()
      await viewer.joinGroup(board)
      column = (await TaskStatus.ensureForGroup(board.id))[0]
      for (const [title, endTime] of [['due soon', Date.now() + day], ['no date', null], ['due later', Date.now() + 3 * day], ['also no date', null]]) {
        await newTask(steward.id, { title, groupIds: [board.id], endTime })
      }
      // Not a task: a task list (types: task) leaves it out whatever the due date filter
      await createPost(steward.id, { type: 'discussion', title: 'a discussion', groupIds: [board.id] })
    })

    it('filters a column\'s tasks and their count', async () => {
      const read = async hasDueDate => {
        const a = arg(hasDueDate)
        const data = await asViewer(`{ group(id: "${board.id}") { taskStatus(id: "${column.id}") {
          tasksTotal${a ? `(${a})` : ''} tasks${a ? `(${a})` : ''} { title }
          firstPage: tasks(first: 1, offset: 1${a ? `, ${a}` : ''}) { title }
        } } }`)
        const { tasksTotal, tasks, firstPage } = data.group.taskStatus
        return { total: tasksTotal, titles: tasks.map(t => t.title), second: firstPage.map(t => t.title) }
      }
      expect(await read(true)).to.deep.equal({ total: 2, titles: ['due soon', 'due later'], second: ['due later'] })
      expect(await read(false)).to.deep.equal({ total: 2, titles: ['no date', 'also no date'], second: ['also no date'] })
      expect(await read(undefined)).to.deep.equal({ total: 4, titles: ['due soon', 'no date', 'due later', 'also no date'], second: ['no date'] })
      expect(await read(null)).to.deep.equal({ total: 4, titles: ['due soon', 'no date', 'due later', 'also no date'], second: ['no date'] })
    })

    it('filters the posts lists used for task lists, with matching totals', async () => {
      const titles = items => items.map(p => p.title).sort()
      for (const [hasDueDate, expected] of [
        [true, ['due later', 'due soon']],
        [false, ['also no date', 'no date']],
        [undefined, ['also no date', 'due later', 'due soon', 'no date']]
      ]) {
        const a = arg(hasDueDate)
        const data = await asViewer(`{
          group(id: "${board.id}") {
            posts(types: ["task"], first: 1${a ? `, ${a}` : ''}) { total hasMore items { title } }
            all: posts(types: ["task"], first: 10${a ? `, ${a}` : ''}) { total items { title } }
            viewPosts(types: ["task"], first: 10${a ? `, ${a}` : ''}) { total items { title } }
          }
          posts(context: "all", groupSlugs: ["${board.get('slug')}"], types: ["task"], first: 10${a ? `, ${a}` : ''}) { total items { title } }
        }`)
        expect(data.group.posts.total).to.equal(expected.length)
        expect(data.group.posts.hasMore).to.equal(expected.length > 1)
        expect(titles(data.group.all.items)).to.deep.equal(expected)
        expect(data.group.viewPosts.total).to.equal(expected.length)
        expect(titles(data.group.viewPosts.items)).to.deep.equal(expected)
        expect(data.posts.total).to.equal(expected.length)
        expect(titles(data.posts.items)).to.deep.equal(expected)
      }
    })
  })

  describe('columns', () => {
    let board

    before(async () => {
      board = await factories.group().save()
      await assignAdministrator(steward, board)
      await member.joinGroup(board)
    })

    const names = async () => (await columns(board.id)).map(s => s.get('name'))

    it('only lets people who manage content change columns', async () => {
      await expect(createTaskStatus(member.id, { groupId: board.id, name: 'Nope' }))
        .to.be.rejectedWith(/permission/)
    })

    it('adds a column before the first done column', async () => {
      await createTaskStatus(steward.id, { groupId: board.id, name: 'Blocked' })
      expect(await names()).to.deep.equal(['To do', 'In progress', 'Blocked', 'Complete'])
    })

    it('renames and reorders a column', async () => {
      const blocked = await columnNamed(board.id, 'Blocked')
      await updateTaskStatus(steward.id, { id: blocked.id, name: 'Waiting', order: 1 })
      expect(await names()).to.deep.equal(['To do', 'Waiting', 'In progress', 'Complete'])
      expect((await columns(board.id)).map(s => s.get('order'))).to.deep.equal([0, 1, 2, 3])
    })

    it('keeps at least one done column', async () => {
      const done = await columnNamed(board.id, 'Complete')
      await expect(deleteTaskStatus(steward.id, { id: done.id })).to.be.rejectedWith(/completed tasks/)
      await expect(updateTaskStatus(steward.id, { id: done.id, category: 'active' })).to.be.rejectedWith(/completed tasks/)
    })

    it('re-categorising a column updates the tasks in it', async () => {
      const waiting = await columnNamed(board.id, 'Waiting')
      const post = await createPost(steward.id, { type: 'task', title: 'shipped', groupIds: [board.id], taskStatusId: waiting.id })
      await updateTaskStatus(steward.id, { id: waiting.id, category: 'done' })
      const task = await Post.find(post.id)
      expect(task.get('fulfilled_at')).to.exist
    })

    it('deleting a column moves its tasks to the first column', async () => {
      const waiting = await columnNamed(board.id, 'Waiting')
      const todo = await columnNamed(board.id, 'To do')
      await deleteTaskStatus(steward.id, { id: waiting.id })

      expect(await names()).to.deep.equal(['To do', 'In progress', 'Complete'])
      expect(await columnOrder(todo.id)).to.deep.equal(['shipped'])
      const task = await Post.where({ name: 'shipped' }).fetch()
      expect(task.get('fulfilled_at')).to.not.exist
    })
  })

  describe('live updates', () => {
    let pushed

    // pushToSockets logs each push as "pushToSockets: <room>, <messageType>"
    beforeEach(() => {
      pushed = []
      spyify(sails.log, 'info', message => {
        const match = String(message).match(/pushToSockets: (\S+), taskBoardUpdated/)
        if (match) pushed.push(match[1])
      })
    })

    afterEach(() => unspyify(sails.log, 'info'))

    it('announces a space\'s board in the space\'s room and its parent group\'s room', async () => {
      const space = await factories.group({ type: 'space', parent_id: group.id }).save()
      const result = await pushTaskBoardUpdated({ groupIds: [space.id, group.id, space.id], postId: 7, actorId: member.id })
      expect(result.map(r => [r.room, r.messageType])).to.have.deep.members([
        [`groups/${space.id}`, 'taskBoardUpdated'],
        [`groups/${group.id}`, 'taskBoardUpdated'],
        [`groups/${group.id}`, 'taskBoardUpdated']
      ])
      expect(result.find(r => r.room === `groups/${space.id}`).payload)
        .to.deep.equal({ groupId: String(space.id), postId: '7', actorId: String(member.id) })
      expect(await pushTaskBoardUpdated({ groupIds: [] })).to.deep.equal([])
    })

    it('tells every board of a task when it is created, moved, assigned, edited, completed, undone or deleted', async () => {
      const boards = [`groups/${group.id}`, `groups/${otherGroup.id}`]
      const post = await newTask(steward.id, { groupIds: [group.id, otherGroup.id] })
      expect(pushed).to.have.members(boards)

      const steps = [
        () => moveTask(member.id, { postId: post.id, groupId: group.id, taskStatusId: null }).catch(() => {}),
        async () => moveTask(steward.id, { postId: post.id, groupId: group.id, taskStatusId: (await columnNamed(group.id, 'In progress')).id }),
        () => assignTask(member.id, { postId: post.id }),
        () => unassignTask(member.id, { postId: post.id }),
        () => updatePost(steward.id, { id: post.id, data: { title: 'renamed live', groupIds: [group.id, otherGroup.id] } }),
        () => fulfillPost(member.id, post.id),
        () => undoTaskDone(member.id, { postId: post.id }),
        () => deletePost(steward.id, post.id)
      ]
      for (const [i, step] of steps.entries()) {
        pushed = []
        await step()
        // The first step is refused (no such column), so nothing is announced
        if (i === 0) expect(pushed).to.deep.equal([])
        else expect(pushed, `step ${i}`).to.have.members(boards)
      }
    })

    it('tells the board when its columns change', async () => {
      const board = await factories.group().save()
      await assignAdministrator(steward, board)
      const column = await createTaskStatus(steward.id, { groupId: board.id, name: 'Live' })
      expect(pushed).to.deep.equal([`groups/${board.id}`])
      pushed = []
      await updateTaskStatus(steward.id, { id: column.id, order: 0 })
      expect(pushed).to.deep.equal([`groups/${board.id}`])
      pushed = []
      await deleteTaskStatus(steward.id, { id: column.id })
      expect(pushed).to.deep.equal([`groups/${board.id}`])
    })
  })
})
