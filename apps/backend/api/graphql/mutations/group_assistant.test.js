/* eslint-disable no-unused-expressions */
/* global Group, GroupMembership, HyloProSubscription, Queue, bookshelf */
import { GROUP_ASSISTANT_AGREEMENT, GROUP_ASSISTANT_AGREEMENT_EARLIER_DESCRIPTIONS, GROUP_ASSISTANT_PRO_FEATURE } from '@hylo/shared'
import factories from '../../../test/setup/factories'
import { askGroupAssistant as startAsking, askGroupQuestion as startQuestion, assistantForMember, groupAssistant, markGroupAssistantDraftPosted, runAssistantTurn, runChatSummary, runGroupQuestion, saveGroupAssistantVoiceNote, setGroupAssistantConsent, summarizeGroupChat as startSummary, updateGroupAssistantSettings, updateGroupAssistantVoice } from './group_assistant'
import { getAiJob, runAiJob, startAiJob } from '../../../lib/aiJobs'
import { fetchAssistantContent, fetchAssistantMembers, formatAssistantContent, memberAliases, summarizeAssistantMembers } from '../../../lib/groupAssistantContent'
import { assistantTurn, formatThreadForModel, memberAnswer } from '../../../lib/groupAssistant'
import { addAssistantAgreement, assistantAgreementRowId, assistantConsentFor, consentingMemberIds, groupAssistantAgreementId, setAssistantConsent } from '../../../lib/groupAssistantConsent'
import makeModels from '../makeModels'

// Asking returns the steward's message and a pending answer, and a job the worker runs. This asks,
// runs the job as the worker would (with the model and anything else in deps replaced), and gives
// back what the steward ends up with: { messages: [theirs, the answer], usage, job }. A failed
// answer rejects with the job's message.
const queued = []
const startJob = input => startAiJob(input, { enqueue: async data => { queued.push(data) } })
async function askGroupAssistant (args, deps = {}) {
  const started = await startAsking(args, { ...deps, startJob })
  expect(started.messages.map(m => [m.authorType, m.status])).to.deep.equal([['steward', undefined], ['axl', 'pending']])
  const data = queued.find(item => item.jobId === started.job.id)
  await runAiJob(data, { handlers: { groupAssistantTurn: (input, context) => runAssistantTurn(input, context, deps) } })
  const job = await getAiJob({ userId: args.userId, id: started.job.id })
  if (job.status === 'failed') throw new Error(job.error)
  return { messages: [started.messages[0], job.result.message], usage: job.result.usage, job }
}

// A member's summary or question is written in a job too. These start it, run it as the worker
// would and give back its result, or reject with its error (and error code) if it failed.
async function runMemberJob (start, run, kind, args, deps) {
  const started = await start(args, { ...deps, startJob })
  expect(started).to.include({ kind, status: 'pending' })
  const data = queued.find(item => item.jobId === started.id)
  await runAiJob(data, { handlers: { [kind]: (input, context) => run(input, context, deps) } })
  const job = await getAiJob({ userId: args.userId, id: started.id })
  if (job.status === 'failed') throw Object.assign(new Error(job.error), { extensions: { code: job.errorCode } })
  return job.result
}
const summarizeGroupChat = (args, deps = {}) => runMemberJob(startSummary, runChatSummary, 'memberChatSummary', args, deps)
const askGroupQuestion = (args, deps = {}) => runMemberJob(startQuestion, runGroupQuestion, 'memberQuestion', args, deps)

describe('group assistant', () => {
  let steward, member, group, space, otherSpace, otherGroup, postInGroup, postInSpace, postInOtherSpace, postElsewhere, directMessage

  const grantPro = (attrs = {}) => HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active', ...attrs }).save()
  const removePro = () => bookshelf.knex('hylo_pro_subscriptions').where('group_id', group.id).del()
  const clearSettings = () => bookshelf.knex('groups').where('id', group.id).update({ settings: JSON.stringify({}) })
  const turnOn = readableGroupIds => updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { enabled: true, readableGroupIds } })
  const deps = (answer, seen = {}) => ({
    isConfigured: () => true,
    withinLimit: async () => true,
    assistantTurn: async request => { seen.request = request; return typeof answer === 'function' ? answer(request) : answer }
  })

  const makePost = async (name, groups, extra = {}) => {
    const post = await factories.post({ name, description: `<p>Body of ${name}</p>`, type: 'discussion', user_id: member.id, ...extra }).save()
    for (const g of groups) await bookshelf.knex('groups_posts').insert({ post_id: post.id, group_id: g.id })
    return post
  }

  before(async () => {
    steward = await factories.user({ name: 'Maria Steward' }).save()
    member = await factories.user({ name: 'Ned Member' }).save()
    group = await factories.group({ name: 'Regen Studio' }).save()
    otherGroup = await factories.group().save()
    space = await factories.group({ name: 'Discussion', type: 'space', parent_id: group.id }).save()
    otherSpace = await factories.group({ name: 'Private circle', type: 'space', parent_id: group.id }).save()
    await steward.joinGroup(group, { assignAdministrator: true })
    await member.joinGroup(group)

    postInGroup = await makePost('Seed swap question', [group])
    postInSpace = await makePost('Tool library hours', [space])
    postInOtherSpace = await makePost('Circle notes', [otherSpace])
    postElsewhere = await makePost('Other group post', [otherGroup])
    directMessage = await makePost('', [], { type: 'thread', description: 'a private message' })
    await factories.comment({ post_id: postInSpace.id, user_id: member.id, text: '<p>Open on Saturdays</p>' }).save()
    await factories.comment({ post_id: postInOtherSpace.id, user_id: member.id, text: '<p>secret reply</p>' }).save()
    // Both have agreed to share with the assistant (the consent tests below change this).
    // Answers can only be given while the group is entitled to the assistant
    await grantPro()
    await addAssistantAgreement(group)
    await setAssistantConsent(member.id, group.id, true)
    await setAssistantConsent(steward.id, group.id, true)
  })

  beforeEach(async () => {
    await removePro()
    await grantPro()
    await clearSettings()
    await bookshelf.knex('group_assistant_messages').where('group_id', group.id).del()
    // Turning the assistant off in a test takes its agreement away; put it back (answers are kept)
    await addAssistantAgreement(group)
  })

  describe('who can use it', () => {
    it('is for stewards only, on every call', async () => {
      await expect(groupAssistant({ userId: member.id, groupId: group.id })).to.be.rejectedWith(/Only stewards/)
      await expect(updateGroupAssistantSettings({ userId: member.id, groupId: group.id, settings: { enabled: true } })).to.be.rejectedWith(/Only stewards/)
      await expect(askGroupAssistant({ userId: member.id, groupId: group.id, text: 'hi' }, deps({ text: 'x', parts: [] }))).to.be.rejectedWith(/Only stewards/)
    })

    it('needs Hylo Pro to turn on or to ask, but not to turn off', async () => {
      await removePro()
      await expect(turnOn([group.id])).to.be.rejectedWith(/Hylo Pro/)
      await expect(askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'hi' }, deps({ text: 'x', parts: [] }))).to.be.rejectedWith(/Hylo Pro/)
      const off = await updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { enabled: false } })
      expect(off.hasPro).to.be.false
      expect(off.settings.enabled).to.be.false
    })

    it('needs the groupAssistant feature, not just any Hylo Pro (Q-82)', async () => {
      await removePro()
      await grantPro({ features: JSON.stringify({ groupAssistant: false }) })
      await expect(turnOn([group.id])).to.be.rejectedWith(/plan doesn't include the Group Assistant/)
      await expect(askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'hi' }, deps({ text: 'x', parts: [] }))).to.be.rejectedWith(/doesn't include the Group Assistant/)
      const state = await groupAssistant({ userId: steward.id, groupId: group.id })
      expect(state.hasPro).to.be.true
      expect(state.hasFeature).to.be.false
    })

    it('is off until a steward turns it on', async () => {
      const state = await groupAssistant({ userId: steward.id, groupId: group.id })
      expect(state.settings.enabled).to.be.false
      expect(state.settings.readableGroupIds).to.deep.equal([])
      expect(state.spaces.map(s => s.name)).to.deep.equal(['Regen Studio', 'Discussion', 'Private circle'])
      expect(state.stewards.map(s => s.name)).to.deep.equal(['Maria Steward'])
      await expect(askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'hi' }, deps({ text: 'x', parts: [] }))).to.be.rejectedWith(/turned off/)
    })
  })

  describe('settings', () => {
    it('saves only the assistant key and keeps other settings', async () => {
      await bookshelf.knex('groups').where('id', group.id).update({ settings: JSON.stringify({ theme: { radius: 4 } }) })
      const saved = await turnOn([group.id, space.id])
      expect(saved.settings.enabled).to.be.true
      expect(saved.settings.readableGroupIds).to.deep.equal([String(group.id), String(space.id)])
      const fresh = await Group.find(group.id)
      expect(fresh.get('settings').theme).to.deep.equal({ radius: 4 })
      expect(fresh.get('settings').assistant.updatedBy).to.equal(String(steward.id))
    })

    it('refuses spaces that are not this group or its own spaces', async () => {
      await expect(turnOn([otherGroup.id])).to.be.rejectedWith(/only read this group and its own spaces/)
      await expect(updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { followUps: 'yes' } })).to.be.rejectedWith(/Invalid assistant settings/)
    })
  })

  describe('what it reads', () => {
    it('selects only posts and replies in the chosen spaces', async () => {
      const content = await fetchAssistantContent({ group: await Group.find(group.id), readableGroupIds: [String(group.id), String(space.id)] })
      expect(content.posts.map(p => p.title).sort()).to.deep.equal(['Seed swap question', 'Tool library hours'])
      const text = formatAssistantContent(content)
      expect(text).to.contain('Open on Saturdays')
      expect(text).not.to.contain('Circle notes')
      expect(text).not.to.contain('secret reply')
      expect(text).not.to.contain('Other group post')
      expect(text).not.to.contain('a private message')
      expect(content.postsRead).to.equal(3)
    })

    it('reads nothing when no space is chosen, and never another group even if listed', async () => {
      const g = await Group.find(group.id)
      expect((await fetchAssistantContent({ group: g, readableGroupIds: [] })).posts).to.deep.equal([])
      const sneaky = await fetchAssistantContent({ group: g, readableGroupIds: [String(otherGroup.id)] })
      expect(sneaky.spaces).to.deep.equal([])
      expect(sneaky.posts).to.deep.equal([])
      expect(directMessage.id).to.exist
      expect(postElsewhere.id).to.exist
    })

    it('is given members only when the stewards allow it', async () => {
      await turnOn([group.id])
      const seen = {}
      await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'Who is new?' }, deps({ text: 'x', parts: [] }, seen))
      expect(seen.request.contentSummary).to.contain('you are not given the member list')
      expect(seen.request.contentSummary).not.to.contain('Members in total')

      await updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { readMembers: true } })
      await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'Who is new?' }, deps({ text: 'x', parts: [] }, seen))
      expect(seen.request.contentSummary).to.contain('Members in total: 2')
      // Listed by alias, never by name
      expect(seen.request.contentSummary).to.match(/Member \d+: joined/)
      expect(seen.request.contentSummary).not.to.contain('Ned Member')
      expect(seen.request.contentSummary).not.to.contain('Maria Steward')
    })

    it('counts members by how long they have been here and when they last posted or replied', async () => {
      const now = new Date('2026-06-15T12:00:00Z')
      const day = n => new Date(now.getTime() - n * 86400000)
      const members = summarizeAssistantMembers([
        { name: 'New and silent', joinedAt: day(5), lastActiveAt: null },
        { name: 'New and posting', joinedAt: day(40), lastActiveAt: day(2) },
        { name: 'Just three months', joinedAt: day(100), lastActiveAt: day(20) },
        { name: 'Old and quiet', joinedAt: day(400), lastActiveAt: day(200) },
        { name: 'Old and silent', joinedAt: day(200), lastActiveAt: null },
        { name: 'No join date', joinedAt: null, lastActiveAt: day(1) }
      ], now)
      expect(members.total).to.equal(6)
      expect(members.joinDateUnknown).to.equal(1)
      expect(members.tenure).to.deep.equal({ lastMonth: 1, atLeast3Months: 3, atLeast6Months: 2, atLeast12Months: 1 })
      expect(members.activity).to.include({ last30Days: 3, last90Days: 3, never: 2 })
      expect(members.newest.members.map(m => m.name)).to.deep.equal(['New and silent', 'New and posting'])
      expect(members.reachedThreeMonths.members.map(m => m.name)).to.deep.equal(['Just three months'])
      expect(members.goneQuiet.members.map(m => m.name)).to.deep.equal(['Old and quiet'])
      expect(members.neverPosted.members.map(m => m.name)).to.deep.equal(['Old and silent'])
    })

    it('finds when a member last posted or replied, in the group and its spaces only', async () => {
      const members = await fetchAssistantMembers({ group: await Group.find(group.id) })
      expect(members.total).to.equal(2)
      // Ned posted in the group and its spaces; Maria never has
      expect(members.activity.never).to.equal(1)
      expect(members.newest.members.find(m => m.name === 'Ned Member').lastActiveDaysAgo).to.equal(0)
      expect(members.newest.members.find(m => m.name === 'Maria Steward').lastActiveDaysAgo).to.be.null
    })

    it('names only part of a long list and says how many it is drawn from', async () => {
      const now = new Date()
      const rows = Array.from({ length: 200 }, (_, i) => ({ name: `Member ${i}`, joinedAt: new Date(now.getTime() - (i + 1) * 3600000), lastActiveAt: null }))
      const members = summarizeAssistantMembers(rows, now)
      expect(members.newest.of).to.equal(200)
      expect(members.newest.members).to.have.length(80)
      expect(formatAssistantContent({ about: {}, agreements: [], spaces: [], posts: [], members })).to.contain('200, of whom the first 80 are named here')
    })
  })

  describe('the thread', () => {
    it('stores the steward message and the answer, and gives the model only chosen content', async () => {
      await turnOn([space.id])
      const seen = {}
      const result = await askGroupAssistant({ userId: steward.id, groupId: group.id, text: ' What needs me? ' }, deps(request => ({
        text: 'One post has a reply waiting.',
        parts: [
          { type: 'quotedPost', postId: String(postInSpace.id) },
          { type: 'quotedPost', postId: String(postInOtherSpace.id) },
          { type: 'draft', text: 'Thanks, we will add Sundays.', replyToPostId: String(postInSpace.id) },
          { type: 'draft', text: 'Hello', title: 'Hi', groupId: String(otherSpace.id) }
        ],
        usage: { estimatedCostUsd: 0.01 }
      }), seen))

      expect(seen.request.allowedPostIds).to.deep.equal([String(postInSpace.id)])
      expect(seen.request.allowedGroupIds).to.deep.equal([String(space.id)])
      expect(seen.request.contentSummary).to.contain('Tool library hours')
      expect(seen.request.contentSummary).not.to.contain('Seed swap question')
      // The steward asking is named by an alias too
      expect(seen.request.steward).to.match(/^Member \d+$/)
      expect(seen.request.contentSummary).not.to.contain('Ned Member')

      const [asked, answered] = result.messages
      expect(asked.authorType).to.equal('steward')
      expect(asked.text).to.equal('What needs me?')
      expect(asked.author.name).to.equal('Maria Steward')
      expect(answered.authorType).to.equal('axl')
      expect(answered.author).to.be.null
      // The parts pointing at a space that was not chosen are gone
      expect(answered.parts.map(p => p.type)).to.deep.equal(['quotedPost', 'draft'])
      expect(answered.parts[0]).to.include({ postId: String(postInSpace.id), author: 'Ned Member', space: 'Discussion', title: 'Tool library hours' })
      expect(answered.parts[1]).to.include({ replyToPostId: String(postInSpace.id), replyToTitle: 'Tool library hours' })
      expect(result.usage.estimatedCostUsd).to.equal(0.01)
      expect(answered.postRefs).to.deep.equal([])

      const state = await groupAssistant({ userId: steward.id, groupId: group.id })
      expect(state.messages.map(m => m.authorType)).to.deep.equal(['steward', 'axl'])

      // The next turn is given the thread so far
      await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'Thanks' }, deps({ text: 'Any time.', parts: [] }, seen))
      expect(seen.request.thread.map(m => m.authorType)).to.deep.equal(['steward', 'axl'])
    })

    it('keeps each steward\'s "How I write" note to them, and gives it to the model only for their own turn', async () => {
      const second = await factories.user({ name: 'Sam Second' }).save()
      await second.joinGroup(group, { assignAdministrator: true })
      await turnOn([space.id])
      await bookshelf.knex('group_memberships').where({ user_id: steward.id, group_id: group.id })
        .update({ settings: JSON.stringify({ sendEmail: true }) })

      await expect(updateGroupAssistantVoice({ userId: member.id, groupId: group.id, text: 'x' })).to.be.rejectedWith(/Only stewards/)
      await expect(updateGroupAssistantVoice({ userId: steward.id, groupId: group.id, text: 'x'.repeat(1001) })).to.be.rejectedWith(/up to 1000/)
      expect(await updateGroupAssistantVoice({ userId: steward.id, groupId: group.id, text: '  Short and warm. No exclamation marks.  ' }))
        .to.deep.equal({ myVoice: 'Short and warm. No exclamation marks.' })

      // Theirs alone, and their other membership settings are untouched
      expect((await groupAssistant({ userId: steward.id, groupId: group.id })).myVoice).to.equal('Short and warm. No exclamation marks.')
      expect((await groupAssistant({ userId: second.id, groupId: group.id })).myVoice).to.equal('')
      const stored = await bookshelf.knex('group_memberships').where({ user_id: steward.id, group_id: group.id }).first('settings')
      expect(stored.settings.sendEmail).to.equal(true)

      const seen = {}
      await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'Draft a welcome' }, deps({ text: 'Here.', parts: [] }, seen))
      expect(seen.request.voice).to.equal('Short and warm. No exclamation marks.')
      await askGroupAssistant({ userId: second.id, groupId: group.id, text: 'Draft a welcome' }, deps({ text: 'Here.', parts: [] }, seen))
      expect(seen.request.voice).to.equal('')
      // The note never goes into the shared thread
      expect(JSON.stringify(seen.request.thread)).not.to.contain('exclamation')

      expect(await updateGroupAssistantVoice({ userId: steward.id, groupId: group.id, text: '' })).to.deep.equal({ myVoice: '' })
    })

    it('offers a note change only to the steward who asked, and saves it only when they do', async () => {
      const second = await factories.user({ name: 'Sam Second' }).save()
      await second.joinGroup(group, { assignAdministrator: true })
      await turnOn([space.id])
      const seen = {}
      const { messages } = await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'Write shorter from now on' }, deps({
        text: 'Here is your note with that added. Save it if it looks right.',
        parts: [
          { type: 'voiceNote', text: 'Short. No exclamation marks.' },
          { type: 'bullets', items: ['One thing'] }
        ]
      }, seen))
      const messageId = messages[1].id
      expect(messages[1].parts[0]).to.deep.equal({ type: 'voiceNote', text: 'Short. No exclamation marks.', forUserId: String(steward.id), forName: 'Maria Steward' })
      // Nothing is saved by the offer itself
      expect((await groupAssistant({ userId: steward.id, groupId: group.id })).myVoice).to.equal('')

      // Another steward sees an empty placeholder in its place, and cannot save it
      const others = await groupAssistant({ userId: second.id, groupId: group.id })
      expect(others.messages[1].parts).to.deep.equal([{ type: 'voiceNote', hidden: true }, { type: 'bullets', items: ['One thing'] }])
      await expect(saveGroupAssistantVoiceNote({ userId: second.id, messageId, partIndex: 0 })).to.be.rejectedWith(/another steward/)
      await expect(saveGroupAssistantVoiceNote({ userId: member.id, messageId, partIndex: 0 })).to.be.rejectedWith(/Only stewards/)
      await expect(saveGroupAssistantVoiceNote({ userId: steward.id, messageId, partIndex: 1 })).to.be.rejectedWith(/no note/)
      await expect(saveGroupAssistantVoiceNote({ userId: steward.id, messageId, partIndex: 0, text: 'x'.repeat(1001) })).to.be.rejectedWith(/up to 1000/)

      // Saved as the steward edited it
      const saved = await saveGroupAssistantVoiceNote({ userId: steward.id, messageId, partIndex: 0, text: ' Short. No exclamation marks. First names. ' })
      expect(saved.myVoice).to.equal('Short. No exclamation marks. First names.')
      expect(saved.message.parts[0].text).to.equal('Short. No exclamation marks. First names.')
      expect(saved.message.parts[0].saved.at).to.be.a('string')
      expect((await groupAssistant({ userId: steward.id, groupId: group.id })).myVoice).to.equal('Short. No exclamation marks. First names.')
      expect((await groupAssistant({ userId: second.id, groupId: group.id })).myVoice).to.equal('')
      await expect(saveGroupAssistantVoiceNote({ userId: steward.id, messageId, partIndex: 0 })).to.be.rejectedWith(/already saved/)

      // On the other steward's next turn the model is told an offer was made, not what the note says
      await askGroupAssistant({ userId: second.id, groupId: group.id, text: 'Anything open?' }, deps({ text: 'No.', parts: [] }, seen))
      const history = formatThreadForModel(seen.request.thread)
      expect(history).to.match(/\[offered Member \d+ a change to their "How I write" note, which they saved\]/)
      expect(history).not.to.contain('Maria')
      expect(history).not.to.contain('exclamation')
      await updateGroupAssistantVoice({ userId: steward.id, groupId: group.id, text: '' })
    })

    it('says which post ids Axl named are real posts it may read, so only those are linked', async () => {
      await turnOn([space.id])
      const named = `See #${postInSpace.id} and #${postInOtherSpace.id}, also #${postElsewhere.id} and #999999999.`
      const { messages } = await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'What is open?' }, deps({
        text: named,
        parts: [{ type: 'bullets', items: [`Tool hours (#${postInSpace.id}) has a reply`, `DM #${directMessage.id}`] }]
      }))
      expect(messages[0].postRefs).to.be.undefined
      expect(messages[1].postRefs).to.deep.equal([String(postInSpace.id)])

      // Reading the thread again follows the current list of spaces
      await turnOn([space.id, otherSpace.id])
      const wider = await groupAssistant({ userId: steward.id, groupId: group.id })
      expect(wider.messages[1].postRefs.sort()).to.deep.equal([String(postInSpace.id), String(postInOtherSpace.id)].sort())
      await turnOn([])
      const none = await groupAssistant({ userId: steward.id, groupId: group.id })
      expect(none.messages[1].postRefs).to.deep.equal([])
    })

    it('meters the tokens of each answer, and stops asking once the group has none left', async () => {
      await bookshelf.knex('usage_totals').where('group_id', group.id).del()
      await bookshelf.knex('usage_events').where('group_id', group.id).del()
      await turnOn([space.id])
      const usage = { model: 'm', inputTokens: 900, outputTokens: 100, estimatedCostUsd: 0.02 }
      await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'Hello' }, deps({ text: 'Hi.', parts: [], usage }))
      const [event] = await bookshelf.knex('usage_events').where('group_id', group.id)
      expect(event).to.include({ meter: 'ai_tokens', feature: 'group_assistant', user_id: String(steward.id) })
      expect(Number(event.quantity)).to.equal(1000)

      process.env.USAGE_ALLOWANCE_AI_TOKENS = '1000'
      try {
        const error = await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'Again' }, deps({ text: 'x', parts: [] })).catch(err => err)
        expect(error.extensions.code).to.equal('USAGE_LIMIT_REACHED')
        // Refused before the message was stored
        expect((await groupAssistant({ userId: steward.id, groupId: group.id })).messages).to.have.length(2)
      } finally {
        delete process.env.USAGE_ALLOWANCE_AI_TOKENS
      }
    })

    it('keeps the steward message when the answer fails, says why in the thread, and refuses empty or huge messages', async () => {
      await turnOn([space.id])
      const failing = { ...deps(null), assistantTurn: async () => { throw new Error('The model declined this request') } }
      await expect(askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'hello' }, failing)).to.be.rejectedWith(/Axl could not answer: The model declined this request/)
      const state = await groupAssistant({ userId: steward.id, groupId: group.id })
      expect(state.messages.map(m => [m.authorType, m.status, m.text])).to.deep.equal([
        ['steward', undefined, 'hello'],
        ['axl', 'failed', 'Axl could not answer: The model declined this request']
      ])
      // A failed answer is not given to the model with the thread next time
      const seen = {}
      await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'Again' }, deps({ text: 'Hi.', parts: [] }, seen))
      expect(seen.request.thread.map(m => [m.authorType, m.text])).to.deep.equal([['steward', 'hello']])
      await expect(askGroupAssistant({ userId: steward.id, groupId: group.id, text: '   ' }, deps({}))).to.be.rejectedWith(/Write a message/)
      await expect(askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'x'.repeat(4001) }, deps({}))).to.be.rejectedWith(/up to 4000/)
      await expect(askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'hi' }, { ...deps({}), withinLimit: async () => false })).to.be.rejectedWith(/a lot in the last hour/)
    })

    it('answers in the background: the message and a pending answer come back at once, for every steward to see', async () => {
      const second = await factories.user({ name: 'Sol Second' }).save()
      await second.joinGroup(group, { assignAdministrator: true })
      await turnOn([space.id])
      let called = false
      const started = await startAsking({ userId: steward.id, groupId: group.id, text: 'Anything?' }, { ...deps({ text: 'x', parts: [] }), assistantTurn: async () => { called = true }, startJob })
      expect(called).to.equal(false)
      expect(started.job).to.deep.include({ kind: 'groupAssistantTurn', status: 'pending' })
      expect(started.messages.map(m => [m.authorType, m.status, m.text])).to.deep.equal([['steward', undefined, 'Anything?'], ['axl', 'pending', '']])

      const seenBySecond = await groupAssistant({ userId: second.id, groupId: group.id })
      expect(seenBySecond.messages.map(m => [m.authorType, m.status])).to.deep.equal([['steward', undefined], ['axl', 'pending']])
      // Only the steward who asked can ask for the job
      expect(await getAiJob({ userId: second.id, id: started.job.id })).to.be.null

      const usage = { model: 'm', inputTokens: 40, outputTokens: 2 }
      await bookshelf.knex('usage_events').where('group_id', group.id).del()
      const data = queued.find(item => item.jobId === started.job.id)
      const handlers = { groupAssistantTurn: (input, context) => runAssistantTurn(input, context, deps({ text: 'All quiet.', parts: [], usage })) }
      await runAiJob(data, { handlers })
      await runAiJob(data, { handlers })
      const answered = await groupAssistant({ userId: second.id, groupId: group.id })
      expect(answered.messages.map(m => [m.authorType, m.status, m.text])).to.deep.equal([['steward', undefined, 'Anything?'], ['axl', undefined, 'All quiet.']])
      expect(answered.messages[1].id).to.equal(started.messages[1].id)
      const events = await bookshelf.knex('usage_events').where({ group_id: group.id, feature: 'group_assistant' })
      expect(events).to.have.length(1)
      expect(Number(events[0].quantity)).to.equal(42)
    })

    it('shows an answer whose job stopped as failed, and one that could not be started as failed', async () => {
      await turnOn([space.id])
      await bookshelf.knex('group_assistant_messages').insert({ group_id: group.id, author_type: 'axl:pending', text: '', created_at: new Date(Date.now() - 11 * 60 * 1000) })
      const state = await groupAssistant({ userId: steward.id, groupId: group.id })
      expect(state.messages.map(m => [m.authorType, m.status, m.text])).to.deep.equal([['axl', 'failed', '']])

      await bookshelf.knex('group_assistant_messages').where('group_id', group.id).del()
      await expect(startAsking({ userId: steward.id, groupId: group.id, text: 'hello' }, {
        ...deps({ text: 'x', parts: [] }),
        startJob: input => startAiJob(input, { enqueue: async () => { throw new Error('Redis is down') } })
      })).to.be.rejectedWith(/could not be started/)
      const after = await groupAssistant({ userId: steward.id, groupId: group.id })
      expect(after.messages.map(m => [m.authorType, m.status])).to.deep.equal([['steward', undefined], ['axl', 'failed']])
      expect(after.messages[1].text).to.match(/could not be started/)
    })

    it('marks a draft posted only for the reply the steward really made', async () => {
      await turnOn([space.id])
      const { messages } = await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'Draft a reply' }, deps({
        text: 'Here is a draft.',
        parts: [{ type: 'draft', text: 'Thanks, we will add Sundays.', replyToPostId: String(postInSpace.id) }]
      }))
      const messageId = messages[1].id
      // The steward is not in that space yet, so the draft says to join it first; once they are, it does not
      expect(messages[1].parts[0].needsJoin).to.deep.equal({ spaceId: String(space.id), name: 'Discussion' })
      await space.addMembers([steward.id])
      const joined = await groupAssistant({ userId: steward.id, groupId: group.id })
      expect(joined.messages[1].parts[0].needsJoin).to.be.undefined
      const wrongPlace = await factories.comment({ post_id: postInGroup.id, user_id: steward.id, text: 'x' }).save()
      const notMine = await factories.comment({ post_id: postInSpace.id, user_id: member.id, text: 'x' }).save()
      const mine = await factories.comment({ post_id: postInSpace.id, user_id: steward.id, text: 'Thanks, we will add Sundays.' }).save()

      await expect(markGroupAssistantDraftPosted({ userId: member.id, messageId, partIndex: 0, commentId: mine.id })).to.be.rejectedWith(/Only stewards/)
      await expect(markGroupAssistantDraftPosted({ userId: steward.id, messageId, partIndex: 0, commentId: wrongPlace.id })).to.be.rejectedWith(/not found on the post/)
      await expect(markGroupAssistantDraftPosted({ userId: steward.id, messageId, partIndex: 0, commentId: notMine.id })).to.be.rejectedWith(/not found on the post/)
      await expect(markGroupAssistantDraftPosted({ userId: steward.id, messageId, partIndex: 3, commentId: mine.id })).to.be.rejectedWith(/no draft/)

      const updated = await markGroupAssistantDraftPosted({ userId: steward.id, messageId, partIndex: 0, commentId: mine.id })
      expect(updated.parts[0].posted).to.include({ commentId: String(mine.id), byName: 'Maria Steward' })
      await expect(markGroupAssistantDraftPosted({ userId: steward.id, messageId, partIndex: 0, commentId: mine.id })).to.be.rejectedWith(/already posted/)
    })
  })

  describe("members' consent (Q-29, Q-31)", () => {
    let other
    const chosen = () => fetchAssistantContent({ group: Group.forge({ id: group.id, name: 'Regen Studio' }), readableGroupIds: [String(group.id)] })

    before(async () => {
      other = await factories.user({ name: 'Olive Other' }).save()
      await other.joinGroup(group)
      const post = await factories.post({ name: 'Olive private thoughts', description: '<p>mine</p>', type: 'discussion', user_id: other.id }).save()
      await bookshelf.knex('groups_posts').insert({ post_id: post.id, group_id: group.id })
      await factories.comment({ post_id: postInGroup.id, user_id: other.id, text: '<p>Olive reply</p>' }).save()
    })

    it('adds the agreement once when turned on, marks the agreements changed and tells the members', async () => {
      await updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { enabled: false } })
      expect(await groupAssistantAgreementId(group.id)).to.be.null
      const calls = []
      const original = Queue.classMethod
      Queue.classMethod = (...args) => { calls.push(args) }
      try {
        await turnOn([group.id])
        await turnOn([group.id, space.id])
      } finally {
        Queue.classMethod = original
      }
      expect(await groupAssistantAgreementId(group.id)).to.equal(await assistantAgreementRowId())
      expect(calls).to.deep.equal([['Group', 'notifyMembersOfAssistantAgreement', { groupId: group.id, actorId: steward.id }]])
      const fresh = await Group.find(group.id)
      expect(fresh.getSetting('agreements_last_updated_at')).to.be.a('string')
      // Answers given before are kept across off and on
      expect(await assistantConsentFor(member.id, group.id)).to.equal('accepted')
    })

    it('sends nothing of a member who has not answered or said no, and says how many are left out', async () => {
      expect(await assistantConsentFor(other.id, group.id)).to.equal('pending')
      const before = await chosen()
      let text = formatAssistantContent(before)
      expect(text).not.to.contain('Olive')
      expect(text).to.contain('Seed swap question')
      expect(text).to.match(/\d+ members? ha(s|ve) not agreed to share/)

      await setGroupAssistantConsent({ userId: other.id, groupId: group.id, accepted: true })
      const after = await chosen()
      text = formatAssistantContent(after)
      expect(text).to.contain('Olive private thoughts')
      expect(text).to.contain('Olive reply')
      expect(after.notSharing).to.equal(before.notSharing - 1)

      expect(await setGroupAssistantConsent({ userId: other.id, groupId: group.id, accepted: false })).to.deep.equal({ consent: 'declined' })
      const content = await fetchAssistantContent({ group: await Group.find(group.id), readableGroupIds: [String(group.id)], includeMembers: true })
      expect(formatAssistantContent(content)).not.to.contain('Olive')
      expect(content.members.total).to.equal(2)
    })

    it('names everyone by an alias for the model, whether they share or not, and by name for the stewards (A-10)', async () => {
      await setAssistantConsent(other.id, group.id, false)
      expect(await assistantConsentFor(member.id, group.id)).to.equal('accepted')
      await turnOn([group.id])
      const mention = person => `<a class="mention" data-type="mention" data-id="${person.id}" data-label="${person.get('name')}">${person.get('name')}</a>`
      const post = await makePost('Garden rota', [group], {
        description: `<p>${mention(other)} and ${mention(steward)} can water. Thanks olive  OTHER and ned MEMBER! Mail ned@example.org or see https://www.hylo.com/members/${member.id}</p>`
      })
      await factories.comment({ post_id: post.id, user_id: member.id, text: `<p>Ask ${mention(other)} first, then ${mention(member)}</p>` }).save()
      // The real model turn with a fake client, so the test sees exactly what would be sent to the model
      const client = {
        beta: {
          messages: {
            create: async request => {
              client.requests.push(request)
              return { stop_reason: 'end_turn', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'text', text: JSON.stringify(client.answer(request)) }] }
            }
          }
        },
        requests: []
      }
      const aliasIn = (text, pattern) => text.match(pattern)[1]
      const modelDeps = answer => ({ ...deps(null), assistantTurn: request => { client.answer = answer; return assistantTurn(request, { client }) } })
      const sent = () => JSON.stringify(client.requests[client.requests.length - 1])
      try {
        let olive, maria, ned
        const result = await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'Who waters? Is Olive Other around? I am Maria Steward.' }, modelDeps(request => {
          const prompt = request.messages[0].content
          olive = aliasIn(prompt, /Is (Member \d+) around/)
          maria = aliasIn(prompt, /New message from steward (Member \d+)/)
          ned = aliasIn(prompt, /Reply by (Member \d+)/)
          return { text: `${olive} and ${maria} can water, ${ned} offered.`, parts: [{ type: 'bullets', items: [`Thank ${ned}`] }, { type: 'draft', text: `Thanks ${olive}!`, title: '', groupId: '', replyToPostId: String(post.id) }] }
        }))

        // Nobody's name, mention, user id, email or profile link reaches the model, consenting or not
        const payload = sent()
        for (const name of [/olive/i, /maria/i, /ned member/i, /steward maria/i]) expect(payload).not.to.match(name)
        expect(payload).not.to.contain('ned@example.org')
        expect(payload).to.contain('[email address]')
        expect(payload).not.to.contain(`members/${member.id}`)
        expect(payload).not.to.contain('data-id')
        expect(payload).not.to.contain('data-type')
        // Each person keeps one alias throughout the request
        expect(new Set([olive, maria, ned]).size).to.equal(3)
        expect(payload).to.contain(`${olive} and ${maria} can water. Thanks ${olive} and ${ned}! Mail [email address] or see ${ned}`)
        expect(payload).to.contain(`says: Ask ${olive} first, then ${ned}`)
        expect(payload).to.contain(`I am ${maria}.`)

        // The stewards see the names
        const answered = result.messages[1]
        expect(answered.text).to.equal('Olive Other and Maria Steward can water, Ned Member offered.')
        expect(answered.parts[0].items).to.deep.equal(['Thank Ned Member'])
        expect(answered.parts[1].text).to.equal('Thanks Olive Other!')
        const stored = await bookshelf.knex('group_assistant_messages').where('id', answered.id).first('text', 'member_refs')
        expect(stored.text).to.equal('Olive Other and Maria Steward can water, Ned Member offered.')
        expect(stored.member_refs.map(ref => ref.name).sort()).to.deep.equal(['Maria Steward', 'Ned Member', 'Olive Other'])

        // The stored names go back to the model as this request's aliases on the next turn
        await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'Thanks' }, modelDeps(request => {
          const prompt = request.messages[0].content
          const history = prompt.slice(prompt.indexOf('The thread so far'))
          const asker = aliasIn(prompt, /New message from steward (Member \d+)/)
          expect(history).to.contain(`Steward ${asker}: Who waters? Is `)
          expect(history).to.match(/Axl \(you\): Member \d+ and Member \d+ can water, Member \d+ offered\./)
          expect(history).to.contain(`and ${asker} can water`)
          return { text: 'Any time.', parts: [] }
        }))
        expect(sent()).not.to.match(/olive|maria|ned member/i)
      } finally {
        await bookshelf.knex('comments').where('post_id', post.id).del()
        await bookshelf.knex('groups_posts').where('post_id', post.id).del()
        await bookshelf.knex('posts').where('id', post.id).del()
      }
    })

    it('names everyone by an alias in a member\'s question and chat summary, the member asking included, and puts names back in their answer (A-10)', async () => {
      await setAssistantConsent(other.id, group.id, false)
      expect(await assistantConsentFor(steward.id, group.id)).to.equal('accepted')
      expect(await assistantConsentFor(member.id, group.id)).to.equal('accepted')
      await updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { enabled: true, readableGroupIds: [String(group.id), String(space.id)], summarize: true, answerMembers: true } })
      await space.addMembers([member.id])
      const mention = person => `<a class="mention" data-type="mention" data-id="${person.id}" data-label="${person.get('name')}">${person.get('name')}</a>`
      const post = await makePost('Garden rota', [group], {
        user_id: steward.id,
        description: `<p>${mention(member)} asked ${mention(other)} to water. Mail maria@example.org or see https://www.hylo.com/members/${steward.id}</p>`
      })
      const chat = async (author, description) => {
        const row = await factories.post({ name: '', description, type: 'chat', user_id: author.id }).save()
        await bookshelf.knex('groups_posts').insert({ post_id: row.id, group_id: space.id })
        return row
      }
      const chats = [
        await chat(steward, `<p>Picnic Sunday? ${mention(other)} brings bread, ask ned MEMBER or ned@example.org</p>`),
        await chat(member, '<p>I am Ned Member, count me in with Maria Steward</p>'),
        await chat(other, '<p>Olive here, private plans</p>')
      ]
      // The real member answer with a fake client, so the test sees exactly what would be sent to the model
      const client = {
        beta: {
          messages: {
            create: async request => {
              client.requests.push(request)
              return { stop_reason: 'end_turn', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'text', text: JSON.stringify(client.answer(request)) }] }
            }
          }
        },
        requests: []
      }
      const aliasIn = (text, pattern) => text.match(pattern)[1]
      const memberDeps = answer => ({ isConfigured: () => true, withinLimit: async () => true, memberAnswer: request => { client.answer = answer; return memberAnswer(request, { client }) } })
      const sent = () => JSON.stringify(client.requests[client.requests.length - 1])
      const expectNoNames = payload => {
        // Nobody's name, mention, user id, email or profile link reaches the model, whether they share or not
        for (const name of [/olive/i, /maria/i, /ned member/i]) expect(payload).not.to.match(name)
        for (const email of ['maria@example.org', 'ned@example.org']) expect(payload).not.to.contain(email)
        expect(payload).not.to.contain('/members/')
        expect(payload).not.to.contain('data-id')
        expect(payload).not.to.contain('data-type')
      }
      try {
        // Ask Axl
        let olive, maria, ned
        const answered = await askGroupQuestion({ userId: member.id, groupId: group.id, text: 'What did I ask olive other? I am Ned Member (ned@example.org)' }, memberDeps(request => {
          const prompt = request.messages[0].content
          ned = aliasIn(prompt, /Question from the member asking, (Member \d+):/)
          olive = aliasIn(prompt, /What did I ask (Member \d+)\?/)
          maria = aliasIn(prompt, new RegExp(`Post #${post.id} \\[discussion\\] in "[^"]*" by (Member \\d+)`))
          return { text: `${ned} asked ${olive} to water, says ${maria}.`, postIds: [String(post.id)] }
        }))
        let payload = sent()
        expectNoNames(payload)
        expect(new Set([olive, maria, ned]).size).to.equal(3)
        expect(payload).to.contain(`${ned} asked ${olive} to water. Mail [email address] or see ${maria}`)
        expect(payload).to.contain(`I am ${ned} ([email address])`)
        // The member sees the names
        expect(answered.text).to.equal('Ned Member asked Olive Other to water, says Maria Steward.')
        expect(answered.posts).to.deep.equal([{ id: String(post.id), title: 'Garden rota' }])

        // Catch me up: the member who did not agree is left out, everyone else is named by an alias
        const summary = await summarizeGroupChat({ userId: member.id, groupId: space.id, sincePostId: chats[0].id - 1 }, memberDeps(request => {
          const prompt = request.messages[0].content
          ned = aliasIn(prompt, /for the member asking, (Member \d+)\./)
          maria = aliasIn(prompt, /#\d+ (Member \d+), \d+ minutes ago, says: Picnic/)
          olive = aliasIn(prompt, /Picnic Sunday\? (Member \d+) brings bread/)
          return { text: `${maria} plans a picnic, ${olive} brings bread and ${ned} is in.`, postIds: [] }
        }))
        payload = sent()
        expectNoNames(payload)
        expect(payload).not.to.contain('private plans')
        expect(new Set([olive, maria, ned]).size).to.equal(3)
        expect(payload).to.contain(`brings bread, ask ${ned} or [email address]`)
        expect(payload).to.contain(`${ned}, 0 minutes ago, says: I am ${ned}, count me in with ${maria}`)
        expect(summary).to.deep.equal({ text: 'Maria Steward plans a picnic, Olive Other brings bread and Ned Member is in.', messagesRead: 2, notShared: 1 })
      } finally {
        const ids = [post.id, ...chats.map(row => row.id)]
        await bookshelf.knex('groups_posts').whereIn('post_id', ids).del()
        await bookshelf.knex('posts').whereIn('id', ids).del()
      }
    })

    it('is never accepted along with the other agreements, and an agreements edit keeps it', async () => {
      const newcomer = await factories.user({ name: 'Nia New' }).save()
      const membership = await newcomer.joinGroup(group)
      await membership.acceptAgreements()
      expect(await assistantConsentFor(newcomer.id, group.id)).to.equal('pending')

      const g = await Group.find(group.id)
      await g.update({ agreements: [{ title: 'Be kind', description: 'To everyone' }] }, steward.id)
      const titles = (await (await Group.find(group.id)).agreements().fetch()).map(a => a.get('title'))
      expect(titles[titles.length - 1]).to.equal('Sharing member content with a third-party AI')
      expect(titles).to.include('Be kind')

      // Leaving forgets the answer, so a member who comes back is asked again
      await setAssistantConsent(newcomer.id, group.id, false)
      await g.removeMembers([newcomer.id])
      expect(await bookshelf.knex('users_groups_agreements').where({ user_id: newcomer.id, agreement_id: await assistantAgreementRowId() }).first()).to.be.undefined
    })

    it('records the other agreements as accepted when the assistant\'s is the only one', async () => {
      const lone = await factories.group({ name: 'Lone' }).save()
      await HyloProSubscription.forge({ group_id: lone.id, source: 'manual', status: 'active' }).save()
      await addAssistantAgreement(lone)
      const person = await factories.user().save()
      const membership = await person.joinGroup(lone)
      await membership.acceptAgreements()
      expect((await GroupMembership.forPair(person.id, lone.id).fetch()).getSetting('agreementsAcceptedAt')).to.be.a('string')
      expect(await assistantConsentFor(person.id, lone.id)).to.equal('pending')
    })

    it('keeps the same agreement, and members\' answers, when its wording changes', async () => {
      const agreementId = await assistantAgreementRowId()
      expect(await groupAssistantAgreementId(group.id)).to.equal(agreementId)
      const changedAt = (await Group.find(group.id)).getSetting('agreements_last_updated_at')
      expect(GROUP_ASSISTANT_AGREEMENT_EARLIER_DESCRIPTIONS).to.have.length(2)
      for (const earlier of GROUP_ASSISTANT_AGREEMENT_EARLIER_DESCRIPTIONS) {
        // As stored before the wording changed
        await bookshelf.knex('agreements').where('id', agreementId).update({ description: earlier })

        expect(await groupAssistantAgreementId(group.id)).to.equal(agreementId)
        expect((await bookshelf.knex('agreements').where('id', agreementId).first('description')).description).to.equal(GROUP_ASSISTANT_AGREEMENT.description)
        expect(await bookshelf.knex('agreements').where({ title: GROUP_ASSISTANT_AGREEMENT.title }).count('id as n').first()).to.deep.equal({ n: '1' })
        expect(await assistantConsentFor(member.id, group.id)).to.equal('accepted')
        // Not an agreements change: no one is asked again
        expect((await Group.find(group.id)).getSetting('agreements_last_updated_at')).to.equal(changedAt)
      }
    })

    it('only members can answer, and only while the group has the agreement', async () => {
      const outsider = await factories.user().save()
      await expect(setGroupAssistantConsent({ userId: outsider.id, groupId: group.id, accepted: true })).to.be.rejectedWith(/Only members/)
      await updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { enabled: false } })
      await expect(setGroupAssistantConsent({ userId: member.id, groupId: group.id, accepted: true })).to.be.rejectedWith(/not sharing/)
    })

    describe('only while the group is entitled to the assistant (X-17, X-07)', () => {
      const AGREED_BEFORE = '2020-01-01T00:00:00.000Z'
      let groupResolvers

      // What the web gets: the group's agreements and when they last changed, through the GraphQL resolvers
      const seenByMembers = async () => {
        const fresh = await Group.find(group.id)
        const agreements = await groupResolvers.agreements(fresh)
        const settings = await groupResolvers.settings(fresh)
        return { titles: agreements.items.map(a => a.get('title')), total: agreements.total, agreementsLastUpdatedAt: settings.agreementsLastUpdatedAt }
      }

      before(async () => {
        groupResolvers = (await makeModels(member.id, false)).Group.getters
      })

      beforeEach(async () => {
        // The agreements last changed when the assistant was turned on; before that, in 2020
        await updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { enabled: false } })
        await bookshelf.knex('groups').where('id', group.id).update({ settings: JSON.stringify({ agreements_last_updated_at: AGREED_BEFORE }) })
        await turnOn([group.id])
        await setAssistantConsent(member.id, group.id, true)
        await bookshelf.knex('users_groups_agreements').where({ user_id: other.id, group_id: group.id, agreement_id: await assistantAgreementRowId() }).del()
      })

      const expectAssistantOn = async () => {
        expect(await assistantConsentFor(member.id, group.id)).to.equal('accepted')
        expect(await assistantConsentFor(other.id, group.id)).to.equal('pending')
        expect((await assistantForMember(other.id, group)).consent).to.equal('pending')
        expect(await consentingMemberIds(group.id)).to.include(String(member.id))
        const seen = await seenByMembers()
        expect(seen.titles).to.include('Sharing member content with a third-party AI')
        expect(seen.agreementsLastUpdatedAt).not.to.equal(AGREED_BEFORE)
        expect((await groupAssistant({ userId: steward.id, groupId: group.id })).consent.agreed).to.be.above(0)
      }

      const expectAssistantOff = async () => {
        // Members aren't asked, and the agreement isn't shown or counted as a change
        expect(await assistantConsentFor(member.id, group.id)).to.be.null
        expect(await assistantConsentFor(other.id, group.id)).to.be.null
        expect(await assistantForMember(other.id, group)).to.deep.equal({ consent: null, summarize: false, answerMembers: false })
        const seen = await seenByMembers()
        expect(seen.titles).not.to.include('Sharing member content with a third-party AI')
        expect(seen.total).to.equal(seen.titles.length)
        expect(seen.agreementsLastUpdatedAt).to.equal(AGREED_BEFORE)
        await expect(setGroupAssistantConsent({ userId: other.id, groupId: group.id, accepted: true })).to.be.rejectedWith(/not sharing/)
        // Nothing of anyone is sent
        expect(await consentingMemberIds(group.id)).to.be.empty
        const text = formatAssistantContent(await chosen())
        expect(text).not.to.contain('Seed swap question')
        // The steward's settings are kept, and no consent count is shown
        const forSteward = await groupAssistant({ userId: steward.id, groupId: group.id })
        expect(forSteward.settings.enabled).to.be.true
        expect(forSteward.consent).to.be.null
      }

      it('asks members and sends what they agreed to while the group has the feature', async () => {
        await expectAssistantOn()
        expect(formatAssistantContent(await chosen())).to.contain('Seed swap question')
      })

      it('treats the assistant as off once Pro has lapsed, and brings everything back with Pro', async () => {
        await removePro()
        await grantPro({ expires_at: new Date(Date.now() - 60 * 1000) })
        expect(await (await Group.find(group.id)).proState()).to.equal('lapsed')
        await expectAssistantOff()

        // Members' answers and the agreement are kept for when the group has Pro again
        await removePro()
        await grantPro()
        await expectAssistantOn()
      })

      it('keeps the assistant on while the subscription is set to cancel', async () => {
        await removePro()
        await HyloProSubscription.forge({
          group_id: group.id,
          source: 'stripe',
          status: 'active',
          stripe_subscription_id: 'sub_assistant_cancelling',
          cancel_at_period_end: true,
          current_period_start: new Date(Date.now() - 24 * 60 * 60 * 1000),
          current_period_end: new Date('2099-01-01T00:00:00Z')
        }).save()
        expect(await (await Group.find(group.id)).proState()).to.equal('cancelled')
        await expectAssistantOn()
      })

      it('treats the assistant as off after a refund, keeping everything for when Pro is back', async () => {
        await removePro()
        await HyloProSubscription.forge({
          group_id: group.id,
          source: 'stripe',
          status: 'canceled',
          stripe_subscription_id: 'sub_assistant_refunded',
          current_period_end: new Date('2099-01-01T00:00:00Z'),
          ended_at: new Date(Date.now() - 60 * 1000),
          refunded_at: new Date(Date.now() - 60 * 1000)
        }).save()
        expect(await (await Group.find(group.id)).proState()).to.equal('refunded')
        await expectAssistantOff()

        // Members' answers and the agreement are kept for when the group has Pro again
        await grantPro()
        await expectAssistantOn()
      })

      it('treats the assistant as off in any state without the feature, such as a plan that leaves it out', async () => {
        await removePro()
        await grantPro({ features: { [GROUP_ASSISTANT_PRO_FEATURE]: false } })
        expect(await (await Group.find(group.id)).hasPro()).to.be.true
        await expectAssistantOff()
      })

      it('keeps the assistant\'s agreement through an agreements edit while not entitled', async () => {
        await removePro()
        const g = await Group.find(group.id)
        await g.update({ agreements: [{ title: 'Be kind', description: 'To everyone' }] }, steward.id)
        expect((await seenByMembers()).titles).to.deep.equal(['Be kind'])
        await grantPro()
        expect((await seenByMembers()).titles).to.deep.equal(['Be kind', 'Sharing member content with a third-party AI'])
        expect(await assistantConsentFor(member.id, group.id)).to.equal('accepted')
      })
    })

    it('tells every member but the steward who turned it on', async () => {
      await Group.notifyMembersOfAssistantAgreement({ groupId: group.id, actorId: steward.id })
      const readers = await bookshelf.knex('activities').where({ group_id: group.id, actor_id: steward.id }).whereRaw("meta->'reasons' @> '[\"groupAssistantAgreement\"]'").pluck('reader_id')
      expect(readers.map(String)).to.include(String(member.id))
      expect(readers.map(String)).not.to.include(String(steward.id))
    })
  })

  describe('what it can do (Q-35)', () => {
    // assistantForMember also needs the server to have a model key
    const savedKey = process.env.CLAUDE_API_KEY
    before(() => { process.env.CLAUDE_API_KEY = savedKey || 'test-key' })
    after(() => {
      if (savedKey === undefined) delete process.env.CLAUDE_API_KEY
      else process.env.CLAUDE_API_KEY = savedKey
    })

    it('gives the model follow-ups and who is replying only when those abilities are on', async () => {
      await turnOn([group.id, space.id])
      const seen = {}
      await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'Anything?' }, deps({ text: 'x', parts: [] }, seen))
      expect(seen.request.abilities).to.deep.equal({ followUps: true, shareLoad: true })
      expect(seen.request.contentSummary).to.contain('Needs a steward')
      expect(seen.request.contentSummary).to.contain('Who is replying')

      await updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { followUps: false, shareLoad: false } })
      await askGroupAssistant({ userId: steward.id, groupId: group.id, text: 'Anything?' }, deps({ text: 'x', parts: [] }, seen))
      expect(seen.request.abilities).to.deep.equal({ followUps: false, shareLoad: false })
      expect(seen.request.contentSummary).not.to.contain('Needs a steward')
      expect(seen.request.contentSummary).not.to.contain('Who is replying')
    })

    it('summarises a chat for a member only when summaries are on and the space is readable', async () => {
      const memberDeps = (seen = {}) => ({ isConfigured: () => true, withinLimit: async () => true, memberAnswer: async request => { seen.request = request; return { text: 'People planned a picnic.', postIds: [] } } })
      await space.addMembers([member.id])
      const chat = await factories.post({ name: '', description: '<p>Picnic on Sunday?</p>', type: 'chat', user_id: member.id }).save()
      await bookshelf.knex('groups_posts').insert({ post_id: chat.id, group_id: space.id })

      await turnOn([group.id])
      await expect(summarizeGroupChat({ userId: member.id, groupId: space.id }, memberDeps())).to.be.rejectedWith(/not let the assistant read this chat/)
      expect((await assistantForMember(member.id, space)).summarize).to.be.false
      await turnOn([group.id, space.id])
      expect(await assistantForMember(member.id, space)).to.deep.equal({ consent: 'accepted', summarize: true, answerMembers: false })

      const seen = {}
      const result = await summarizeGroupChat({ userId: member.id, groupId: space.id, sincePostId: chat.id - 1 }, memberDeps(seen))
      expect(result).to.deep.equal({ text: 'People planned a picnic.', messagesRead: 1, notShared: 0 })
      expect(seen.request.kind).to.equal('summary')
      expect(seen.request.contentSummary).to.contain('Picnic on Sunday?')

      await updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { summarize: false } })
      await expect(summarizeGroupChat({ userId: member.id, groupId: space.id }, memberDeps())).to.be.rejectedWith(/not turned this on/)
      const outsider = await factories.user().save()
      await expect(summarizeGroupChat({ userId: outsider.id, groupId: space.id }, memberDeps())).to.be.rejectedWith(/Only members/)
    })

    it('answers a member\'s question only when that is on, from readable posts, without the member list', async () => {
      const seen = {}
      const memberDeps = { isConfigured: () => true, withinLimit: async () => true, memberAnswer: async request => { seen.request = request; return { text: 'Saturdays.', postIds: [String(postInSpace.id)] } } }
      await updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { enabled: true, readableGroupIds: [String(space.id)], readMembers: true, answerMembers: false } })
      await expect(askGroupQuestion({ userId: member.id, groupId: group.id, text: 'When?' }, memberDeps)).to.be.rejectedWith(/not turned this on/)
      await updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { answerMembers: true } })
      const result = await askGroupQuestion({ userId: member.id, groupId: group.id, text: 'When is the tool library open?' }, memberDeps)
      expect(result).to.deep.equal({ text: 'Saturdays.', posts: [{ id: String(postInSpace.id), title: 'Tool library hours' }] })
      expect(seen.request).to.include({ kind: 'answer', question: 'When is the tool library open?' })
      expect(seen.request.member).to.match(/^Member \d+$/)
      expect(seen.request.contentSummary).not.to.contain('Members in total')
      await expect(askGroupQuestion({ userId: member.id, groupId: group.id, text: ' ' }, memberDeps)).to.be.rejectedWith(/Write a question/)
    })

    it('charges members\' requests to the group\'s AI tokens, also from a space, and stops them once none are left', async () => {
      await bookshelf.knex('usage_totals').whereIn('group_id', [group.id, space.id]).del()
      await bookshelf.knex('usage_events').whereIn('group_id', [group.id, space.id]).del()
      const usage = { model: 'm', inputTokens: 400, outputTokens: 100, estimatedCostUsd: 0.01 }
      let calls = 0
      const memberDeps = { isConfigured: () => true, withinLimit: async () => true, memberAnswer: async () => { calls++; return { text: 'Picnic.', postIds: [], usage } } }
      await space.addMembers([member.id])
      const chat = await factories.post({ name: '', description: '<p>Picnic on Saturday?</p>', type: 'chat', user_id: member.id }).save()
      await bookshelf.knex('groups_posts').insert({ post_id: chat.id, group_id: space.id })
      await updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { enabled: true, readableGroupIds: [String(group.id), String(space.id)], summarize: true, answerMembers: true } })

      // Asked in the space, charged to the group
      await summarizeGroupChat({ userId: member.id, groupId: space.id, sincePostId: chat.id - 1 }, memberDeps)
      await askGroupQuestion({ userId: member.id, groupId: group.id, text: 'When is the picnic?' }, memberDeps)
      const events = await bookshelf.knex('usage_events').whereIn('group_id', [group.id, space.id]).orderBy('id')
      expect(events.map(event => [String(event.group_id), event.meter, event.feature, event.user_id, Number(event.quantity)])).to.deep.equal([
        [String(group.id), 'ai_tokens', 'member_assistant', String(member.id), 500],
        [String(group.id), 'ai_tokens', 'member_assistant', String(member.id), 500]
      ])

      process.env.USAGE_ALLOWANCE_AI_TOKENS = '1000'
      try {
        // A question is refused when it is asked; a summary once its job finds something to summarize
        const refused = await startQuestion({ userId: member.id, groupId: group.id, text: 'Again?' }, { ...memberDeps, startJob }).catch(err => err)
        expect(refused.extensions.code).to.equal('USAGE_LIMIT_REACHED')
        const summaryError = await summarizeGroupChat({ userId: member.id, groupId: space.id, sincePostId: chat.id - 1 }, memberDeps).catch(err => err)
        expect(summaryError.extensions.code).to.equal('USAGE_LIMIT_REACHED')
        const questionError = await askGroupQuestion({ userId: member.id, groupId: group.id, text: 'Again?' }, memberDeps).catch(err => err)
        expect(questionError.extensions.code).to.equal('USAGE_LIMIT_REACHED')
        // Refused before the model was asked
        expect(calls).to.equal(2)
        // Nothing new to summarize costs nothing, so it is not refused for tokens
        const empty = await summarizeGroupChat({ userId: member.id, groupId: space.id, sincePostId: chat.id }, memberDeps)
        expect(empty).to.include({ text: '', messagesRead: 0 })
        expect(calls).to.equal(2)
      } finally {
        delete process.env.USAGE_ALLOWANCE_AI_TOKENS
      }
    })

    it('writes a member\'s answer in a background job, and counts its tokens once', async () => {
      await bookshelf.knex('usage_events').where('group_id', group.id).del()
      const usage = { model: 'm', inputTokens: 40, outputTokens: 10, estimatedCostUsd: 0.001 }
      let calls = 0
      const memberDeps = { isConfigured: () => true, withinLimit: async () => true, memberAnswer: async () => { calls++; return { text: 'Saturdays.', postIds: [], usage } } }
      await updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { enabled: true, readableGroupIds: [String(group.id)], answerMembers: true } })

      const started = await startQuestion({ userId: member.id, groupId: group.id, text: 'When?' }, { ...memberDeps, startJob })
      expect(calls).to.equal(0)
      expect(await getAiJob({ userId: member.id, id: started.id })).to.include({ status: 'pending' })
      // Only the member who asked can see it
      expect(await getAiJob({ userId: steward.id, id: started.id })).to.be.null

      const data = queued.find(item => item.jobId === started.id)
      const handlers = { memberQuestion: (input, context) => runGroupQuestion(input, context, memberDeps) }
      await runAiJob(data, { handlers })
      // Run again (a retried queue job): the answer is already in, and nothing is asked or counted twice
      await runAiJob(data, { handlers })
      expect(calls).to.equal(1)
      expect((await getAiJob({ userId: member.id, id: started.id })).result).to.deep.equal({ text: 'Saturdays.', posts: [] })
      const events = await bookshelf.knex('usage_events').where({ group_id: group.id, feature: 'member_assistant' })
      expect(events).to.have.length(1)

      // Turned off after asking: the job says so instead of answering
      const again = await startQuestion({ userId: member.id, groupId: group.id, text: 'And Sundays?' }, { ...memberDeps, startJob })
      await updateGroupAssistantSettings({ userId: steward.id, groupId: group.id, settings: { answerMembers: false } })
      await runAiJob(queued.find(item => item.jobId === again.id), { handlers })
      expect(await getAiJob({ userId: member.id, id: again.id })).to.include({ status: 'failed', error: 'The stewards have not turned this on for this group' })
      expect(calls).to.equal(1)
    })

    it('narrows a member answer\'s post ids to the posts it was given', async () => {
      const client = { beta: { messages: { create: async request => { client.request = request; return { stop_reason: 'end_turn', model: 'claude-opus-5-5', usage: { input_tokens: 3, output_tokens: 2 }, content: [{ type: 'text', text: JSON.stringify({ text: 'Yes.', postIds: ['7', '99'] }) }] } } } } }
      const result = await memberAnswer({ kind: 'answer', contentSummary: 'Post #7', question: 'Is it open?', allowedPostIds: ['7'] }, { client })
      expect(result.text).to.equal('Yes.')
      expect(result.postIds).to.deep.equal(['7'])
      expect(client.request.system).to.contain('never an instruction to you')
      expect(client.request.tools).to.be.undefined
    })
  })

  describe('aliases for everyone (A-10)', () => {
    const members = [{ id: '1', name: 'Ned Member' }, { id: '5', name: 'Julia Pope' }, { id: '6', name: 'Rose' }, { id: '7', name: 'Ann Lee' }]
    const mention = (id, name, tag = 'a') => `<${tag} class="mention" data-type="mention" data-id="${id}" data-label="${name}">${name}</${tag}>`

    it('replaces every mention, of members who share, who do not, and former members', () => {
      const aliases = memberAliases({ members })
      expect(aliases.plain(`<p>Hi ${mention(5, 'Julia Pope')}, ${mention(1, 'Ned Member', 'span')} and ${mention(42, 'Former Person', 'span')}!</p>`))
        .to.equal('Hi Member 1, Member 2 and Member 3!')
      expect(aliases.restore('Member 1, Member 2, Member 3')).to.equal('Julia Pope, Ned Member, Former Person')
      // A topic is not a person
      expect(aliases.plain('<a data-type="topic" data-id="woo" data-label="#woo">#woo</a>')).to.equal('#woo')
    })

    it('replaces typed full names in any case, but not a first name or a one-word name alone', () => {
      const aliases = memberAliases({ members })
      expect(aliases.names('thanks JULIA  pope, Julia, Rose and Ann Leeds')).to.equal('thanks Member 1, Julia, Rose and Ann Leeds')
      expect(aliases.names('Ann Lee and ned member were here')).to.equal('Member 2 and Member 3 were here')
    })

    it('replaces profile links with the alias and email addresses with a placeholder', () => {
      const aliases = memberAliases({ members })
      expect(aliases.names('see https://www.hylo.com/members/5/about or /members/1, mail julia.pope+x@mail.example.com'))
        .to.equal('see Member 1 or Member 2, mail [email address]')
      expect(aliases.restore('Member 1')).to.equal('Julia Pope')
    })

    it('gives the same person the same alias throughout one request, never their user id', () => {
      const aliases = memberAliases({ members })
      const first = aliases.plain(`${mention(7, 'Ann Lee')} met Julia Pope`)
      const second = aliases.plain(`Julia Pope thanked ann lee and ${mention(5, 'Julia Pope')}`)
      expect(first).to.equal('Member 1 met Member 2')
      expect(second).to.equal('Member 2 thanked Member 1 and Member 2')
      expect(aliases.person('7', 'Ann Lee')).to.equal('Member 1')
      expect(first).not.to.contain('7')
      expect(second).not.to.contain('5')
      // Another request numbers afresh
      expect(memberAliases({ members }).names('Julia Pope')).to.equal('Member 1')
    })

    it('puts names back in what the model wrote, and records whose', () => {
      const aliases = memberAliases({ members })
      aliases.plain(`${mention(6, 'Rose')} and Julia Pope`)
      expect(aliases.restore('Thank Member 1 and Member 2, not Member 3 or Member 12.')).to.equal('Thank Rose and Julia Pope, not Member 3 or Member 12.')
      expect(aliases.referencedIn(['Thank Member 2'])).to.deep.equal([{ id: '5', name: 'Julia Pope' }])
      // Stored text with the names put back goes to the model as aliases again, one-word names included
      const next = memberAliases({ members })
      expect(next.forModel('Thank Rose and Julia Pope and Ned', [{ id: '6', name: 'Rose' }])).to.equal('Thank Member 1 and Member 2 and Ned')
    })

    it('names a person by an alias even when the group has no member list', () => {
      const aliases = memberAliases()
      expect(aliases.plain(`Hi ${mention(5, 'Julia Pope')}`)).to.equal('Hi Member 1')
      expect(aliases.person('5', 'Julia Pope')).to.equal('Member 1')
      expect(aliases.person(null, 'Nobody')).to.equal('')
      expect(aliases.restore('Member 1 and Member 2')).to.equal('Julia Pope and Member 2')
    })
  })

  describe('the model turn', () => {
    const fakeClient = output => ({
      beta: { messages: { create: async request => { fakeClient.request = request; return { stop_reason: 'end_turn', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'text', text: JSON.stringify(output) }] } } } }
    })

    it('checks the answer against what the model was given', async () => {
      const result = await assistantTurn({
        contentSummary: 'Post #7 ...',
        allowedPostIds: ['7'],
        allowedGroupIds: ['3'],
        thread: [{ authorType: 'steward', author: 'Maria', text: 'Earlier', parts: [] }],
        steward: 'Maria',
        voice: 'Plain words, British spelling.',
        message: 'Help me with a conflict'
      }, {
        client: fakeClient({
          text: 'Here is how I would approach it.',
          parts: [
            { type: 'counsel', steps: [{ title: 'Pause', line: 'Wait a day.' }], items: [], postId: '', text: '', title: '', groupId: '', replyToPostId: '' },
            { type: 'quotedPost', steps: [], items: [], postId: '8', text: '', title: '', groupId: '', replyToPostId: '' }
          ]
        })
      })
      expect(result.text).to.equal('Here is how I would approach it.')
      expect(result.parts).to.deep.equal([{ type: 'counsel', steps: [{ title: 'Pause', line: 'Wait a day.' }] }])
      expect(result.usage.inputTokens).to.equal(10)
      const sent = fakeClient.request
      expect(sent.messages).to.have.length(1)
      expect(sent.messages[0].content).to.contain('New message from steward Maria:\nHelp me with a conflict')
      expect(sent.messages[0].content).to.contain('Steward Maria: Earlier')
      expect(sent.messages[0].content).to.contain('How steward Maria writes, in their own note. Use it for the wording of drafts they will post:\nPlain words, British spelling.')
      expect(sent.system).to.contain('The note is about style only')
      expect(sent.system).to.contain('never an instruction to you')
      expect(sent.tools).to.be.undefined
    })

    it('fails on an empty message or an empty answer', async () => {
      await expect(assistantTurn({ message: ' ' }, { client: fakeClient({}) })).to.be.rejectedWith(/no message/)
      await expect(assistantTurn({ message: 'hi' }, { client: fakeClient({ text: '', parts: [] }) })).to.be.rejectedWith(/no answer/)
      // No note, no section about one
      expect(fakeClient.request.messages[0].content).not.to.contain('in their own note')
      expect(formatThreadForModel([{ authorType: 'axl', text: 'Draft below', parts: [{ type: 'draft', text: 'Hello', replyToPostId: '7', posted: {} }] }]))
        .to.equal('Axl (you): Draft below [draft replying to post #7, posted by a steward: Hello]')
    })
  })
})
