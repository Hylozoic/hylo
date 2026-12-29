import { parsePo } from '../../../../lib/email/po'
import { prepareSource, renderEmail } from '../../../../lib/email/render'
import { availableLocales, readTemplateSource, templateNames } from '../../../../lib/email/templates'

const PASSWORD_RESET_ID = 'tem_phRPHm3y6RHvRFww6Vc3VBVB'

describe('lib/email/render', () => {
  describe('every template in scripts/i18n', () => {
    // the raw email template takes its subject and body from the data, and its sample has neither
    const sampleFor = name => ({ body: 'A body', subject: 'A subject', ...readTemplateSource(name).sampleData })

    templateNames().forEach(name => {
      it(`renders ${name} in every locale`, () => {
        availableLocales().forEach(locale => {
          const { html, subject, text } = renderEmail(name, sampleFor(name), locale)
          const where = `${name} in ${locale}`
          expect(subject, `subject of ${where}`).to.not.equal('')
          expect(html, `html of ${where}`).to.not.equal('')
          expect(text, `text of ${where}`).to.not.equal('')
          expect(html + subject + text, where).to.not.match(/\{%|\{\{|%\([a-z_]+\)s/)
        })
      })
    })
  })

  describe('finding a template', () => {
    it('accepts a SendWithUs template id or a name', () => {
      expect(renderEmail(PASSWORD_RESET_ID, {}).name).to.equal('Password_Reset')
      expect(renderEmail('Password_Reset', {}).name).to.equal('Password_Reset')
    })

    it('accepts the id of the template an i18n template replaced', () => {
      // Email.js still sends purchase confirmations with the older template's id
      expect(renderEmail('tem_9gQQRW8XgygjQpGGxQKYGdMS', {}).name).to.equal('Purchase_Confirmation')
    })

    it('throws for a template with no source', () => {
      expect(() => renderEmail('tem_nope', {})).to.throw(/No email template source/)
    })
  })

  describe('translation', () => {
    it('translates subject, html and text into the locale', () => {
      const english = renderEmail(PASSWORD_RESET_ID, { login_url: 'https://hylo.com/reset' }, 'en-US')
      const spanish = renderEmail(PASSWORD_RESET_ID, { login_url: 'https://hylo.com/reset' }, 'es-ES')

      expect(english.subject).to.equal('Reset your Hylo password')
      expect(spanish.subject).to.equal('Restablece tu contraseña de Hylo')
      expect(spanish.html).to.contain('Restablece tu contraseña</a>')
      expect(spanish.text).to.contain('Restablece tu contraseña')
      expect(spanish.locale).to.equal('es-ES')
    })

    it('puts variables into translated text', () => {
      const data = { ...readTemplateSource('Join_Request_Notification').sampleData, requester_name: 'Ana' }
      const { subject } = renderEmail('Join_Request_Notification', data, 'es-ES')
      expect(subject).to.contain('Ana')
      expect(subject).to.contain(data.group_name)
      expect(subject).to.not.equal(renderEmail('Join_Request_Notification', data, 'en-US').subject)
    })

    it('uses another catalog for the same language, then English', () => {
      expect(renderEmail(PASSWORD_RESET_ID, {}, 'pt-PT').locale).to.equal('pt-BR')
      expect(renderEmail(PASSWORD_RESET_ID, {}, 'en-GB').locale).to.equal('en-US')
      expect(renderEmail(PASSWORD_RESET_ID, {}, 'xx-XX').subject).to.equal('Reset your Hylo password')
      expect(renderEmail(PASSWORD_RESET_ID, {}, undefined).subject).to.equal('Reset your Hylo password')
    })

    it('translates the shared footer', () => {
      expect(renderEmail(PASSWORD_RESET_ID, {}, 'es-ES').html).to.contain('Este correo enviado desde')
    })
  })

  describe('escaping', () => {
    const data = {
      ...readTemplateSource('Join_Request_Notification').sampleData,
      join_question_answers: [{ answer: '<script>alert(1)</script>', text: 'Why?' }],
      requester_name: 'Ana <b>&'
    }

    it('escapes data in html, including inside translated text', () => {
      const { html } = renderEmail('Join_Request_Notification', data, 'es-ES')
      expect(html).to.contain('Ana &lt;b&gt;&amp;')
      expect(html).to.contain('&lt;script&gt;alert(1)&lt;/script&gt;')
      expect(html).to.not.contain('<script>')
    })

    it('does not escape markup a macro produced, or escape twice', () => {
      const { html } = renderEmail('Join_Request_Notification', data, 'es-ES')
      expect(html).to.contain("<a class='actor-pill'")
      expect(html).to.not.contain('&amp;lt;')
    })

    it('does not escape the subject or the text part', () => {
      expect(renderEmail('Join_Request_Notification', data, 'en-US').subject).to.contain('Ana <b>&')
      expect(renderEmail(PASSWORD_RESET_ID, { login_url: 'https://hylo.com/r?a=1&b=2' }).text)
        .to.contain('https://hylo.com/r?a=1&b=2')
    })

    it('leaves values marked safe alone', () => {
      const { html } = renderEmail('Dumb_Template', { body: '<p>Hello <b>there</b></p>', subject: 'Hi' })
      expect(html).to.contain('<p>Hello <b>there</b></p>')
    })
  })

  describe('differences from Jinja', () => {
    it('treats an empty list as false', () => {
      const data = { ...readTemplateSource('Access_Expired').sampleData }
      const withOfferings = renderEmail('Access_Expired', { ...data, available_offerings: [{ name: 'Gold', price: '$5' }] })
      const withNone = renderEmail('Access_Expired', { ...data, available_offerings: [] })
      expect(withOfferings.html).to.contain('Available Options')
      expect(withNone.html).to.not.contain('Available Options')
    })

    it('supports str.format', () => {
      const data = { ...readTemplateSource('Group_Person_Invite').sampleData, group_name: 'Gardeners', message: 'Come and join {}' }
      expect(renderEmail('Group_Person_Invite', data).html).to.contain('Come and join Gardeners')
    })
  })

  describe('the text part', () => {
    it('comes from text.liquid when the template has one', () => {
      const data = readTemplateSource('Track_Completed').sampleData
      const { text } = renderEmail('Track_Completed', data, 'en-US')
      expect(text).to.contain('Congratulate Them!')
      expect(text).to.not.match(/<[a-z]/)
    })

    it('is made from the html otherwise, without the stylesheet', () => {
      const { text } = renderEmail(PASSWORD_RESET_ID, { login_url: 'https://hylo.com/reset' })
      expect(text).to.contain('Reset your password')
      expect(text).to.contain('https://hylo.com/reset')
      expect(text).to.not.contain('font-family')
    })
  })

  describe('prepareSource', () => {
    it('inlines snippets, whichever way the name is quoted', () => {
      ["{% snippet 'macro: actor_pill' %}", '{% snippet "macro: actor_pill" %}', '{% snippet footer_redesign %}']
        .forEach(tag => expect(prepareSource(tag)).to.not.contain('snippet'))
    })

    it('throws for a snippet that is not in the repo', () => {
      expect(() => prepareSource("{% snippet 'nope' %}")).to.throw(/Unknown email snippet "nope"/)
    })

    it('rejects expressions that Jinja does not allow in a trans block', () => {
      expect(() => prepareSource('{% trans %}Hi {{ user.name }}{% endtrans %}')).to.throw(/Unsupported expression/)
    })
  })

  describe('parsePo', () => {
    it('reads entries, continuation lines and escapes, and skips untranslated ones', () => {
      const catalog = parsePo([
        'msgid ""',
        'msgstr ""',
        '"Language: es-ES\\n"',
        '',
        '#, python-format',
        'msgid "Hi %(name)s"',
        'msgstr "Hola %(name)s"',
        '',
        'msgid ""',
        '"Two "',
        '"lines"',
        'msgstr ""',
        '"Dos \\"líneas\\"\\n"',
        '',
        'msgid "Untranslated"',
        'msgstr ""'
      ].join('\n'))

      expect(catalog).to.deep.equal({ 'Hi %(name)s': 'Hola %(name)s', 'Two lines': 'Dos "líneas"\n' })
    })
  })
})
