'use strict'
// Pure helpers behind the /ask and /decide comment commands.
// .github/workflows/decisions.yml runs decisions-run.js, which feeds every command
// on an issue or PR through applyCommand() and saves the resulting body.
// The format is described in docs/process/product-engineering-flow.md.

const SECTION_HEADING = '## Questions & decisions'
const SECTION_RE = /^(#{2,3})\s+questions\s*(?:&|and)\s*decisions\s*$/i
// A top-level list item: "- **Q2** [open, blocking] Question text"
const ITEM_RE = /^[-*]\s+(?:\*\*)?([A-Za-z]{1,3}-?\d{1,4})(?:\*\*)?\s+\[([^\]]*)\]\s*(.*)$/
const ID_TOKEN_RE = /^[A-Za-z]{1,3}-?\d{1,4}$/
// Detail lines replaced when a question is decided
const DECIDED_DETAIL_RE = /^\s+[-*]\s+(?:options\s*:|default\s*:|decide by\s*:|\*\*decision:\*\*)/i
const FIELD_RE = /^\s*(decide by|default|options|question|source)\s*:\s*(.*)$/i

function normalize (body) {
  return String(body || '').replace(/\r\n/g, '\n')
}

// Returns null when the comment is not a command
function parseCommand (commentBody) {
  const lines = normalize(commentBody).split('\n')
  const first = lines.findIndex(l => l.trim() !== '')
  if (first === -1) return null
  const m = lines[first].trim().match(/^\/(ask|decide)(?:\s+(.*))?$/i)
  if (!m) return null

  const verb = m[1].toLowerCase()
  let rest = (m[2] || '').trim()
  let id = null
  let blocking = false
  // Leading tokens: an ID and, for /ask, the word "blocking", in either order
  for (let i = 0; i < 2; i++) {
    const t = rest.match(/^(\S+)\s*(.*)$/)
    if (!t) break
    const word = t[1].replace(/[:.,]$/, '')
    if (!id && ID_TOKEN_RE.test(word)) {
      id = word.toUpperCase()
      rest = t[2]
      continue
    }
    if (verb === 'ask' && !blocking && /^\[?blocking\]?$/i.test(word)) {
      blocking = true
      rest = t[2]
      continue
    }
    break
  }

  const fields = {}
  const textLines = [rest]
  for (const line of lines.slice(first + 1)) {
    const f = line.match(FIELD_RE)
    if (f) fields[f[1].toLowerCase()] = f[2].trim()
    else textLines.push(line.trim())
  }

  return {
    blocking,
    decideBy: fields['decide by'] || null,
    defaultOption: fields.default || null,
    id,
    options: fields.options || null,
    question: fields.question || null,
    source: fields.source || null,
    text: textLines.filter(Boolean).join(' ').trim(),
    verb
  }
}

function splitBody (body) {
  const lines = normalize(body).split('\n')
  const start = lines.findIndex(l => SECTION_RE.test(l.trim()))
  if (start === -1) return { after: [], before: lines, heading: null, section: [] }
  const level = lines[start].trim().match(/^#+/)[0].length
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    const h = lines[i].match(/^(#{1,6})\s/)
    if (h && h[1].length <= level) {
      end = i
      break
    }
  }
  return {
    after: lines.slice(end),
    before: lines.slice(0, start),
    heading: lines[start],
    section: lines.slice(start + 1, end)
  }
}

function parseSection (lines) {
  const blocks = []
  let inComment = false
  for (const line of lines) {
    // Lines inside <!-- --> (like the template's format hint) are never items
    const commentLine = inComment || line.includes('<!--')
    if (line.includes('<!--')) inComment = true
    if (inComment && line.includes('-->')) inComment = line.lastIndexOf('<!--') > line.lastIndexOf('-->')
    if (commentLine) {
      blocks.push({ line, type: 'raw' })
      continue
    }
    const m = line.match(ITEM_RE)
    if (m) {
      blocks.push({ details: [], header: line, id: m[1].toUpperCase(), status: m[2].trim(), text: m[3], type: 'item' })
      continue
    }
    const last = blocks[blocks.length - 1]
    if (last && last.type === 'item' && /^\s+\S/.test(line)) {
      last.details.push(line)
      continue
    }
    blocks.push({ line, type: 'raw' })
  }
  return blocks
}

// The questions in a body, for callers that only need to read them
function parseQuestions (body) {
  const parts = splitBody(body)
  if (!parts.heading) return []
  return parseSection(parts.section)
    .filter(b => b.type === 'item')
    .map(b => {
      const details = b.details.map(d => d.trim())
      const field = re => {
        const line = details.find(d => re.test(d))
        return line ? stripCredit(line.replace(re, '')) : null
      }
      return {
        blocking: /blocking/i.test(b.status),
        decideBy: field(/^[-*]\s+decide by\s*:\s*/i),
        decision: field(/^[-*]\s+\*\*decision:\*\*\s*/i) || (/^decided/i.test(b.status) && /decided by /.test(b.text) ? stripCredit(b.text) : null),
        defaultOption: field(/^[-*]\s+default\s*:\s*/i),
        details,
        id: b.id,
        open: /^open/i.test(b.status),
        options: field(/^[-*]\s+options\s*:\s*/i),
        question: stripCredit(b.text),
        status: b.status,
        text: b.text
      }
    })
}

// Drops the "([asked by ...](...))" or "([decided by ...](...))" credit at the end of a line
function stripCredit (text) {
  return text.replace(/\s*\(\[(?:asked|decided) by .*$/, '').trim()
}

function nextId (blocks) {
  let max = 0
  for (const b of blocks) {
    const m = b.type === 'item' && b.id.match(/^Q(\d+)$/)
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `Q${max + 1}`
}

function renderHeader (item) {
  return `- **${item.id}** [${item.status}] ${item.text}`.trimEnd()
}

function insertItem (blocks, item) {
  let index = -1
  blocks.forEach((b, i) => { if (b.type === 'item') index = i })
  if (index === -1) {
    // No items yet: after any intro text, before trailing blank lines
    index = blocks.length - 1
    while (index >= 0 && blocks[index].line.trim() === '') index--
    blocks.splice(index + 1, 0, { line: '', type: 'raw' }, item)
    return
  }
  blocks.splice(index + 1, 0, item)
}

function render (parts, blocks) {
  const section = []
  for (const b of blocks) {
    if (b.type === 'raw') {
      section.push(b.line)
    } else {
      section.push(b.changed ? renderHeader(b) : b.header)
      section.push(...b.details)
    }
  }
  let before = parts.before
  let heading = parts.heading
  if (!heading) {
    heading = SECTION_HEADING
    before = [...before]
    while (before.length && before[before.length - 1].trim() === '') before.pop()
    if (before.length) before.push('')
    if (section[0] !== '') section.unshift('')
  }
  if (parts.after.length && section.length && section[section.length - 1].trim() !== '') section.push('')
  return [...before, heading, ...section, ...parts.after].join('\n')
}

// The comment id of the decision an item holds, or 0
function decisionCommentId (item) {
  const re = /decided by [^\]]*\]\([^)]*issuecomment-(\d+)/
  for (const line of [item.text, ...item.details]) {
    const m = line.match(re)
    if (m) return Number(m[1])
  }
  return 0
}

function viaSuffix (source) {
  return source ? `, via ${source}` : ''
}

// meta: { author, commentId, date (YYYY-MM-DD), url }
// Returns { body, changed, error?, summary }
function applyCommand (body, cmd, meta) {
  const original = normalize(body)
  const parts = splitBody(original)
  const blocks = parts.heading ? parseSection(parts.section) : []
  const find = id => blocks.find(b => b.type === 'item' && b.id === id)
  const recorded = new RegExp(`issuecomment-${meta.commentId}\\b`).test(original)
  const fail = error => ({ body: original, changed: false, error, summary: error })
  const done = summary => {
    const next = render(parts, blocks)
    return { body: next, changed: next !== original, summary }
  }

  if (cmd.verb === 'ask') {
    if (recorded) return { body: original, changed: false, summary: 'Already recorded.' }
    if (!cmd.text) return fail('Add the question after `/ask`.')
    if (cmd.id && find(cmd.id)) return fail(`${cmd.id} already exists. Use a new ID, or \`/decide ${cmd.id} ...\` to answer it.`)
    const id = cmd.id || nextId(blocks)
    const details = []
    if (cmd.options) details.push(`  - Options: ${cmd.options}`)
    if (cmd.defaultOption) details.push(`  - Default: ${cmd.defaultOption}`)
    if (cmd.decideBy) details.push(`  - Decide by: ${cmd.decideBy}`)
    insertItem(blocks, {
      changed: true,
      details,
      id,
      status: cmd.blocking ? 'open, blocking' : 'open',
      text: `${cmd.text} ([asked by ${meta.author}](${meta.url})${viaSuffix(cmd.source)})`,
      type: 'item'
    })
    return done(`Added ${id}.`)
  }

  if (!cmd.text) return fail('Add the decision after the ID, for example `/decide Q2 Members only`.')
  const link = `([decided by ${meta.author}](${meta.url})${viaSuffix(cmd.source)})`
  let item = cmd.id ? find(cmd.id) : null

  if (!item) {
    if (cmd.id && !cmd.question) {
      return fail(`${cmd.id} isn't in the Questions & decisions section. Check the ID, or add a \`Question:\` line to record a new decision.`)
    }
    if (recorded) return { body: original, changed: false, summary: 'Already recorded.' }
    const id = cmd.id || nextId(blocks)
    item = cmd.question
      ? { details: [`  - **Decision:** ${cmd.text} ${link}`], id, text: cmd.question }
      : { details: [], id, text: `${cmd.text} ${link}` }
    insertItem(blocks, { ...item, changed: true, status: `decided ${meta.date}`, type: 'item' })
    return done(`Recorded ${id} as decided.`)
  }

  // Comment ids only grow, so an item holding this decision or a newer one is left alone.
  // That keeps re-runs idempotent and keeps hand edits to the decision text.
  if (decisionCommentId(item) >= Number(meta.commentId)) {
    return { body: original, changed: false, summary: 'Already recorded.' }
  }
  item.status = `decided ${meta.date}`
  item.details = item.details.filter(d => !DECIDED_DETAIL_RE.test(d))
  item.details.push(`  - **Decision:** ${cmd.text} ${link}`)
  item.changed = true
  return done(`Marked ${item.id} decided.`)
}

module.exports = {
  SECTION_HEADING,
  applyCommand,
  normalize,
  parseCommand,
  parseQuestions
}
