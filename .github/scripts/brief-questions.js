#!/usr/bin/env node
'use strict'
// Prints the questions in a Brief (an issue or PR body) as JSON, using the same parser as the
// Decisions workflow. Used by the decision scribe (.claude/skills/decision-scribe/SKILL.md):
//   gh api repos/Hylozoic/hylo/issues/1827 --jq .body | node .github/scripts/brief-questions.js
const { parseQuestions } = require('./decisions')

let body = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => { body += chunk })
process.stdin.on('end', () => {
  process.stdout.write(JSON.stringify(parseQuestions(body), null, 2) + '\n')
})
