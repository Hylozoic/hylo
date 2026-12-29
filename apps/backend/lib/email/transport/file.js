// Writes each email to disk instead of sending it, for looking at emails in development.
const fs = require('fs')
const path = require('path')

const emailDir = () =>
  process.env.EMAIL_FILE_DIR || path.resolve(__dirname, '../../../tmp/emails')

async function send ({ attachments, from, headers, html, replyTo, subject, template, text, to }) {
  const dir = emailDir()
  fs.mkdirSync(dir, { recursive: true })
  const base = `${Date.now()}-${template || 'email'}-${String(to).replace(/[^A-Za-z0-9@._-]/g, '_')}`
  const htmlPath = path.join(dir, `${base}.html`)
  fs.writeFileSync(htmlPath, html)
  fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify({
    attachments: (attachments || []).map(a => a.filename),
    from,
    headers,
    replyTo,
    subject,
    template,
    text,
    to
  }, null, 2))
  if (process.env.NODE_ENV !== 'test') console.log(`Email "${subject}" written to ${htmlPath}`)
  return { path: htmlPath }
}

module.exports = { send }
