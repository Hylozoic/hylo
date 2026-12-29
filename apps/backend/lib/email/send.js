// Sends an email rendered from the sources in this repo, in place of asking SendWithUs to
// render and relay it. Takes the options Email.js builds for SendWithUs.
const { hasEmailTemplate, renderEmail } = require('./render')
const { resolveTemplateName } = require('./templates')
const { getTransport } = require('./transport')

const listFromEnv = name =>
  (process.env[name] || '').split(',').map(entry => entry.trim()).filter(Boolean)

const isListed = (list, templateId) =>
  list.includes(templateId) || list.includes(resolveTemplateName(templateId))

/**
 * Whether this template is rendered here or by SendWithUs.
 *
 * EMAIL_PROVIDER=native renders every template that has a source in the repo, apart from
 * those named in SENDWITHUS_EMAIL_TEMPLATES. Otherwise only the templates named in
 * NATIVE_EMAIL_TEMPLATES are. Both lists take template names or SendWithUs template ids,
 * separated by commas, so one email at a time can be moved over or moved back.
 */
function usesNativeEmail (templateId) {
  if (!hasEmailTemplate(templateId)) return false
  if (process.env.EMAIL_PROVIDER === 'native') {
    return !isListed(listFromEnv('SENDWITHUS_EMAIL_TEMPLATES'), templateId)
  }
  return isListed(listFromEnv('NATIVE_EMAIL_TEMPLATES'), templateId)
}

/**
 * @param {object} opts - SendWithUs send options: email_id, recipient.address, email_data,
 *   locale, sender { address, name, reply_to }, headers, files [{ id, data }]
 * @throws an error with `stage` set to 'render' or 'transport'
 */
async function sendNativeEmail (opts) {
  let rendered
  try {
    rendered = renderEmail(opts.email_id, opts.email_data, opts.locale)
    if (!rendered.subject) throw new Error('The email has no subject')
  } catch (err) {
    err.stage = 'render'
    throw err
  }

  const sender = opts.sender || {}
  try {
    return await getTransport().send({
      attachments: (opts.files || []).map(file => ({ content: file.data, filename: file.id })),
      from: { address: sender.address, name: sender.name },
      headers: opts.headers,
      html: rendered.html,
      replyTo: sender.reply_to,
      subject: rendered.subject,
      template: rendered.name,
      text: rendered.text,
      to: opts.recipient.address
    })
  } catch (err) {
    err.stage = 'transport'
    throw err
  }
}

module.exports = { sendNativeEmail, usesNativeEmail }
