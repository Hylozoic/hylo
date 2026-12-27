import data from '@emoji-mart/data'

// Emoji presentation selector. Some clients send "❤" where the data has "❤️", and the reverse
const VARIATION_SELECTOR = /️/g

let labelsByNative = null

// Maps every native emoji in the picker's data (each skin tone too) to its shortcode label.
// We look emoji up here rather than with emoji-mart's getEmojiDataFromNative: that searches an
// index built for the current device, and in Node it cannot detect country flag support, so it
// leaves every flag out and returns null for them (see #1839).
function buildLabels () {
  const labels = new Map()
  for (const emoji of Object.values(data.emojis)) {
    emoji.skins.forEach((skin, index) => {
      const label = `:${emoji.id}:` + (index > 0 ? `:skin-tone-${index + 1}:` : '')
      labels.set(skin.native, label)
      const bare = skin.native.replace(VARIATION_SELECTOR, '')
      if (!labels.has(bare)) labels.set(bare, label)
    })
  }
  return labels
}

/**
 * The shortcode label stored with a reaction, e.g. ":+1::skin-tone-3:" for 👍🏽.
 * Emoji the data doesn't know (newer than @emoji-mart/data, or anything else a client sends)
 * are labelled with the emoji itself, so a reaction never fails for want of a label.
 */
export default function emojiLabel (native) {
  if (!native) return native
  labelsByNative ||= buildLabels()
  return labelsByNative.get(native) ||
    labelsByNative.get(native.replace(VARIATION_SELECTOR, '')) ||
    native
}
