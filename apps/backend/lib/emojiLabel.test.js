import { expect } from 'chai'
import emojiLabel from './emojiLabel'

describe('emojiLabel', () => {
  it('labels emoji with their shortcodes', () => {
    expect(emojiLabel('👍')).to.equal(':+1:')
    expect(emojiLabel('🌱')).to.equal(':seedling:')
    expect(emojiLabel('😮')).to.equal(':open_mouth:')
  })

  it('labels skin tones', () => {
    expect(emojiLabel('👍🏽')).to.equal(':+1::skin-tone-4:')
  })

  // emoji-mart's getEmojiDataFromNative returned null for all of these in Node (#1839)
  it('labels country flags and Ⓜ️', () => {
    expect(emojiLabel('🇧🇷')).to.equal(':flag-br:')
    expect(emojiLabel('🇺🇸')).to.equal(':us:')
    expect(emojiLabel('Ⓜ️')).to.equal(':m:')
  })

  it('finds emoji with or without the variation selector', () => {
    expect(emojiLabel('❤️')).to.equal(':heart:')
    expect(emojiLabel('❤')).to.equal(':heart:')
  })

  it('falls back to the emoji itself when the data does not know it', () => {
    expect(emojiLabel('🙂‍↔️')).to.equal('🙂‍↔️')
  })
})
