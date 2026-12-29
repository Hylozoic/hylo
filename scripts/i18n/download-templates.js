#!/usr/bin/env node

/**
 * Compares the template and snippet sources in this directory with what is published in
 * SendWithUs, and optionally overwrites them with the published copy.
 *
 *   node scripts/i18n/download-templates.js            # report what differs
 *   node scripts/i18n/download-templates.js --write    # update the files in the repo
 *   node scripts/i18n/download-templates.js --write --template tem_abc --name Some_Email
 *                                                      # add a template that has no source yet
 *
 * The backend renders these sources itself (apps/backend/lib/email), so they have to match
 * what SendWithUs sends before a template is switched over. Needs a production SENDWITHUS_KEY:
 * the API refuses test keys.
 */

const fs = require('fs')
const path = require('path')
const { createClient, getSnippets, getTemplateVersion, getTemplateVersions } = require('./sendwithus-client')

const TEMPLATES_DIR = path.resolve(__dirname, 'i18n-templates')
const SNIPPETS_DIR = path.resolve(__dirname, 'snippets')
const SOURCE_LOCALE = 'en-US'
const PARTS = { html: 'html.liquid', subject: 'subject.liquid', text: 'text.liquid' }

const readIfExists = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
const normalize = str => (str || '').replace(/\r\n/g, '\n').trim()

// "macro: post_card" is kept as macro_post_card.liquid (as apps/backend/lib/email/templates.js reads it)
const snippetFileName = name => name.trim().replace(/:\s*/g, '_').replace(/\s+/g, '_') + '.liquid'

function parseArgs (argv) {
  const args = { name: null, template: null, write: false }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--write') args.write = true
    else if (argv[i] === '--template') args.template = argv[++i]
    else if (argv[i] === '--name') args.name = argv[++i]
    else throw new Error(`Unknown argument ${argv[i]}`)
  }
  if (args.template && !args.name) throw new Error('--template needs --name <Directory_Name>')
  return args
}

// The published version, else the one changed most recently.
function pickLiveVersion (versions) {
  if (!Array.isArray(versions) || versions.length === 0) return null
  return versions.find(v => v.published) ||
    versions.slice().sort((a, b) => (b.modified || 0) - (a.modified || 0))[0]
}

// Returns the names of the parts that differ, after writing them when asked to.
function syncFiles (dir, published, write) {
  const changed = []
  for (const [part, file] of Object.entries(PARTS)) {
    const target = path.join(dir, file)
    if (normalize(published[part]) === normalize(readIfExists(target))) continue
    changed.push(part)
    if (!write) continue
    if (normalize(published[part])) fs.writeFileSync(target, published[part])
    else if (fs.existsSync(target)) fs.unlinkSync(target)
  }
  return changed
}

async function syncTemplate ({ dir, templateId }, client, write) {
  const version = pickLiveVersion(await getTemplateVersions(templateId, SOURCE_LOCALE, client))
  if (!version) throw new Error('no versions')
  const published = await getTemplateVersion(templateId, version.id, SOURCE_LOCALE, client)
  const changed = syncFiles(dir, published, write)

  if (write && changed.length > 0) {
    const metadataPath = path.join(dir, 'metadata.json')
    const metadata = JSON.parse(readIfExists(metadataPath) || '{}')
    fs.writeFileSync(metadataPath, JSON.stringify({
      ...metadata,
      templateId,
      versionId: version.id,
      versionName: version.name,
      locale: SOURCE_LOCALE,
      downloadedAt: new Date().toISOString()
    }, null, 2) + '\n')
  }
  return { changed, version: version.name }
}

async function syncSnippets (client, write) {
  const results = []
  for (const snippet of await getSnippets(client)) {
    const target = path.join(SNIPPETS_DIR, snippetFileName(snippet.name))
    const differs = normalize(snippet.body) !== normalize(readIfExists(target))
    if (differs && write) {
      fs.mkdirSync(SNIPPETS_DIR, { recursive: true })
      fs.writeFileSync(target, snippet.body)
    }
    results.push({ differs, isNew: !fs.existsSync(target) && !write, name: snippet.name })
  }
  return results
}

function templatesInRepo () {
  return fs.readdirSync(TEMPLATES_DIR).map(name => {
    const dir = path.join(TEMPLATES_DIR, name)
    const metadata = JSON.parse(readIfExists(path.join(dir, 'metadata.json')) || '{}')
    return { dir, name, templateId: metadata.templateId }
  })
}

async function main () {
  const args = parseArgs(process.argv.slice(2))
  const client = createClient()
  let differences = 0

  let templates = templatesInRepo()
  if (args.template) {
    const dir = path.join(TEMPLATES_DIR, args.name.endsWith('_i18n') ? args.name : `${args.name}_i18n`)
    if (args.write) fs.mkdirSync(dir, { recursive: true })
    templates = [{ dir, name: path.basename(dir), templateId: args.template }]
  }

  console.log('Templates')
  for (const template of templates) {
    if (!template.templateId) {
      console.log(`  ?  ${template.name}: no templateId in metadata.json, skipped`)
      continue
    }
    try {
      const { changed, version } = await syncTemplate(template, client, args.write)
      if (changed.length > 0) differences++
      console.log(changed.length > 0
        ? `  ≠  ${template.name}: ${changed.join(', ')} ${args.write ? 'updated from' : 'differ from'} "${version}"`
        : `  =  ${template.name}`)
    } catch (err) {
      differences++
      console.log(`  !  ${template.name}: ${err.message}`)
    }
  }

  if (!args.template) {
    console.log('\nSnippets')
    for (const { differs, isNew, name } of await syncSnippets(client, args.write)) {
      if (differs) differences++
      const state = !differs ? '=' : '≠'
      const note = !differs ? '' : args.write ? ': updated' : isNew ? ': not in the repo' : ': differs'
      console.log(`  ${state}  ${name}${note}`)
    }
  }

  if (differences > 0 && !args.write) {
    console.log(`\n${differences} differ. Run again with --write to update the repo, then review the diff.`)
    process.exitCode = 1
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(err.statusCode === 403
      ? 'SendWithUs refused the key (403). This needs a production key, not a test_ key.'
      : err)
    process.exit(1)
  })
}

module.exports = { pickLiveVersion, snippetFileName, syncFiles }
