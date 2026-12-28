import { applyAppearanceToDocument } from './appearance'
import { themes } from '../themes'
import { contrastRatio } from './groupTheme'

const variable = name => document.documentElement.style.getPropertyValue(name)

describe('applyAppearanceToDocument', () => {
  it('gives selected-coloured text its own shade where a theme has one, and clears it on a switch', () => {
    applyAppearanceToDocument('fall', 'dark')
    expect(variable('--selected')).toBe(themes.fall.dark.selected)
    expect(variable('--selected-text')).toBe(themes.fall.dark['selected-text'])

    // The default theme has no shade of its own: the one from Fall must not stay on
    applyAppearanceToDocument('default', 'dark')
    expect(variable('--selected-text')).toBe(themes.default.dark.selected)
  })
})

describe('the theme presets', () => {
  it('keep their text readable on the selected colour (3:1), in light and in dark', () => {
    Object.entries(themes).forEach(([name, theme]) => {
      ['light', 'dark'].forEach(scheme => {
        const ratio = contrastRatio(theme[scheme].foreground, theme[scheme].selected)
        expect({ name, scheme, passes: ratio >= 3 }).toEqual({ name, scheme, passes: true })
      })
    })
  })
})
