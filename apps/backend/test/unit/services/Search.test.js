import { DateTime } from 'luxon'
import { expectEqualQuery } from '../../setup/helpers'
import setup from '../../setup'
import factories from '../../setup/factories'
import { postFilter } from '../../../api/graphql/filters'
import { RECENT_ACTIVITY_WINDOW_DAYS } from '../../../api/services/Search/util'

const DAY = 24 * 60 * 60 * 1000

async function addGroupPost (group, user, daysAgo, attrs = {}) {
  const createdAt = new Date(Date.now() - daysAgo * DAY)
  const post = await factories.post({ user_id: user.id, type: 'discussion', created_at: createdAt, updated_at: createdAt, ...attrs }).save()
  await bookshelf.knex('groups_posts').insert({ group_id: group.id, post_id: post.id })
  return post
}

describe('Search', function () {
  describe('.forPosts', function () {
    // TODO: fix this by reorganizing the search and filter code for posts to join groups_posts in the right place
    it.skip('produces the expected SQL for a complex query', function () {
      const start = DateTime.fromISO('2015-03-24 19:54:12-04:00')
      const end = DateTime.fromISO('2015-03-31 19:54:12-04:00')
      const startAsString = start.toFormat('yyyy-MM-dd HH:mm:ss.SSS')
      const endAsString = end.toFormat('yyyy-MM-dd HH:mm:ss.SSS')

      const search = Search.forPosts({
        limit: 5,
        offset: 7,
        users: [42, 41],
        groupIds: [9, 12],
        follower: 37,
        term: 'milk toast',
        type: 'request',
        start_time: start.toDate(),
        end_time: end.toDate(),
        sort: 'posts.updated_at'
      })

      expectEqualQuery(search, `select posts.*, count(*) over () as total, "groups_posts"."pinned"
        from "posts"
        inner join "posts_users" as "post_followers" on "post_followers"."post_id" = "posts"."id"
        inner join "groups_posts" on "groups_posts"."post_id" = "posts"."id"
        where "posts"."active" = true
        and "posts"."user_id" in (42, 41)
        and "post_followers"."active" = true
        and "post_followers"."following" = true
        and "post_followers"."user_id" = 37
        and (posts.user_id != 37 or posts.user_id is null)
        and ((posts.created_at between '${startAsString}' and '${endAsString}')
          or (posts.updated_at between '${startAsString}' and '${endAsString}'))
        and "posts"."type" = 'request'
        and (((to_tsvector('english', posts.name) @@ to_tsquery('milk:* & toast:*'))
        or (to_tsvector('english', posts.description) @@ to_tsquery('milk:* & toast:*'))))
        and "groups_posts"."group_id" in (9, 12)
        and "parent_post_id" is null
        group by "posts"."id", "groups_posts"."post_id", "groups_posts"."pinned"
        order by "posts"."updated_at" desc
        limit 5
        offset 7`)
    })

    it('includes stream post types without notices by default', () => {
      const query = Search.forPosts({ groups: 9 }).query().toString()
      expect(query).to.contain('"posts"."type" in (\'discussion\', \'request\', \'offer\', \'project\', \'proposal\', \'event\', \'live_room\', \'resource\')')
    })

    it('includes stream post types without notices when type is "all"', () => {
      const query = Search.forPosts({ groups: 9, type: 'all' }).query().toString()
      expect(query).to.contain('"posts"."type" in (\'discussion\', \'request\', \'offer\', \'project\', \'proposal\', \'event\', \'live_room\', \'resource\')')
    })

    it('includes stream post types and notices when type is "all+notices"', () => {
      const query = Search.forPosts({ groups: 9, type: 'all+notices' }).query().toString()
      expect(query).to.contain('"posts"."type" in (\'discussion\', \'request\', \'offer\', \'project\', \'proposal\', \'event\', \'live_room\', \'resource\', \'chat_activity\')')
    })

    it('keeps Axolotl notice posts in multi-group streams', () => {
      const query = Search.forPosts({ groupIds: [9, 12] }).query().toString()
      expect(query).to.contain(`"posts"."user_id" != '${User.AXOLOTL_ID}'`)
      expect(query).to.contain("'chat_activity'")
    })

    it('accepts an option to change the name of the total column', () => {
      const query = Search.forPosts({totalColumnName: 'wowee'}).query().toString()
      expect(query).to.contain('count(*) over () as wowee')
    })

    describe('with mentionsOf', () => {
      // What the web's My Mentions view asks for
      const types = ['chat', 'discussion', 'request', 'offer', 'project', 'proposal', 'event', 'resource', 'task']
      let author, reader, other, group, otherGroup

      const mentionTag = user => `<span class="mention" data-type="mention" data-id="${user.id}" data-label="person">person</span>`

      async function addPost (attrs, inGroup = group) {
        const post = await factories.post({ user_id: author.id, type: 'discussion', ...attrs }).save()
        await inGroup.posts().attach(post)
        await post.createActivities()
        return post
      }

      async function addComment (post, attrs) {
        const comment = await factories.comment({ post_id: post.id, user_id: author.id, ...attrs }).save()
        await comment.createActivities()
        return comment
      }

      // The posts query as the API runs it: the search plus the filter for what the viewer can see
      const search = async opts => {
        const relation = Search.forPosts({ mentionsOf: [reader.id], types, sort: 'created', limit: 20, ...opts })
        const posts = await postFilter(reader.id, false)(relation).fetchAll()
        return { ids: posts.map(p => p.id), total: posts.length ? Number(posts.first().get('total')) : 0 }
      }

      beforeEach(async () => {
        author = await factories.user().save()
        reader = await factories.user().save()
        other = await factories.user().save()
        group = await factories.group().save()
        otherGroup = await factories.group().save()
        await Promise.all([author, reader, other].map(u => u.joinGroup(group)))
        await author.joinGroup(otherGroup)
      })

      it('finds mentions in posts, chat messages, tasks and comments, newest first', async () => {
        const at = minutes => new Date(Date.now() - minutes * 60000)
        const discussion = await addPost({ description: mentionTag(reader), created_at: at(4) })
        const commented = await addPost({ created_at: at(3) })
        await addComment(commented, { text: mentionTag(reader) })
        const task = await addPost({ type: 'task', description: mentionTag(reader), created_at: at(2) })
        const chat = await addPost({ type: 'chat', description: mentionTag(reader), created_at: at(1) })

        expect((await search()).ids).to.deep.equal([chat.id, task.id, commented.id, discussion.id])
      })

      it('leaves out posts and comments that mention someone else or nobody', async () => {
        await addPost({ description: mentionTag(other) })
        const post = await addPost({ type: 'chat', description: 'hello' })
        await addComment(post, { text: mentionTag(other) })

        expect((await search()).ids).to.deep.equal([])
      })

      it('lists and counts a post once however many times it mentions the person', async () => {
        const post = await addPost({ description: mentionTag(reader) })
        await addComment(post, { text: mentionTag(reader) })
        await addComment(post, { text: mentionTag(reader) })

        expect(await search()).to.deep.equal({ ids: [post.id], total: 1 })
      })

      it('leaves out a post whose only mention was in a deleted comment', async () => {
        const post = await addPost({})
        await addComment(post, { text: mentionTag(reader), active: false })

        expect((await search()).ids).to.deep.equal([])
      })

      it('leaves out posts in groups the person is not in', async () => {
        const hidden = await addPost({ type: 'chat', description: mentionTag(reader) }, otherGroup)
        const activities = await Activity.where({ post_id: hidden.id, reader_id: reader.id }).fetchAll()
        expect(activities.length).to.equal(1)

        expect((await search()).ids).to.deep.equal([])
      })
    })
  })

  describe('.forGroups', function () {
    it('produces the expected SQL for a complex query', function () {
      const search = Search.forGroups({
        limit: 10,
        offset: 20,
        term: 'milk toast',
        sort: 'name'
      })

      expectEqualQuery(search, `select groups.*, count(*) over () as total
        from "groups"
        where ("groups"."type" is null or "groups"."type" <> 'space')
        and (((to_tsvector('english', groups.name) @@ to_tsquery('milk:* & toast:*'))
        or (to_tsvector('english', groups.description) @@ to_tsquery('milk:* & toast:*'))
        or (to_tsvector('english', groups.location) @@ to_tsquery('milk:* & toast:*'))))
        order by "name" asc
        limit 10
        offset 20`)
    })

    it('includes spaces when parentSlugs is given', () => {
      const query = Search.forGroups({
        limit: 10,
        parentSlugs: ['house']
      }).query().toString()
      expect(query).to.contain('"groups"."type" = \'space\'')
      expect(query).to.contain('"groups"."parent_id"')
      expect(query).to.not.match(/"groups"\."type" is null or "groups"\."type" <> 'space'/)
    })

    it('includes spaces when groupType is space', () => {
      const query = Search.forGroups({
        limit: 10,
        groupType: 'space'
      }).query().toString()
      expect(query).to.contain('"groups"."type" = \'space\'')
      expect(query).to.not.match(/"groups"\."type" is null or "groups"\."type" <> 'space'/)
    })

    it('includes spaces when fetching explicit groupIds', () => {
      const query = Search.forGroups({
        limit: 10,
        groupIds: ['1', '2']
      }).query().toString()
      expect(query).to.contain('"groups"."id" in')
      expect(query).to.not.match(/"groups"\."type" is null or "groups"\."type" <> 'space'/)
    })

    it('includes nearest if nearCoord is passed in', () => {
      const query = Search.forGroups({
        limit: 10,
        offset: 20,
        term: 'milk toast',
        sort: 'nearest',
        nearCoord: {lat: 45, lng: 45}
      }).query().toString()
      expect(query).to.contain('SELECT groups.id, ST_Distance(t.x, locations.center) AS nearest')
    })

    it('includes group membership count if sorting by size', () => {
      const query = Search.forGroups({
        limit: 10,
        offset: 20,
        term: 'milk toast',
        sort: 'size',
      }).query().toString()
      expect(query).to.contain('SELECT group_id, COUNT(group_id) as size from group_memberships GROUP BY group_id')
    })

    describe('with farmQuery', () => {
      let farm, otherFarm

      before(async () => {
        const extension = await Extension.find('farm-onboarding') || await new Extension({ type: 'farm-onboarding' }).save()
        farm = await factories.group({ name: 'Veggie Farm' }).save()
        otherFarm = await factories.group({ name: 'Dairy Farm' }).save()
        await new GroupExtension({ group_id: farm.id, extension_id: extension.id, data: { types: ['vegetable_farm'], certifications_current_detail: ['organic'] } }).save()
        await new GroupExtension({ group_id: otherFarm.id, extension_id: extension.id, data: { types: ['dairy_farm'] } }).save()
      })

      const search = farmQuery => Search.forGroups({
        groupIds: [farm.id, otherFarm.id],
        limit: 10,
        farmQuery: { farmType: '', productCategories: '', certOrManagementPlan: '', ...farmQuery }
      }).fetchAll()

      it('filters by farm type', async () => {
        const groups = await search({ farmType: 'vegetable_farm' })
        expect(groups.map(g => g.id)).to.deep.equal([farm.id])
      })

      it('filters by certification or management plan', async () => {
        const groups = await search({ certOrManagementPlan: 'organic' })
        expect(groups.map(g => g.id)).to.deep.equal([farm.id])
      })

      it('treats SQL in farmQuery values as data', async () => {
        const injection = 'nomatch"]}\' OR 1=1 OR \'x\'=\'x'
        expect((await search({ farmType: injection })).length).to.equal(0)
        expect((await search({ productCategories: injection })).length).to.equal(0)
        expect((await search({ certOrManagementPlan: injection })).length).to.equal(0)
      })
    })

    describe('sorted by recent activity', () => {
      let busy, lively, quiet, dormant

      before(async () => {
        const author = await factories.user().save()
        busy = await factories.group({ name: 'Zinnia Growers' }).save()
        lively = await factories.group({ name: 'Yarrow Circle' }).save()
        quiet = await factories.group({ name: 'Aster Friends' }).save()
        dormant = await factories.group({ name: 'Bramble Club' }).save()

        await addGroupPost(busy, author, 1)
        await addGroupPost(busy, author, 5)
        await addGroupPost(lively, author, 10)
        // Welcome posts, removed posts and posts before the window don't count
        await addGroupPost(lively, author, 0, { type: 'welcome' })
        await addGroupPost(quiet, author, 2, { active: false })
        await addGroupPost(dormant, author, RECENT_ACTIVITY_WINDOW_DAYS + 3)
        await addGroupPost(dormant, author, RECENT_ACTIVITY_WINDOW_DAYS + 30)
      })

      it('puts groups with the most posts in the window first, then the rest by name', async () => {
        const groups = await Search.forGroups({
          sort: 'recent',
          groupIds: [dormant.id, quiet.id, lively.id, busy.id],
          limit: 10
        }).fetchAll()
        expect(groups.map(g => g.get('name'))).to.deep.equal(['Zinnia Growers', 'Yarrow Circle', 'Aster Friends', 'Bramble Club'])
      })

      it('counts posts only inside the window', () => {
        const query = Search.forGroups({ limit: 10, sort: 'recent' }).query().toString()
        expect(query).to.contain(`make_interval(days => ${RECENT_ACTIVITY_WINDOW_DAYS})`)
        expect(query).to.contain('left join "recent_activity"')
      })
    })
  })

  describe('.forUsers', () => {
    let cat, dog, catdog, house, mouse, mouseGroup

    before(() => {
      cat = new User({ name: 'Mister Cat', email: 'iam@cat.org', active: true })
      dog = new User({ name: 'Mister Dog', email: 'iam@dog.org', active: true })
      mouse = new User({ name: 'Mister Mouse', email: 'iam@mouse.org', active: true })
      catdog = new User({ name: 'Cat Dog', email: 'iam@catdog.org', active: true })
      house = new Group({ name: 'House', slug: 'House' })
      mouseGroup = new Group({ name: 'MouseGroup', slug: 'MouseGroup' })

      return setup.clearDb()
        .then(() => cat.save())
        .then(() => dog.save())
        .then(() => catdog.save())
        .then(() => mouse.save())
        .then(() => house.save())
        .then(() => mouseGroup.save())
        .then(() => cat.joinGroup(house))
        .then(() => mouse.joinGroup(mouseGroup))
        .then(() => FullTextSearch.dropView().catch(err => {})) // eslint-disable-line n/handle-callback-err
        .then(() => FullTextSearch.createView())
    })

    function userSearchTests (key) {
      it('finds members based on name', () => {
        return Search.forUsers({[key]: 'mister'}).fetchAll().then(users => {
          expect(users.length).to.equal(3)
        })
      })

      it('doesn\'t find members by letters in the middle or end of their name', () => {
        return Search.forUsers({[key]: 'ister'}).fetchAll().then(users => {
          expect(users.length).to.equal(0)
        })
      })

      it('finds members by the beginning letters of their first or last name', () => {
        return Search.forUsers({[key]: 'Cat'}).fetchAll().then(users => {
          expect(users.length).to.equal(2)
        })
      })
    }

    describe('for autocomplete', () => {
      userSearchTests('autocomplete')
    })

    describe('with a term', () => {
      userSearchTests('term')
    })

    describe('for a group', () => {
      it('finds members', () => {
        return Search.forUsers({term: 'mister', groups: [house.id]}).fetchAll()
          .then(users => {
            expect(users.length).to.equal(1)
            expect(users.first().get('name')).to.equal('Mister Cat')
          })
      })

      it('sorts members with no name last, in either name order', async () => {
        const sortGroup = await new Group({ name: 'SortGroup', slug: 'sort-group' }).save()
        const named = ['Bea', 'alex', 'Cy']
        const blank = [null, '', '   ']
        for (const [i, name] of [...named, ...blank].entries()) {
          const user = await new User({ name, email: `sort${i}@example.org`, active: true }).save()
          await user.joinGroup(sortGroup)
        }

        const names = async order => (await Search.forUsers({ groups: [sortGroup.id], sort: 'name', order }).fetchAll())
          .map(u => u.get('name'))

        const asc = await names('asc')
        expect(asc.slice(0, 3)).to.deep.equal(['alex', 'Bea', 'Cy'])
        expect(asc.slice(3)).to.have.members(blank)

        const desc = await names('desc')
        expect(desc.slice(0, 3)).to.deep.equal(['Cy', 'Bea', 'alex'])
        expect(desc.slice(3)).to.have.members(blank)
      })

      it('excludes inactive members', async () => {
        await cat.leaveGroup(house)
        const users = await Search.forUsers({
          term: 'mister', groups: [house.id]
        }).fetchAll()
        expect(users.length).to.equal(0)
      })
    })

    it('omits active members of an excluded group and returns a non-member', async () => {
      const users = await Search.forUsers({
        term: 'mister',
        excludeGroupId: mouseGroup.id
      }).fetchAll()
      const names = users.map(user => user.get('name'))
      expect(names).to.include('Mister Dog')
      expect(names).to.not.include('Mister Mouse')
    })
  })
})
