import { filter, forEach, map, uniq, isNull } from 'lodash/fp'
import insane from 'insane'
import Autolinker from 'autolinker'
import { JSDOM } from 'jsdom'
import { TextHelpers } from '@hylo/shared'
import { mentionPath, topicPath, HYLO_URL_REGEX } from '@hylo/navigation'

export function getDOM (contentHTML) {
  return new JSDOM(contentHTML).window.document
}

/*

Handles raw HTML from database:

1) Linkifies the HTML (this is necessary for legacy content),
   adding class 'hylo-link' to any internal links
2) Removes `target` attribute from all all links
3) Normalizes legacy HTML content to be consistent with current HTML format
4) Sanitizes final output (* sanitization should only occur from the backend and on output)

Note: `Post#details()` and `Comment#text()` both run this by default, and it should always
      be ran against those fields.

*/
export function processHTML (
  contentHTML,
  {
    forUserId = null,
    insaneOptions = {}
  } = {}
) {
  // NOTE: Will probably fail silently if bad content sent
  if (!contentHTML) return ''

  const autolinkedHTML = Autolinker.link(contentHTML, { className: 'linkified' })
  const dom = getDOM(autolinkedHTML)

  forEach(el => {
    // Remove all `target` attributes for anchors
    el.removeAttribute('target')

    // Add `hylo-link` to internal links
    if ((el.getAttribute('href') && el.getAttribute('href').match(HYLO_URL_REGEX))) {
      el.className = 'hylo-link'
    }

    // Normalize legacy Mentions
    if (
      el.getAttribute('data-entity-type') === 'mention' ||
      el.getAttribute('data-user-id')
    ) {
      const newSpanElement = dom.createElement('span')

      newSpanElement.className = 'mention'
      newSpanElement.setAttribute('data-type', 'mention')
      newSpanElement.setAttribute('data-id', el.getAttribute('data-user-id'))
      newSpanElement.setAttribute('data-label', el.textContent)
      newSpanElement.innerHTML = el.innerHTML

      el.parentNode.replaceChild(newSpanElement, el)
    }

    // Normalize legacy Topics
    if (
      el.getAttribute('data-entity-type') === '#mention' ||
      (!el.getAttribute('href') && el.textContent[0] === '#')
    ) {
      const newSpanElement = dom.createElement('span')

      newSpanElement.className = 'topic'
      newSpanElement.setAttribute('data-type', 'topic')
      newSpanElement.setAttribute('data-id', el.textContent?.slice(1))
      newSpanElement.setAttribute('data-label', el.textContent)
      newSpanElement.innerHTML = el.innerHTML

      el.parentNode.replaceChild(newSpanElement, el)
    }
  }, dom.querySelectorAll('a'))

  // Add extra CSS class to mentions of `forUserId` (usually currentUser)
  if (forUserId) {
    forEach(
      el => el.classList.add('mention-current-user'),
      dom.querySelectorAll(`span.mention[data-id="${forUserId.toString()}"]`)
    )
  }

  // Always sanitize on output, but only once and only here
  const santizedHTML = insane(
    dom.querySelector('body').innerHTML,
    TextHelpers.insaneOptions(insaneOptions)
  )

  return santizedHTML
}

/*

Sanitizes editor HTML that is stored raw (e.g. group page content), keeping
the embed <video> tags that HyloHTML turns into YouTube and Vimeo iframes.

*/
export function sanitizeHTML (contentHTML) {
  return TextHelpers.sanitizeHTML(contentHTML)
}

/*

Sanitizes a field that holds either editor HTML or legacy plain text / markdown
(e.g. group descriptions). Text without HTML tags is returned as stored. Where legacy
text mixes tags with other angle brackets (<3, <a@b.org>), those are escaped first,
because the sanitizer drops everything after a < that does not start a tag.

*/
export function sanitizeIfHTML (content) {
  if (!TextHelpers.hasHTMLTags(content)) return content
  return sanitizeHTML(content.replace(/<(?!\/?[a-z][a-z0-9]*[\s/>])/gi, '&lt;'))
}

/*

Prepares content for HTML Email delivery

- Always make sure `processHTML` was ran first, this is done
  in `Post#details()` and `Comment#text()`

- Links will be generated with `/all` if a `groupSlug` is not passed

- This same logic is handled dynamically on Web in `ClickCatcher`,
  and on Mobile in the `HyloHTML` component.

*/
export function qualifyLinks (processedHTML, groupSlug) {
  const dom = getDOM(processedHTML)

  // Convert Mention and Topic `span` elements to `a` elements
  const convertSpansToAnchors = forEach(el => {
    const anchorElement = dom.createElement('a')
    const href = el.className === 'mention'
      ? mentionPath(el.getAttribute('data-id'), groupSlug)
      : topicPath(el.getAttribute('data-id'), groupSlug)

    for (const attr of el.attributes) {
      anchorElement.setAttribute(attr.name, attr.value)
    }

    anchorElement.innerHTML = el.innerHTML
    anchorElement.setAttribute('href', href)

    el.parentNode.replaceChild(anchorElement, el)
  })
  convertSpansToAnchors(dom.querySelectorAll(
    'span.topic, span.mention'
  ))

  forEach(el => {
    const href = el.getAttribute('href')
    if (href && !href.match(/^(https?|email):/)) {
      el.setAttribute('href', Frontend.Route.prefix + href)
    }
  }, dom.querySelectorAll('a'))

  return dom.querySelector('body').innerHTML
}

/*

Returns a unique set of IDs for any members "mentioned"
in the provided HTML. Used for generating notifications.

*/
export function getUserMentions (processedHTML) {
  if (!processedHTML) return []

  const dom = getDOM(processedHTML)
  const mentionElements = dom.querySelectorAll('.mention')
  const mentionedUserIDs = map(el => el.getAttribute('data-id'), mentionElements)

  return filter(el => !isNull(el), uniq(mentionedUserIDs))
}

/**
 * Returns the first http(s) URL in HTML or plain text, after autolinking.
 * Used to generate a link preview when a post is created without one (e.g. Zapier).
 */
export function getFirstExternalUrl (content) {
  if (!content) return null

  const autolinkedHTML = Autolinker.link(content, { className: 'linkified' })
  const dom = getDOM(autolinkedHTML)
  const anchors = dom.querySelectorAll('a[href]')

  for (const el of anchors) {
    let href = (el.getAttribute('href') || '').trim()
    if (!href) continue
    if (/^(mailto:|tel:|javascript:)/i.test(href)) continue

    const className = el.getAttribute('class') || ''
    if (/\b(mention|topic)\b/.test(className)) continue

    // App-relative mention/topic links are not an external preview target.
    if (href.startsWith('/') || href.startsWith('#')) continue

    if (!/^https?:\/\//i.test(href)) {
      href = `https://${href}`
    }

    try {
      const parsed = new URL(href)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue
      return parsed.href
    } catch (e) {
      continue
    }
  }

  return null
}
