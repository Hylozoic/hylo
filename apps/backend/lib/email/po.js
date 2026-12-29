// A reader for the gettext catalogs in scripts/i18n/sendwithus-locales. They only use
// msgid/msgstr pairs (no plurals or contexts), so that is all this understands.

const unescape = str => str.replace(/\\(n|t|r|"|\\)/g, (_, c) =>
  ({ n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\' }[c]))

// Returns { msgid: msgstr }, leaving out untranslated entries and the header (empty msgid).
function parsePo (content) {
  const catalog = {}
  let msgid = null
  let msgstr = null
  let current = null

  const flush = () => {
    if (msgid && msgstr) catalog[msgid] = msgstr
    msgid = null
    msgstr = null
    current = null
  }

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.startsWith('msgid ')) {
      flush()
      current = 'msgid'
      msgid = unescape(line.slice(6).trim().replace(/^"|"$/g, ''))
    } else if (line.startsWith('msgstr ')) {
      current = 'msgstr'
      msgstr = unescape(line.slice(7).trim().replace(/^"|"$/g, ''))
    } else if (line.startsWith('"') && current) {
      const more = unescape(line.replace(/^"|"$/g, ''))
      if (current === 'msgid') msgid += more
      else msgstr += more
    } else if (line === '' || line.startsWith('#')) {
      if (current === 'msgstr') flush()
    }
  }
  flush()
  return catalog
}

module.exports = { parsePo }
