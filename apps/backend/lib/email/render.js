// Renders the SendWithUs template sources in scripts/i18n ourselves, so an email can be
// sent without SendWithUs. The sources are Jinja2 as SendWithUs runs it: `{% trans %}` blocks
// translated from the gettext catalogs, and `{% snippet %}` for shared pieces. Nunjucks covers
// the rest of the syntax; the differences that matter are handled here.
const nunjucks = require('nunjucks')
const { htmlToText } = require('html-to-text')
const { parsePo } = require('./po')
const {
  availableLocales, readLocale, readSnippet, readTemplateSource, resolveTemplateName
} = require('./templates')

const DEFAULT_LOCALE = 'en-US'
const LOCALE_KEY = '__email_locale'
const MAX_SNIPPET_DEPTH = 5

// Old snippets that have been replaced by a newer one with the same job.
const SNIPPET_ALIASES = { footer: 'footer_redesign' }

const SNIPPET_TAG = /\{%-?\s*snippet\s+(?:'([^']+)'|"([^"]+)"|([^\s%]+))\s*-?%\}/g
const TRANS_BLOCK = /\{%-?\s*trans\s*-?%\}([\s\S]*?)\{%-?\s*endtrans\s*-?%\}/g
const TRANS_VARIABLE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g

// Every msgid found in a template, in the order found. Compiled templates refer to a msgid
// by its position here, which avoids quoting arbitrary copy inside a template expression.
const msgids = []
const msgidIndex = new Map()

const collapse = str => str.replace(/\s+/g, ' ').trim()

function expandSnippets (source, depth = 0) {
  if (depth > MAX_SNIPPET_DEPTH) throw new Error('Email snippets are nested too deeply')
  return source.replace(SNIPPET_TAG, (_, single, double, bare) => {
    const requested = single || double || bare
    const name = SNIPPET_ALIASES[requested] || requested
    const snippet = readSnippet(name)
    if (snippet === null) throw new Error(`Unknown email snippet "${requested}"`)
    return expandSnippets(snippet, depth + 1)
  })
}

// `{% trans %}Hi {{ name }}{% endtrans %}` becomes `{{ _t(n, {"name": name}) }}`, where n
// points at the msgid "Hi %(name)s", the form the catalogs use.
function convertTransBlocks (source) {
  return source.replace(TRANS_BLOCK, (_, body) => {
    const variables = []
    const msgid = body.replace(/%/g, '%%').replace(TRANS_VARIABLE, (_, name) => {
      if (!variables.includes(name)) variables.push(name)
      return `%(${name})s`
    })
    if (/\{\{|\{%/.test(msgid)) {
      throw new Error(`Unsupported expression inside a trans block: ${collapse(body).slice(0, 80)}`)
    }
    if (!msgidIndex.has(msgid)) {
      msgidIndex.set(msgid, msgids.length)
      msgids.push(msgid)
    }
    const args = variables.map(name => `"${name}": ${name}`).join(', ')
    return `{{ _t(${msgidIndex.get(msgid)}, {${args}}) }}`
  })
}

// Python's str.format, which JavaScript strings do not have.
const convertPythonCalls = source =>
  source.replace(/([A-Za-z_][A-Za-z0-9_.]*)\.format\(/g, 'pyformat($1, ')

const prepareSource = source => convertPythonCalls(convertTransBlocks(expandSnippets(source)))

const catalogs = {}

// The catalog for a locale: the exact one, else another for the same language (pt-PT reads
// pt-BR), else English. Each has a second index that ignores whitespace differences.
function catalogFor (locale) {
  if (catalogs[locale]) return catalogs[locale]
  const available = availableLocales()
  const language = String(locale || '').split('-')[0]
  const match = available.includes(locale)
    ? locale
    : available.find(l => l.split('-')[0] === language) || DEFAULT_LOCALE
  if (!catalogs[match]) {
    const exact = parsePo(readLocale(match) || '')
    const loose = {}
    for (const [msgid, msgstr] of Object.entries(exact)) loose[collapse(msgid)] = msgstr
    catalogs[match] = { exact, locale: match, loose }
  }
  catalogs[locale] = catalogs[match]
  return catalogs[locale]
}

function translate (msgid, locale) {
  const { exact, loose } = catalogFor(locale)
  if (exact[msgid] !== undefined) return exact[msgid]
  const found = loose[collapse(msgid)]
  if (found === undefined) return msgid
  // matched apart from whitespace: keep the spacing the template had around the text
  const leading = msgid.match(/^\s*/)[0]
  const trailing = msgid.match(/\s*$/)[0]
  return leading + collapse(found) + trailing
}

function createEnvironment (escapeHtml) {
  const env = new nunjucks.Environment(null, { autoescape: escapeHtml })

  // Called with the render context as `this`, which is where the locale comes from.
  env.addGlobal('_t', function (index, variables) {
    const translated = translate(msgids[index], this.lookup(LOCALE_KEY))
    const text = translated.replace(/%\(([A-Za-z_][A-Za-z0-9_]*)\)s|%%/g, (match, name) => {
      if (match === '%%') return '%'
      const value = variables[name]
      if (value === undefined || value === null) return ''
      if (!escapeHtml || value instanceof nunjucks.runtime.SafeString) return String(value)
      return nunjucks.lib.escape(String(value))
    })
    return escapeHtml ? new nunjucks.runtime.SafeString(text) : text
  })

  env.addGlobal('pyformat', (str, ...args) => {
    if (typeof str !== 'string') return str
    let next = 0
    return str.replace(/\{(\d*)\}/g, (_, position) => {
      const value = args[position === '' ? next++ : Number(position)]
      return value === undefined || value === null ? '' : String(value)
    })
  })

  return env
}

const environments = { html: createEnvironment(true), text: createEnvironment(false) }
const compiled = {}

function compile (name, part, source, mode) {
  const key = `${name}:${part}`
  if (!compiled[key]) {
    compiled[key] = new nunjucks.Template(prepareSource(source), environments[mode], key, true)
  }
  return compiled[key]
}

// Jinja treats empty lists and dicts as false; JavaScript does not. Templates rely on it
// (`{% if posts %}`), so empty collections are passed as null, which loops and `|length`
// both handle.
function pythonize (value) {
  if (Array.isArray(value)) return value.length === 0 ? null : value.map(pythonize)
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const keys = Object.keys(value)
    if (keys.length === 0) return null
    const result = {}
    for (const key of keys) result[key] = pythonize(value[key])
    return result
  }
  return value
}

const tidyText = text =>
  text.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()

const textFromHtml = html => htmlToText(html, {
  selectors: [
    { selector: 'a', options: { hideLinkHrefIfSameAsText: true } },
    { selector: 'img', format: 'skip' }
  ],
  wordwrap: false
})

/**
 * Renders one email.
 *
 * @param {string} template - SendWithUs template id or template name (e.g. 'Password_Reset')
 * @param {object} data - the email_data the template was written for
 * @param {string} [locale] - recipient locale, e.g. 'es-ES'
 * @returns {{ html: string, locale: string, name: string, subject: string, text: string }}
 */
function renderEmail (template, data = {}, locale = DEFAULT_LOCALE) {
  const name = resolveTemplateName(template)
  if (!name) throw new Error(`No email template source for "${template}"`)

  const source = readTemplateSource(name)
  const context = { ...(pythonize(data) || {}), [LOCALE_KEY]: locale }

  const html = compile(name, 'html', source.html, 'html').render(context)
  const subject = collapse(compile(name, 'subject', source.subject || '', 'text').render(context))
  const text = source.text && source.text.trim()
    ? tidyText(compile(name, 'text', source.text, 'text').render(context))
    : tidyText(textFromHtml(html))

  return { html, locale: catalogFor(locale).locale, name, subject, text }
}

function hasEmailTemplate (template) {
  return !!resolveTemplateName(template)
}

module.exports = { hasEmailTemplate, prepareSource, renderEmail, translate }
