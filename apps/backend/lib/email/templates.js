// Finds the email template sources kept in scripts/i18n. Those files are also what gets
// uploaded to SendWithUs, so while both providers are in use there is one copy of every email.
const fs = require('fs')
const path = require('path')

const I18N_DIR = path.resolve(__dirname, '../../../../scripts/i18n')
const TEMPLATES_DIR = path.join(I18N_DIR, 'i18n-templates')
const SNIPPETS_DIR = path.join(I18N_DIR, 'snippets')
const LOCALES_DIR = path.join(I18N_DIR, 'sendwithus-locales')

const readIfExists = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null

let registry

// { byId: { 'tem_...': name }, names: Set } where name is the directory name without "_i18n".
// A template is reachable by the id of its SendWithUs template and, for emails that were
// re-created for i18n, by the id of the older template the code may still send with.
function loadRegistry () {
  if (registry) return registry
  const byId = {}
  const names = new Set()
  const dirOf = {}

  for (const dir of fs.readdirSync(TEMPLATES_DIR)) {
    const metadata = readIfExists(path.join(TEMPLATES_DIR, dir, 'metadata.json'))
    if (!metadata) continue
    const name = dir.replace(/_i18n$/, '')
    names.add(name)
    dirOf[name] = dir
    const { templateId } = JSON.parse(metadata)
    if (templateId) byId[templateId] = name
  }

  const mapping = JSON.parse(readIfExists(path.join(I18N_DIR, 'template-id-mapping.json')) || '{}')
  for (const [oldId, newId] of Object.entries(mapping)) {
    if (byId[newId] && !byId[oldId]) byId[oldId] = byId[newId]
  }

  registry = { byId, names, dirOf }
  return registry
}

// Accepts a SendWithUs template id or a template name; returns the name, or null when
// there is no source for it in the repo.
function resolveTemplateName (idOrName) {
  const { byId, names } = loadRegistry()
  if (byId[idOrName]) return byId[idOrName]
  if (names.has(idOrName)) return idOrName
  return null
}

function templateNames () {
  return Array.from(loadRegistry().names).sort()
}

function templateDir (name) {
  return path.join(TEMPLATES_DIR, loadRegistry().dirOf[name])
}

// { html, subject, text, sampleData }; text is null when the template has no text version.
function readTemplateSource (name) {
  const dir = templateDir(name)
  const sampleData = readIfExists(path.join(dir, 'template_data.json'))
  return {
    html: readIfExists(path.join(dir, 'html.liquid')),
    sampleData: sampleData ? JSON.parse(sampleData) : {},
    subject: readIfExists(path.join(dir, 'subject.liquid')),
    text: readIfExists(path.join(dir, 'text.liquid'))
  }
}

// SendWithUs snippet names look like "header_redesign" or "macro: post_card".
function snippetFileName (snippetName) {
  return snippetName.trim().replace(/:\s*/g, '_').replace(/\s+/g, '_') + '.liquid'
}

function readSnippet (snippetName) {
  return readIfExists(path.join(SNIPPETS_DIR, snippetFileName(snippetName)))
}

function availableLocales () {
  return fs.readdirSync(LOCALES_DIR).filter(f => f.endsWith('.po')).map(f => f.replace(/\.po$/, ''))
}

function readLocale (locale) {
  return readIfExists(path.join(LOCALES_DIR, `${locale}.po`))
}

module.exports = {
  availableLocales,
  readLocale,
  readSnippet,
  readTemplateSource,
  resolveTemplateName,
  snippetFileName,
  templateDir,
  templateNames,
  SNIPPETS_DIR,
  TEMPLATES_DIR
}
