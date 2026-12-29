#!/usr/bin/env node

// Renders every email template with its sample data so the result can be read in a browser.
//
//   yarn email:preview                     # every template, in English
//   yarn email:preview es-ES fr-FR         # in these locales
//   yarn email:preview all                 # in every locale that has a catalog
//
// Writes to apps/backend/tmp/email-previews and prints the path of the index page.

const fs = require('fs')
const path = require('path')
const { renderEmail } = require('../lib/email/render')
const { availableLocales, readTemplateSource, templateNames } = require('../lib/email/templates')

const OUT_DIR = path.resolve(__dirname, '../tmp/email-previews')

const escapeHtml = str => String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function main () {
  const requested = process.argv.slice(2)
  const locales = requested.includes('all') ? availableLocales().sort() : requested.length > 0 ? requested : ['en-US']

  fs.rmSync(OUT_DIR, { force: true, recursive: true })
  fs.mkdirSync(OUT_DIR, { recursive: true })

  const rows = []
  let failures = 0
  for (const name of templateNames()) {
    // the raw email template takes its subject and body from the data
    const data = { body: '<p>Sample body</p>', subject: 'Sample subject', ...readTemplateSource(name).sampleData }
    for (const locale of locales) {
      try {
        const { html, subject, text } = renderEmail(name, data, locale)
        const base = `${name}.${locale}`
        fs.writeFileSync(path.join(OUT_DIR, `${base}.html`), html)
        fs.writeFileSync(path.join(OUT_DIR, `${base}.txt`), `Subject: ${subject}\n\n${text}\n`)
        rows.push(`<tr><td>${name}</td><td>${locale}</td><td><a href="${base}.html">${escapeHtml(subject)}</a></td><td><a href="${base}.txt">text</a></td></tr>`)
      } catch (err) {
        failures++
        rows.push(`<tr><td>${name}</td><td>${locale}</td><td colspan="2" style="color: #b00">${escapeHtml(err.message)}</td></tr>`)
        console.error(`${name} (${locale}): ${err.message}`)
      }
    }
  }

  const index = path.join(OUT_DIR, 'index.html')
  fs.writeFileSync(index, `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Email previews</title>
<style>body { font-family: sans-serif; margin: 2em; } td { padding: 4px 12px; border-bottom: 1px solid #ddd; }</style></head>
<body><h1>Email previews</h1><table>
<tr><th align="left">Template</th><th align="left">Locale</th><th align="left">Subject</th><th></th></tr>
${rows.join('\n')}
</table></body></html>\n`)

  console.log(`${rows.length - failures} emails rendered${failures ? `, ${failures} failed` : ''}: ${index}`)
  if (failures) process.exitCode = 1
}

main()
