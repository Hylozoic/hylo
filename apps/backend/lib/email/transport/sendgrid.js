const path = require('path')

const CONTENT_TYPES = {
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain'
}

let client

function getClient () {
  if (!client) {
    if (!process.env.SENDGRID_API_KEY) throw new Error('SENDGRID_API_KEY is not set')
    client = require('@sendgrid/mail')
    client.setApiKey(process.env.SENDGRID_API_KEY)
  }
  return client
}

// The message in the shape SendGrid's v3 mail send takes. The template name goes out as a
// category and as the `hylo_template` custom argument, which come back on event webhooks.
function toSendGridMessage ({ attachments, from, headers, html, replyTo, subject, template, text, to }) {
  const message = {
    from: { email: from.address, name: from.name },
    html,
    subject,
    text,
    to
  }
  if (attachments && attachments.length > 0) {
    message.attachments = attachments.map(({ content, filename }) => ({
      content,
      disposition: 'attachment',
      filename,
      type: CONTENT_TYPES[path.extname(filename).toLowerCase()] || 'application/octet-stream'
    }))
  }
  if (headers && Object.keys(headers).length > 0) message.headers = headers
  if (replyTo) message.replyTo = replyTo
  if (template) {
    message.categories = [template]
    message.customArgs = { hylo_template: template }
  }
  return message
}

async function send (email) {
  const [response] = await getClient().send(toSendGridMessage(email))
  return { messageId: response && response.headers && response.headers['x-message-id'] }
}

module.exports = { send, toSendGridMessage }
