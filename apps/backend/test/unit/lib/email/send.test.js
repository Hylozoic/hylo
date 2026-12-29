import fs from 'fs'
import os from 'os'
import path from 'path'
import { sendNativeEmail, usesNativeEmail } from '../../../../lib/email/send'
import { transportName } from '../../../../lib/email/transport'
import { toSendGridMessage } from '../../../../lib/email/transport/sendgrid'

const PASSWORD_RESET_ID = 'tem_phRPHm3y6RHvRFww6Vc3VBVB'
const ENV_KEYS = [
  'EMAIL_FILE_DIR', 'EMAIL_PROVIDER', 'EMAIL_TRANSPORT', 'NATIVE_EMAIL_TEMPLATES', 'NODE_ENV',
  'SENDGRID_API_KEY', 'SENDWITHUS_EMAIL_TEMPLATES'
]

describe('lib/email/send', () => {
  let previousEnv

  beforeEach(() => {
    previousEnv = {}
    ENV_KEYS.forEach(key => {
      previousEnv[key] = process.env[key]
      if (key !== 'NODE_ENV') delete process.env[key]
    })
  })

  afterEach(() => {
    ENV_KEYS.forEach(key => {
      if (previousEnv[key] === undefined) delete process.env[key]
      else process.env[key] = previousEnv[key]
    })
  })

  describe('usesNativeEmail', () => {
    it('is false for every template by default', () => {
      expect(usesNativeEmail(PASSWORD_RESET_ID)).to.equal(false)
    })

    it('is true for templates listed by name or id in NATIVE_EMAIL_TEMPLATES', () => {
      process.env.NATIVE_EMAIL_TEMPLATES = 'Welcome_to_Hylo, Password_Reset'
      expect(usesNativeEmail(PASSWORD_RESET_ID)).to.equal(true)
      expect(usesNativeEmail('tem_cPYpXw7d9pCdm6M8QmtPvPGG')).to.equal(false)

      process.env.NATIVE_EMAIL_TEMPLATES = PASSWORD_RESET_ID
      expect(usesNativeEmail(PASSWORD_RESET_ID)).to.equal(true)
    })

    it('is true for every template with a source when EMAIL_PROVIDER=native', () => {
      process.env.EMAIL_PROVIDER = 'native'
      expect(usesNativeEmail(PASSWORD_RESET_ID)).to.equal(true)
      expect(usesNativeEmail('tem_cPYpXw7d9pCdm6M8QmtPvPGG')).to.equal(true)
    })

    it('leaves templates named in SENDWITHUS_EMAIL_TEMPLATES with SendWithUs', () => {
      process.env.EMAIL_PROVIDER = 'native'
      process.env.SENDWITHUS_EMAIL_TEMPLATES = 'Password_Reset'
      expect(usesNativeEmail(PASSWORD_RESET_ID)).to.equal(false)
      expect(usesNativeEmail('tem_cPYpXw7d9pCdm6M8QmtPvPGG')).to.equal(true)
    })

    it('is false for a template with no source in the repo, whatever the settings', () => {
      process.env.EMAIL_PROVIDER = 'native'
      process.env.NATIVE_EMAIL_TEMPLATES = 'tem_no_source'
      expect(usesNativeEmail('tem_no_source')).to.equal(false)
    })
  })

  describe('transportName', () => {
    it('delivers nothing in tests unless told otherwise', () => {
      process.env.SENDGRID_API_KEY = 'SG.test'
      expect(transportName()).to.equal('none')
      process.env.EMAIL_TRANSPORT = 'file'
      expect(transportName()).to.equal('file')
    })

    it('uses SendGrid when there is a key, and files in development without one', () => {
      process.env.NODE_ENV = 'development'
      expect(transportName()).to.equal('file')
      process.env.SENDGRID_API_KEY = 'SG.test'
      expect(transportName()).to.equal('sendgrid')
    })

    it('refuses to guess in production without a key', () => {
      process.env.NODE_ENV = 'production'
      expect(() => transportName()).to.throw(/No email transport/)
    })

    it('rejects an unknown transport', () => {
      process.env.EMAIL_TRANSPORT = 'pigeon'
      expect(() => transportName()).to.throw(/Unknown EMAIL_TRANSPORT/)
    })
  })

  describe('sendNativeEmail', () => {
    let dir

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hylo-email-test-'))
      process.env.EMAIL_FILE_DIR = dir
      process.env.EMAIL_TRANSPORT = 'file'
    })

    afterEach(() => fs.rmSync(dir, { force: true, recursive: true }))

    const opts = {
      email_data: { login_url: 'https://hylo.com/reset' },
      email_id: PASSWORD_RESET_ID,
      files: [{ data: 'aGVsbG8=', id: 'export.csv' }],
      headers: { 'X-Auto-Response-Suppress': 'All' },
      locale: 'es-ES',
      recipient: { address: 'someone@example.com' },
      sender: { address: 'team@hylo.com', name: 'The Team at Hylo', reply_to: 'reply@hylo.com' }
    }

    it('renders the template and hands the email to the transport', async () => {
      await sendNativeEmail(opts)

      const files = fs.readdirSync(dir)
      const html = fs.readFileSync(path.join(dir, files.find(f => f.endsWith('.html'))), 'utf8')
      const meta = JSON.parse(fs.readFileSync(path.join(dir, files.find(f => f.endsWith('.json'))), 'utf8'))

      expect(html).to.contain('https://hylo.com/reset')
      expect(meta).to.deep.include({
        attachments: ['export.csv'],
        from: { address: 'team@hylo.com', name: 'The Team at Hylo' },
        headers: { 'X-Auto-Response-Suppress': 'All' },
        replyTo: 'reply@hylo.com',
        subject: 'Restablece tu contraseña de Hylo',
        template: 'Password_Reset',
        to: 'someone@example.com'
      })
      expect(meta.text).to.contain('https://hylo.com/reset')
    })

    it('marks a rendering failure', async () => {
      const error = await sendNativeEmail({ ...opts, email_id: 'tem_no_source' }).catch(err => err)
      expect(error.stage).to.equal('render')
    })

    it('treats an email without a subject as a rendering failure', async () => {
      const error = await sendNativeEmail({ ...opts, email_data: { body: 'hi' }, email_id: 'Dumb_Template' }).catch(err => err)
      expect(error.stage).to.equal('render')
      expect(fs.readdirSync(dir)).to.deep.equal([])
    })

    it('marks a delivery failure', async () => {
      process.env.EMAIL_TRANSPORT = 'pigeon'
      const error = await sendNativeEmail(opts).catch(err => err)
      expect(error.stage).to.equal('transport')
    })
  })

  describe('toSendGridMessage', () => {
    it('builds a SendGrid message tagged with the template', () => {
      expect(toSendGridMessage({
        attachments: [{ content: 'aGVsbG8=', filename: 'members.csv' }],
        from: { address: 'team@hylo.com', name: 'The Team at Hylo' },
        headers: { Precedence: 'bulk' },
        html: '<p>Hi</p>',
        replyTo: 'reply@hylo.com',
        subject: 'Hi',
        template: 'Welcome_to_Hylo',
        text: 'Hi',
        to: 'someone@example.com'
      })).to.deep.equal({
        attachments: [{ content: 'aGVsbG8=', disposition: 'attachment', filename: 'members.csv', type: 'text/csv' }],
        categories: ['Welcome_to_Hylo'],
        customArgs: { hylo_template: 'Welcome_to_Hylo' },
        from: { email: 'team@hylo.com', name: 'The Team at Hylo' },
        headers: { Precedence: 'bulk' },
        html: '<p>Hi</p>',
        replyTo: 'reply@hylo.com',
        subject: 'Hi',
        text: 'Hi',
        to: 'someone@example.com'
      })
    })

    it('leaves out what the email does not have', () => {
      expect(Object.keys(toSendGridMessage({
        from: { address: 'team@hylo.com', name: 'The Team at Hylo' },
        html: '<p>Hi</p>',
        subject: 'Hi',
        text: 'Hi',
        to: 'someone@example.com'
      })).sort()).to.deep.equal(['from', 'html', 'subject', 'text', 'to'])
    })
  })
})
