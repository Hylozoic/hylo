import { convert as convertHtmlToText } from 'html-to-text'
import insane from 'insane'
import validator from 'validator'
import { marked } from 'marked'
import merge from 'lodash/fp/merge.js' // Have to load this way for Electron ESM environment
import { DateTime } from 'luxon'
import prettyDate from 'pretty-date'
import truncHTML from 'trunc-html'
import truncText from 'trunc-text'

// Have to load this way for Electron ESM environment
const { isURL } = validator

const VIDEO_EMBED_HOSTS = [
  'www.youtube.com', 'youtube.com', 'www.youtube-nocookie.com', 'youtube-nocookie.com', 'player.vimeo.com'
]

/**
 * True for https YouTube and Vimeo player URLs, the only sources allowed in iframes.
 */
export function isVideoEmbedURL (url) {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'https:' && VIDEO_EMBED_HOSTS.includes(hostname)
  } catch {
    return false
  }
}

// Sanitization options
export function insaneOptions (providedInsaneOptions) {
  return merge(
    {
      allowedTags: providedInsaneOptions?.allowedTags || [
        'a', 'br', 'em', 'p', 's', 'strong', 'u',
        'li', 'ol', 'ul', 'img',
        'div', 'iframe', 'mark', 'span',
        'blockquote', 'code', 'hr', 'pre',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6'
      ],
      allowedAttributes: providedInsaneOptions?.allowedAttributes || {
        a: [
          'class', 'target', 'href',
          'data-type', 'data-id', 'data-label',
          'data-user-id', 'data-entity-type', 'data-search'
        ],
        span: [
          'class', 'target', 'href',
          'data-type', 'data-id', 'data-label',
          'data-user-id', 'data-entity-type', 'data-search'
        ],
        code: [
          'class'
        ],
        iframe: [
          'src', 'title', 'frameborder', 'height', 'width',
          'allow', 'allowfullscreen'
        ],
        div: [
          'class'
        ],
        img: [
          'src', 'alt', 'title', 'class', 'width', 'height'
        ]
      },
      // HyloHTML turns embed <video> tags into iframes, so both need a trusted source
      filter: ({ tag, attrs }) => (tag !== 'iframe' && tag !== 'video') || isVideoEmbedURL(attrs.src)
    },
    providedInsaneOptions
  )
}

export const truncateHTML = (html, truncateLength, providedInsaneOptions = {}) => {
  const options = {
    sanitizer: insaneOptions(providedInsaneOptions)
  }

  return truncHTML(html, truncateLength, options).html
}

export function presentHTMLToText (html, options = {}) {
  if (!html) return ''

  const { truncate: truncateLength, providedConvertHtmlToTextOptions = {} } = options
  const convertHtmlToTextOptions = merge(
    {
      selectors: [
        {
          selector: 'a',
          options: {
            ignoreHref: true
          }
        }
      ]
    },
    providedConvertHtmlToTextOptions
  )

  let processedText = convertHtmlToText(html, convertHtmlToTextOptions)

  if (truncateLength) {
    processedText = truncateText(processedText, truncateLength)
  }

  return processedText
}

export const truncateText = (text, length) => {
  return truncText(text, length)
}

export function textLengthHTML (htmlOrText, options) {
  return presentHTMLToText(htmlOrText, options).length
}

const MARKDOWN_EXTRA_TAGS = ['del', 'table', 'thead', 'tbody', 'tr', 'th', 'td']
// A real tag, so not an email or link in angle brackets (<a@b.org>, <https://b.org>)
const HTML_TAG = /<\/?[a-z][a-z0-9]*([\s/][^>]*)?>/i
// The editor always wraps its content in a block element
const EDITOR_HTML = /^\s*<(blockquote|div|h[1-6]|hr|iframe|img|ol|p|pre|ul|video)[\s/>]/i

/** True when text contains HTML tags, whether it came from the editor or was typed into plain text. */
export function hasHTMLTags (text) {
  return typeof text === 'string' && HTML_TAG.test(text)
}

/**
 * Sanitizes editor HTML stored raw (group pages, group descriptions), keeping
 * embed video tags that HyloHTML turns into YouTube and Vimeo iframes.
 */
export function sanitizeHTML (contentHTML) {
  if (!contentHTML) return contentHTML
  const options = insaneOptions()
  return insane(contentHTML, {
    ...options,
    allowedTags: [...options.allowedTags, 'video'],
    allowedAttributes: { ...options.allowedAttributes, video: ['src', 'data-type'] }
  })
}

/**
 * HTML for display and the editor. Saved editor HTML is sanitized as-is.
 * Legacy plain text and markdown are converted first, including any that has a few HTML tags typed into it.
 */
export function richTextToHTML (value) {
  if (!value) return ''
  if (EDITOR_HTML.test(value)) return sanitizeHTML(value) || ''
  return markdown(value)
}

/**
 * Converts markdown to sanitized HTML. marked passes raw HTML through, so the output is always sanitized.
 */
export const markdown = (text, options = {}) => {
  // TODO from assistant: marked.use is global, so once autolinking is disabled it stays disabled for every later call.
  if (options.disableAutolinking) {
    marked.use({
      tokenizer: {
        url (src) {
          // NOTE: having nothing here disables gfm autolinks:
          // https://github.com/markedjs/marked/issues/882#issuecomment-781585009
          // New option coming in later version: https://github.com/sourcegraph/sourcegraph/pull/42203/files
        }
      }
    })
  }

  const sanitizerOptions = insaneOptions()
  return insane(marked.parse(text || '', { gfm: true, breaks: true }), {
    ...sanitizerOptions,
    allowedTags: [...sanitizerOptions.allowedTags, ...MARKDOWN_EXTRA_TAGS]
  })
}

// HTML Generation Helpers

export const mentionHTML = mentioned => (
  `<span data-type="mention" class="mention" data-id="${mentioned.id}" data-label="${mentioned.name}">${mentioned.name}</span>`
)

export const topicHTML = topicName => (
  `<span data-type="topic" class="topic" data-id="${topicName}" data-label="#${topicName}">${topicName}</span>`
)

// URL helpers

export const sanitizeURL = url => {
  if (!url) return null
  if (isURL(url, { require_protocol: true })) return url
  if (isURL(`https://${url}`)) return `https://${url}`
  return null
}

// Date string related

export function humanDate (date, short) {
  const isString = typeof date === 'string'
  const isValidDate = !isNaN(Number(date)) && Number(date) !== 0
  let ret = date && (isString || isValidDate)
    ? prettyDate.format(isString ? new Date(date) : date)
    : ''

  // Always return 'now' for very recent timestamps
  if (ret === 'just now') {
    return 'now'
  }

  if (short) {
    ret = ret.replace(' ago', '')
  } else {
    if (ret.match(/(\d+) seconds? ago/)) {
      return 'now'
    }
  }

  return ret.replace(/ seconds?/, 's')
    .replace(/ minutes?/, 'm')
    .replace(/ hours?/, 'h')
    .replace(/ days?/, 'd')
    .replace(/ weeks?/, 'w')
    .replace(/ years?/, 'y')
    .replace(/ month(s?)/, ' mo$1')
}

export function isDateInTheFuture (date) {
  // NOTE: the parens matter, without them the ternary swallows the comparison and
  // a string date returns a (always truthy) DateTime instead of a boolean
  return (typeof date === 'string' ? DateTime.fromISO(date) : DateTime.fromJSDate(date)) > DateTime.now()
}

/**
 * Returns the month name from a date string or Date object
 * @param {string|Date} date - Date string or Date object
 * @param {boolean} short - Whether to return short month name (e.g. 'Jan' vs 'January')
 * @param {string} timezone - Optional timezone (defaults to local timezone)
 * @returns {string} Month name
 */
export function getMonthFromDate (date, short = false, timezone) {
  const dateTime = typeof date === 'string'
    ? DateTime.fromISO(date, { zone: timezone || DateTime.now().zoneName || 'UTC' })
    : DateTime.fromJSDate(date, { zone: timezone || DateTime.now().zoneName || 'UTC' })

  return dateTime.toFormat(short ? 'MMM' : 'MMMM')
}

/**
 * Returns the day number from a date string or Date object
 * @param {string|Date} date - Date string or Date object
 * @param {string} timezone - Optional timezone (defaults to local timezone)
 * @returns {number} Day of month (1-31)
 */
export function getDayFromDate (date, timezone) {
  const dateTime = typeof date === 'string'
    ? DateTime.fromISO(date, { zone: timezone || DateTime.now().zoneName || 'UTC' })
    : DateTime.fromJSDate(date, { zone: timezone || DateTime.now().zoneName || 'UTC' })

  return dateTime.day
}

/**
 * Returns the hour from a date string or Date object
 * @param {string|Date} date - Date string or Date object
 * @param {boolean} use24Hour - Whether to use 24-hour format (default: false)
 * @param {string} timezone - Optional timezone (defaults to local timezone)
 * @returns {string} Formatted hour (with AM/PM if use24Hour is false)
 */
export function getHourFromDate (date, use24Hour = false, timezone) {
  const dateTime = typeof date === 'string'
    ? DateTime.fromISO(date, { zone: timezone || DateTime.now().zoneName || 'UTC' })
    : DateTime.fromJSDate(date, { zone: timezone || DateTime.now().zoneName || 'UTC' })

  return dateTime.toFormat(use24Hour ? 'HH' : 'h a')
}
