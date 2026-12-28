import { formatParamPreview } from './savedSearch'

it('names the cross-group map with the translated "All My Groups"', () => {
  const t = jest.fn(() => 'Alle meine Gruppen')
  expect(formatParamPreview({ context: 'all', postTypes: ['event'] }, t)).toBe('Alle meine Gruppen • Post types: event')
  expect(t).toHaveBeenCalledWith('All My Groups')
})
