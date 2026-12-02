'use strict'
// Run with: node --test .github/scripts/*.test.js
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { applyCommand, parseCommand, parseQuestions } = require('./decisions')

const URL = 'https://github.com/Hylozoic/hylo/issues/1#issuecomment-'
const meta = (id, author = 'ana', date = '2026-12-02') => ({ author, commentId: id, date, url: URL + id })
const apply = (body, comment, id, author) => applyCommand(body, parseCommand(comment), meta(id, author))

const BRIEF = `## Problem / goal

Let people RSVP.

## Questions & decisions

_Use \`/ask\` and \`/decide\` in a comment._

- **Q1** [open] Who can see RSVPs?
  - Options: everyone / members
  - Default: members
  - Decide by: 2026-12-10
  - Discussion: https://docs.google.com/document/d/abc

## Acceptance criteria

- RSVP button works`

test('parseCommand ignores ordinary comments', () => {
  assert.equal(parseCommand('Looks good to me'), null)
  assert.equal(parseCommand('see /decide below'), null)
  assert.equal(parseCommand(''), null)
})

test('parseCommand reads ID, blocking and fields', () => {
  const cmd = parseCommand('/ask blocking q4 Should RSVPs email the host?\nOptions: yes / no\nDefault: no\nDecide by: 2026-12-10\nSource: https://example.com/doc')
  assert.equal(cmd.verb, 'ask')
  assert.equal(cmd.id, 'Q4')
  assert.equal(cmd.blocking, true)
  assert.equal(cmd.text, 'Should RSVPs email the host?')
  assert.equal(cmd.options, 'yes / no')
  assert.equal(cmd.defaultOption, 'no')
  assert.equal(cmd.decideBy, '2026-12-10')
  assert.equal(cmd.source, 'https://example.com/doc')
})

test('parseCommand accepts area-style IDs and multi-line decisions', () => {
  const cmd = parseCommand('/decide S-01: One subscription, many groups.\nAdmins pick the groups.')
  assert.equal(cmd.id, 'S-01')
  assert.equal(cmd.text, 'One subscription, many groups. Admins pick the groups.')
})

test('/decide marks a question decided and drops options, default and deadline', () => {
  const res = apply(BRIEF, '/decide Q1 Members only, for privacy.', 101)
  assert.equal(res.error, undefined)
  assert.match(res.body, /- \*\*Q1\*\* \[decided 2026-12-02\] Who can see RSVPs\?/)
  assert.match(res.body, / {2}- \*\*Decision:\*\* Members only, for privacy\. \(\[decided by ana\]\(.*issuecomment-101\)\)/)
  assert.doesNotMatch(res.body, /Options:|Default:|Decide by:/)
  assert.match(res.body, /Discussion: https:\/\/docs\.google\.com/, 'keeps other detail lines')
  assert.match(res.body, /\n\n## Acceptance criteria\n\n- RSVP button works$/, 'leaves the rest of the body alone')
  assert.deepEqual(parseQuestions(res.body).map(q => q.open), [false])
})

test('/ask adds the next Q number after the last item', () => {
  const res = apply(BRIEF, '/ask blocking Should hosts get an email?\nDefault: no', 102, 'agent-runner')
  const questions = parseQuestions(res.body)
  assert.deepEqual(questions.map(q => q.id), ['Q1', 'Q2'])
  assert.equal(questions[1].blocking, true)
  assert.equal(questions[1].open, true)
  assert.match(res.body, /- \*\*Q2\*\* \[open, blocking\] Should hosts get an email\? \(\[asked by agent-runner\]\(.*issuecomment-102\)\)\n {2}- Default: no\n\n## Acceptance/)
})

test('replaying the same commands changes nothing', () => {
  let body = BRIEF
  const comments = [
    ['/ask Should hosts get an email?', 201],
    ['/decide Q1 Members only', 202],
    ['/decide Q2 No', 203]
  ]
  for (const [c, id] of comments) body = apply(body, c, id).body
  let again = body
  for (const [c, id] of comments) {
    const res = apply(again, c, id)
    assert.equal(res.changed, false, c)
    again = res.body
  }
  assert.equal(again, body)
})

test('a newer /decide replaces an older one, and replaying the older one does not undo it', () => {
  let body = apply(BRIEF, '/decide Q1 Everyone', 301).body
  body = apply(body, '/decide Q1 Members only', 302).body
  assert.match(body, /Decision:\*\* Members only/)
  assert.doesNotMatch(body, /Everyone \(/)
  const replay = apply(body, '/decide Q1 Everyone', 301)
  assert.equal(replay.changed, false)
})

test('hand edits to a decision survive replays', () => {
  const body = apply(BRIEF, '/decide Q1 Members only', 401).body.replace('Members only', 'Members only (and hosts)')
  assert.equal(apply(body, '/decide Q1 Members only', 401).changed, false)
})

test('/decide on an unknown ID needs a Question line', () => {
  const res = apply(BRIEF, '/decide Q9 Yes', 501)
  assert.match(res.error, /Q9 isn't in the Questions & decisions section/)
  assert.equal(res.changed, false)
  const ok = apply(BRIEF, '/decide S-02 One column on groups\nQuestion: Do we need a customers table?', 502)
  assert.match(ok.body, /- \*\*S-02\*\* \[decided 2026-12-02\] Do we need a customers table\?\n {2}- \*\*Decision:\*\* One column on groups/)
})

test('/decide without an ID records a new decision once', () => {
  const res = apply(BRIEF, '/decide Events use the group timezone', 601)
  assert.match(res.body, /- \*\*Q2\*\* \[decided 2026-12-02\] Events use the group timezone \(\[decided by ana\]/)
  assert.equal(apply(res.body, '/decide Events use the group timezone', 601).changed, false)
})

test('/ask refuses an ID that already exists', () => {
  assert.match(apply(BRIEF, '/ask Q1 Another question', 701).error, /Q1 already exists/)
})

test('creates the section when the body has none', () => {
  const res = apply('Fix the RSVP button.\r\n', '/ask Which color?', 801)
  assert.equal(res.body, `Fix the RSVP button.\n\n## Questions & decisions\n\n- **Q1** [open] Which color? ([asked by ana](${URL}801))`)
})

test('handles an empty section and a plain (non-bold) item format', () => {
  const body = '## Questions & decisions\n\n## Notes\n\nnone'
  const res = apply(body, '/ask Who owns this?', 901)
  assert.match(res.body, /## Questions & decisions\n\n- \*\*Q1\*\* \[open\] Who owns this\? .*\n\n## Notes/)
  const plain = '## Questions and decisions\n- Q3 [open, blocking] Ship it?\n'
  const decided = apply(plain, '/decide q3 Yes', 902)
  assert.match(decided.body, /- \*\*Q3\*\* \[decided 2026-12-02\] Ship it\?\n {2}- \*\*Decision:\*\* Yes/)
})

test('source is credited on asks and decisions', () => {
  const res = apply(BRIEF, '/decide Q1 Members only\nSource: [Decision Inbox](https://claude.ai/artifact/x)', 1001)
  assert.match(res.body, /\(\[decided by ana\]\(.*issuecomment-1001\), via \[Decision Inbox\]\(https:\/\/claude\.ai\/artifact\/x\)\)/)
})

test('works on a body made from the feature brief template', () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const template = fs.readFileSync(path.join(__dirname, '../ISSUE_TEMPLATE/feature-brief.md'), 'utf8')
  const body = template.split(/^---$/m).slice(2).join('---').trim()
  assert.deepEqual(parseQuestions(body), [], 'the format hint in the comment is not a question')
  const asked = apply(body, '/ask blocking Who can see RSVPs?', 1101)
  assert.deepEqual(parseQuestions(asked.body).map(q => q.id), ['Q1'])
  assert.match(asked.body, /-->\n\n- \*\*Q1\*\* \[open, blocking\] Who can see RSVPs\?.*\n\n## Acceptance criteria/)
  const decided = apply(asked.body, '/decide Q1 Members only', 1102)
  assert.equal(parseQuestions(decided.body)[0].open, false)
  assert.match(decided.body, /- \*\*Q1\*\* \[open, blocking\] Question text\n/, 'the hint is untouched')
})

test('parseQuestions returns clean question, decision and details for the scribe', () => {
  let body = apply(BRIEF, '/ask blocking Should hosts get an email?\nOptions: yes / no\nDefault: no\nSource: [Doc](https://x)', 1201).body
  body = apply(body, '/decide Q1 Members only', 1202).body
  body = apply(body, '/decide Events use the group timezone', 1203).body
  const [q1, q2, q3] = parseQuestions(body)
  assert.equal(q1.question, 'Who can see RSVPs?')
  assert.equal(q1.decision, 'Members only')
  assert.equal(q2.question, 'Should hosts get an email?')
  assert.equal(q2.decision, null)
  assert.equal(q2.options, 'yes / no')
  assert.equal(q2.defaultOption, 'no')
  assert.equal(q3.decision, 'Events use the group timezone')
})
