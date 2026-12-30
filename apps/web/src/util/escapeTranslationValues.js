const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Escapes a string for safe insertion into HTML; other values pass through. */
function escapeHTML (value) {
  return typeof value === 'string' ? value.replace(/[&<>"']/g, char => HTML_ESCAPES[char]) : value
}

/** Wraps `t` for translations that are rendered as HTML, so the values put into them can't add markup. */
export const escapeTranslationValues = t => (key, values) => t(key, values && Object.fromEntries(
  Object.entries(values).map(([name, value]) => [name, escapeHTML(value)])
))
