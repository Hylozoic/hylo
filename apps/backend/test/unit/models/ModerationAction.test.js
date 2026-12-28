import '../../setup'
import factories from '../../setup/factories'
import { mockify, unspyify } from '../../setup/helpers'
import { locales } from '../../../lib/i18n/locales'

describe('ModerationAction.sendEmailsForModerationAction', () => {
  let reporter, reportee, post, group
  let previousEmailNotificationsEnabled
  let previousTesterIds

  before(async function () {
    reporter = await factories.user().save()
    reportee = await factories.user().save()
    group = await factories.group().save()
    post = await factories.post({ user_id: reportee.id }).save()
    await post.groups().attach(group.id)
  })

  beforeEach(() => {
    previousEmailNotificationsEnabled = process.env.EMAIL_NOTIFICATIONS_ENABLED
    previousTesterIds = process.env.HYLO_TESTER_IDS
    mockify(Queue, 'classMethod', () => Promise.resolve())
  })

  afterEach(() => {
    process.env.EMAIL_NOTIFICATIONS_ENABLED = previousEmailNotificationsEnabled
    process.env.HYLO_TESTER_IDS = previousTesterIds
    unspyify(Queue, 'classMethod')
  })

  function queuedModerationEmails () {
    return Queue.classMethod.__spy.calls
      .filter(([cls, method]) => cls === 'Email' && method === 'sendModerationAction')
      .map(([, , opts]) => opts.email)
  }

  it('does not email a non-tester post creator when email notifications are disabled', async () => {
    process.env.EMAIL_NOTIFICATIONS_ENABLED = 'false'
    process.env.HYLO_TESTER_IDS = String(reporter.id)

    await ModerationAction.sendEmailsForModerationAction({
      reporterId: reporter.id,
      postId: post.id,
      groupId: group.id,
      type: 'created'
    })

    expect(queuedModerationEmails()).to.deep.equal([reporter.get('email')])
  })

  it('emails both reporter and post creator when email notifications are enabled', async () => {
    process.env.EMAIL_NOTIFICATIONS_ENABLED = 'true'
    process.env.HYLO_TESTER_IDS = ''

    await ModerationAction.sendEmailsForModerationAction({
      reporterId: reporter.id,
      postId: post.id,
      groupId: group.id,
      type: 'created'
    })

    expect(queuedModerationEmails()).to.have.members([
      reporter.get('email'),
      reportee.get('email')
    ])
  })
  it('for a comment report, emails the comment author about their comment, not the post author', async () => {
    process.env.EMAIL_NOTIFICATIONS_ENABLED = 'true'
    process.env.HYLO_TESTER_IDS = ''
    const commenter = await factories.user().save()
    const comment = await factories.comment({ post_id: post.id, user_id: commenter.id, text: '<p>A sharp reply</p>' }).save()

    await ModerationAction.sendEmailsForModerationAction({
      reporterId: reporter.id,
      postId: post.id,
      commentId: comment.id,
      groupId: group.id,
      type: 'created'
    })

    const calls = Queue.classMethod.__spy.calls
      .filter(([cls, method]) => cls === 'Email' && method === 'sendModerationAction')
      .map(([, , opts]) => opts)
    expect(calls.map(c => c.email)).to.have.members([reporter.get('email'), commenter.get('email')])
    const toCommenter = calls.find(c => c.email === commenter.get('email'))
    expect(toCommenter.templateData.subject).to.equal('Your comment was flagged')
    expect(toCommenter.templateData.body).to.contain('A sharp reply')
    expect(toCommenter.templateData.body).to.contain(`commentId=${comment.id}`)
    const toReporter = calls.find(c => c.email === reporter.get('email'))
    expect(toReporter.templateData.subject).to.equal('You flagged a comment')
  })
})

describe('ModerationAction.sendToModerators', () => {
  let reporter, commenter, moderator, admin, group, space, agreement, messages, oldAdmins

  before(async () => {
    reporter = await factories.user({ name: 'Rita Reporter' }).save()
    commenter = await factories.user().save()
    moderator = await factories.user().save()
    admin = await factories.user().save()
    group = await factories.group({ name: 'Garden Club' }).save()
    space = await factories.group({ name: 'Garden Space', type: 'space', parent_id: group.id }).save()
    await moderator.joinGroup(group, { assignAdministrator: true })
    const { rows } = await bookshelf.knex.raw("INSERT INTO platform_agreements (text, type) VALUES ('Illegal content', 'anywhere') RETURNING id")
    agreement = rows[0].id
  })

  // clearDb can't delete reports that still have platform agreements, nor does it clear the agreements
  after(async () => {
    await bookshelf.knex('moderation_actions_platform_agreements').where({ platform_agreement_id: agreement }).del()
    await bookshelf.knex('platform_agreements').where({ id: agreement }).del()
  })

  beforeEach(() => {
    oldAdmins = process.env.HYLO_ADMINS
    process.env.HYLO_ADMINS = String(admin.id)
    messages = []
    mockify(MessagingService, 'sendMessageFromAxolotl', (userIds, text) => {
      messages.push({ userIds: userIds.map(String), text })
      return Promise.resolve({ id: 1 })
    })
  })

  afterEach(() => {
    if (oldAdmins === undefined) delete process.env.HYLO_ADMINS
    else process.env.HYLO_ADMINS = oldAdmins
    unspyify(MessagingService, 'sendMessageFromAxolotl')
  })

  async function reportComment ({ isPublic, postGroup = group, reportGroup = group }) {
    const post = await factories.post({ user_id: commenter.id, is_public: isPublic }).save()
    await post.groups().attach(postGroup.id)
    const comment = await factories.comment({ post_id: post.id, user_id: commenter.id }).save()
    const action = await ModerationAction.create({
      postId: post.id,
      commentId: comment.id,
      groupId: reportGroup.id,
      reporterId: reporter.id,
      text: 'Rude reply',
      anonymous: false,
      agreements: [],
      platformAgreements: [agreement]
    })
    await ModerationAction.sendToModerators({ moderationActionId: action.id, postId: post.id, groupId: reportGroup.id, anonymous: false })
    return comment
  }

  it('tells the moderators of the group about a reported comment', async () => {
    const comment = await reportComment({ isPublic: false })
    expect(messages).to.have.length(1)
    expect(messages[0].userIds).to.deep.equal([String(moderator.id)])
    expect(messages[0].text).to.contain('Rita Reporter flagged a comment in Garden Club')
    expect(messages[0].text).to.contain(`commentId=${comment.id}`)
  })

  it('also tells Hylo staff when the post is public and a platform agreement was broken', async () => {
    await reportComment({ isPublic: true })
    expect(messages.map(m => m.userIds)).to.deep.equal([[String(moderator.id)], [String(admin.id)]])
    expect(messages[1].text).to.contain('flagged a comment in Garden Club')
  })

  it('tells Hylo staff when a comment in a space is reported to the parent group', async () => {
    await reportComment({ isPublic: true, postGroup: space })
    expect(messages[messages.length - 1].userIds).to.deep.equal([String(admin.id)])
    expect(messages[messages.length - 1].text).to.contain('flagged a comment in Garden Club')
  })

  it('leaves out staff who wrote the reported comment', async () => {
    process.env.HYLO_ADMINS = `${commenter.id},${admin.id}`
    await reportComment({ isPublic: true })
    expect(messages[1].userIds).to.deep.equal([String(admin.id)])
  })

  it('does not need HYLO_ADMINS', async () => {
    delete process.env.HYLO_ADMINS
    await reportComment({ isPublic: true })
    expect(messages.map(m => m.userIds)).to.deep.equal([[String(moderator.id)]])
  })
})

describe('ModerationAction.alertStaff', () => {
  const SECRET = 'a private message nobody may forward'
  let reporter, reported, bystander, leaver, admin, admin2, thread, messages, warnings, oldAdmins, failSend

  before(async () => {
    reporter = await factories.user({ name: 'Rita <Reporter>' }).save()
    reported = await factories.user({ name: 'Paul Person' }).save()
    bystander = await factories.user({ name: 'Bea Bystander' }).save()
    leaver = await factories.user({ name: 'Leo Leaver' }).save()
    admin = await factories.user().save()
    admin2 = await factories.user().save()
    thread = await factories.post({ type: Post.Type.THREAD, user_id: reporter.id, name: SECRET, description: SECRET }).save()
    await thread.addFollowers([reporter.id, reported.id, bystander.id, leaver.id])
    await thread.removeFollowers([leaver.id])
    await factories.comment({ post_id: thread.id, user_id: reported.id, text: `<p>${SECRET}</p>` }).save()
    if (!(await User.where({ id: User.AXOLOTL_ID }).fetch())) {
      await factories.user({ id: User.AXOLOTL_ID }).save(null, { method: 'insert' })
    }
  })

  beforeEach(() => {
    oldAdmins = process.env.HYLO_ADMINS
    process.env.HYLO_ADMINS = `${admin.id}, ${admin2.id}`
    messages = []
    warnings = []
    failSend = false
    const send = MessagingService.sendMessageFromAxolotl
    mockify(MessagingService, 'sendMessageFromAxolotl', async (userIds, text) => {
      if (failSend) throw new Error('send failed')
      messages.push({ userIds: userIds.map(String), text })
      return send(userIds, text)
    })
    mockify(sails.log, 'warn', msg => warnings.push(msg))
    mockify(Queue, 'classMethod', () => Promise.resolve())
  })

  afterEach(() => {
    if (oldAdmins === undefined) delete process.env.HYLO_ADMINS
    else process.env.HYLO_ADMINS = oldAdmins
    unspyify(MessagingService, 'sendMessageFromAxolotl')
    unspyify(sails.log, 'warn')
    unspyify(Queue, 'classMethod')
  })

  function profileReport (attrs = {}) {
    return ModerationAction.createStaffReport({
      reporterId: reporter.id, reportedUserId: reported.id, category: 'safety', text: 'He <b>threatened</b> me', ...attrs
    })
  }

  it('sends all of HYLO_ADMINS one message about a reported person', async () => {
    const report = await profileReport()
    await ModerationAction.alertStaff({ moderationActionId: report.id })
    expect(messages).to.have.length(1)
    expect(messages[0].userIds).to.have.members([String(admin.id), String(admin2.id)])
    expect(messages[0].text).to.equal([
      `[${report.id}] New report to Hylo staff`,
      `Reported by: Rita &lt;Reporter&gt; ${Frontend.Route.profile(reporter)}`,
      `Reported person: Paul Person ${Frontend.Route.profile(reported)}`,
      'Reason: Safety concern',
      'Explanation: He &lt;b&gt;threatened&lt;/b&gt; me'
    ].join('\n'))
    expect(messages[0].text).not.to.contain(SECRET)
  })

  it('names everyone who was ever in a reported conversation, and never quotes a message', async () => {
    const report = await profileReport({ reportedUserId: null, messageThreadId: thread.id, category: 'abusive', text: null })
    await ModerationAction.alertStaff({ moderationActionId: report.id })
    const { text } = messages[0]
    for (const person of [reporter, reported, bystander, leaver]) {
      expect(text).to.contain(Frontend.Route.profile(person))
    }
    expect(text).to.contain('Leo Leaver')
    expect(text).not.to.contain('Reported person:')
    expect(text).not.to.contain('Explanation:')
    expect(text).not.to.contain(SECRET)
  })

  it('does not send again when the job runs twice', async () => {
    const report = await profileReport()
    await ModerationAction.alertStaff({ moderationActionId: report.id })
    expect(await ModerationAction.alertStaff({ moderationActionId: report.id })).to.equal(false)
    expect(messages).to.have.length(1)
  })

  it('sends on the retry when the first try failed, and keeps the report', async () => {
    const report = await profileReport()
    failSend = true
    await expect(ModerationAction.alertStaff({ moderationActionId: report.id })).to.be.rejectedWith(/send failed/)
    expect(!!(await ModerationAction.where({ id: report.id }).fetch())).to.equal(true)
    failSend = false
    await ModerationAction.alertStaff({ moderationActionId: report.id })
    expect(messages).to.have.length(1)
  })

  for (const value of [undefined, '']) {
    it(`warns and sends nothing when HYLO_ADMINS is ${value === '' ? 'empty' : 'unset'}`, async () => {
      if (value === undefined) delete process.env.HYLO_ADMINS
      else process.env.HYLO_ADMINS = value
      const report = await profileReport()
      expect(await ModerationAction.alertStaff({ moderationActionId: report.id })).to.equal(false)
      expect(messages).to.have.length(0)
      expect(warnings.some(w => /HYLO_ADMINS is not set/.test(w))).to.equal(true)
    })
  }

  it('leaves out staff who are reported or were in the reported conversation', async () => {
    process.env.HYLO_ADMINS = `${admin.id},${reported.id},${bystander.id}`
    const aboutPerson = await profileReport()
    await ModerationAction.alertStaff({ moderationActionId: aboutPerson.id })
    expect(messages[0].userIds).to.have.members([String(admin.id), String(bystander.id)])

    const aboutConversation = await profileReport({ reportedUserId: null, messageThreadId: thread.id })
    await ModerationAction.alertStaff({ moderationActionId: aboutConversation.id })
    expect(messages[1].userIds).to.deep.equal([String(admin.id)])
  })

  it('uses the language of the staff when they share one', async () => {
    const german = await factories.user({ settings: { locale: 'de' } }).save()
    process.env.HYLO_ADMINS = String(german.id)
    const report = await profileReport()
    await ModerationAction.alertStaff({ moderationActionId: report.id })
    expect(messages[0].text).to.contain('Neue Meldung an das Hylo-Team')
  })

  it('has a label for every reason in every language', () => {
    for (const strings of Object.values(locales)) {
      expect(Object.keys(strings.staffReportCategories)).to.have.members(ModerationAction.STAFF_CATEGORIES)
    }
  })
})
