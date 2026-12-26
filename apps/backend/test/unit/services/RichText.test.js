/* eslint-disable no-unused-expressions */
import '../../setup'
import Frontend from '../../../api/services/Frontend'
import * as RichText from '../../../api/services/RichText'

const prefix = Frontend.Route.prefix

describe('RichText', function () {
  describe('processHTML', () => {
    it('leaves long link text intact', () => {
      const processResult = RichText.processHTML(
        '<a href="https://hylo.com/0123456789001234567890012345678900123456789001234567890">https://hylo.com/0123456789001234567890012345678900123456789001234567890</a>'
      )
      expect(processResult).to.equal(
        '<a href="https://hylo.com/0123456789001234567890012345678900123456789001234567890" class="hylo-link">https://hylo.com/0123456789001234567890012345678900123456789001234567890</a>'
      )
    })

    it('Aligns legacy HTML content to deliver a result consistent to current HTML format', () => {
      const processResult = RichText.processHTML(
        '<a data-entity-type="mention" data-user-id="99999">Person 9999</a>' +
        '<a data-entity-type="#mention" data-search="my-topic">#my-topic</a>'
      )

      expect(processResult).to.equal(
        '<span class="mention" data-type="mention" data-id="99999" data-label="Person 9999">Person 9999</span>' +
        '<span class="topic" data-type="topic" data-id="my-topic" data-label="#my-topic">#my-topic</span>'
      )
    })

    it('adds "mention-current-user" CSS class to mentions for a provider user id', () => {
      const processResult = RichText.processHTML(
        '<span class="mention" data-id="12">Test User</span>',
        { forUserId: '12' }
      )

      expect(processResult).to.equal(
        '<span class="mention mention-current-user" data-id="12">Test User</span>'
      )
    })

    it('returns empty string if called without text', () => {
      expect(RichText.processHTML()).to.equal('')
    })

    it('allows whitelist to be undefined', () => {
      expect(RichText.processHTML('foo')).to.equal('foo')
    })

    it('removes tags not on a whitelist', () => {
      const expected = 'Wombats are great.<div>They poop square.</div>'
      const unsafe = 'Wombats are great.<em>So great.</em><div>They poop square.</div>'
      const actual = RichText.processHTML(unsafe, { insaneOptions: { allowedTags: ['div'] } })
      expect(actual).to.equal(expected)
    })

    it('removes attributes not on a whitelist', () => {
      const expected = '<p id="wombat-data">Wombats are great.</p>'
      const unsafe = '<p id="wombat-data" class="main-wombat">Wombats are great.</p>'
      const actual = RichText.processHTML(unsafe, { insaneOptions: { allowTags: ['p'], allowedAttributes: { p: ['id'] } } })
      expect(actual).to.equal(expected)
    })

    it('only keeps YouTube and Vimeo iframes', () => {
      const actual = RichText.processHTML(
        '<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe><iframe src="https://evil.example/"></iframe>'
      )
      expect(actual).to.equal('<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>')
    })

    it('keeps underline and strikethrough', () => {
      const html = '<p><u>underlined</u> and <s>struck</s></p>'
      expect(RichText.processHTML(html)).to.equal(html)
    })
  })

  describe('sanitizeHTML', () => {
    it('strips scripts, event handlers and javascript: links', () => {
      const actual = RichText.sanitizeHTML(
        '<p>Hi<script>alert(1)</script></p><img src="x" onerror="alert(2)"><a href="javascript:alert(3)">x</a>'
      )
      expect(actual).to.equal('<p>Hi</p><img src="x"/><a>x</a>')
    })

    it('keeps YouTube and Vimeo embeds and drops other video sources', () => {
      const actual = RichText.sanitizeHTML(
        '<video data-type="embed" src="https://player.vimeo.com/video/70509133"></video>' +
        '<video data-type="embed" src="javascript:alert(1)"></video>' +
        '<iframe src="https://evil.example/"></iframe>'
      )
      expect(actual).to.equal('<video data-type="embed" src="https://player.vimeo.com/video/70509133"></video>')
    })

    it('keeps underline and strikethrough', () => {
      const html = '<p><u>underlined</u> and <s>struck</s></p>'
      expect(RichText.sanitizeHTML(html)).to.equal(html)
    })

    it('returns empty values unchanged', () => {
      expect(RichText.sanitizeHTML(null)).to.equal(null)
    })
  })

  describe('sanitizeIfHTML', () => {
    it('sanitizes content that has HTML tags', () => {
      expect(RichText.sanitizeIfHTML('<p>Hi<script>alert(1)</script></p>')).to.equal('<p>Hi</p>')
      expect(RichText.sanitizeIfHTML('Hi <img src="x" onerror="alert(1)">')).to.equal('Hi <img src="x"/>')
    })

    it('keeps the text after other angle brackets when legacy text also has tags', () => {
      expect(RichText.sanitizeIfHTML('We <3 you, <strong>write</strong> to <hi@example.org> soon'))
        .to.equal('We &lt;3 you, <strong>write</strong> to &lt;hi@example.org> soon')
    })

    it('returns plain text and markdown as stored', () => {
      const text = 'We <3 **this** & that.\n\nWrite to <hi@example.org> or see <https://example.org>'
      expect(RichText.sanitizeIfHTML(text)).to.equal(text)
      expect(RichText.sanitizeIfHTML(null)).to.equal(null)
    })
  })

  describe('.qualifyLinks', function () {
    it('turns relative links into fully-qualified links', function () {
      // Note: This text is legacy, e.g. `data-search` vs `data-label`, `data-user-id` vs `data-id`, etc
      const text = '<p>a paragraph, and of course <span href="/all/members/5942" class="mention" data-type="mention" data-id="5942" data-label="Minda Myers">Minda Myers</span>&nbsp;' +
        '<span href="/all/members/8781" class="mention" data-type="mention" data-id="8781" data-label="Ray Hylo">Ray Hylo</span>' +
        '<span href="/all/topics/boom" class="topic" data-type="topic" data-id="boom" data-label="#boom">#boom</span>.</p><p>danke</p>'
      const expectedWithGroupSlug = `<p>a paragraph, and of course <a href="${prefix}/groups/my-group-slug/members/5942" class="mention" data-type="mention" data-id="5942" data-label="Minda Myers">Minda Myers</a>&nbsp;` +
        `<a href="${prefix}/groups/my-group-slug/members/8781" class="mention" data-type="mention" data-id="8781" data-label="Ray Hylo">Ray Hylo</a>` +
        `<a href="${prefix}/groups/my-group-slug/topics/boom" class="topic" data-type="topic" data-id="boom" data-label="#boom">#boom</a>.</p><p>danke</p>`
      const expectedWithoutGroupSlug = `<p>a paragraph, and of course <a href="${prefix}/all/members/5942" class="mention" data-type="mention" data-id="5942" data-label="Minda Myers">Minda Myers</a>&nbsp;` +
        `<a href="${prefix}/all/members/8781" class="mention" data-type="mention" data-id="8781" data-label="Ray Hylo">Ray Hylo</a>` +
        `<a href="${prefix}/all/topics/boom" class="topic" data-type="topic" data-id="boom" data-label="#boom">#boom</a>.</p><p>danke</p>`

      expect(RichText.qualifyLinks(text, 'my-group-slug')).to.equal(expectedWithGroupSlug)
      expect(RichText.qualifyLinks(text)).to.equal(expectedWithoutGroupSlug)
    })
  })

  describe('getUserMentions', () => {
    it("doesn't fail if no mentions are found", () => {
      const text = '<p>test text</p>'

      expect(RichText.getUserMentions(text)).to.be.empty
    })

    it('gets all the mentions', () => {
      const text = `<p><a href="${prefix}/all/topics/hashtag" class="topic" data-type="topic" data-id="hashtag" data-label="#hashtag">#hashtag</a>, ` +
        `<a href="${prefix}/all/topics/anotherhashtag" class="topic" data-type="topic" data-id="anotherhashtag" data-label="#anotherhashtag">#anotherhashtag</a>, ` +
        '<a href="https://www.metafilter.com/wooooo" class="linkified" target="_blank">https://www.metafilter.com/wooooo</a></p>' +
        `<p>a paragraph, and of course <a href="${prefix}/all/members/5942" class="mention" data-type="mention" data-id="5942" data-label="@Minda Myers">@Minda Myers</a>&nbsp;` +
        `<a href="${prefix}/all/members/8781" class="mention" data-type="mention" data-id="8781" data-label="@Ray Hylo">@Ray Hylo</a>&nbsp;` +
        `<a href="${prefix}/all/topics/boom" class="topic" data-type="topic" data-id="boom" data-label="#boom">#boom</a>.</p><p>danke</p>`

      expect(RichText.getUserMentions(text)).to.have.members(['5942', '8781'])
    })
  })

  describe('getFirstExternalUrl', () => {
    it('returns null when there is no content', () => {
      expect(RichText.getFirstExternalUrl()).to.equal(null)
      expect(RichText.getFirstExternalUrl('')).to.equal(null)
    })

    it('finds a plain-text URL', () => {
      expect(RichText.getFirstExternalUrl('Check this https://example.com/article')).to.equal('https://example.com/article')
    })

    it('finds the first href in HTML', () => {
      const html = '<p>See <a href="https://example.com/one">one</a> and <a href="https://example.com/two">two</a></p>'
      expect(RichText.getFirstExternalUrl(html)).to.equal('https://example.com/one')
    })

    it('skips mailto links', () => {
      expect(RichText.getFirstExternalUrl('Email <a href="mailto:hi@example.com">hi</a> then https://example.com')).to.equal('https://example.com/')
    })

    it('skips mention and topic anchors so the first real URL is used', () => {
      const html = '<p><a class="mention" href="/all/members/1">@Ada</a> see ' +
        '<a class="topic" href="/all/topics/news">#news</a> then https://example.com/story</p>'
      expect(RichText.getFirstExternalUrl(html)).to.equal('https://example.com/story')
    })

    it('finds a URL in Zapier-style HTML with line breaks', () => {
      const html = '<p>Hello from the newsletter</p><p>https://www.example.com/from-zapier</p>'
      expect(RichText.getFirstExternalUrl(html)).to.equal('https://www.example.com/from-zapier')
    })
  })
})
