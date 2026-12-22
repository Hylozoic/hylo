import fetchGroupsMenuData from './fetchGroupsMenuData'
import fetchGroupSpaces from './fetchGroupSpaces'
import fetchGroupViews from './fetchGroupViews'
import { createGroupView } from './groupViews'

// Returns the top-level field names of every `groupViews { items { ... } }` selection in a query
function groupViewItemSelections (query) {
  const selections = []
  const opener = /groupViews(\([^)]*\))?\s*\{\s*items\s*\{/g
  while (opener.exec(query)) {
    let depth = 1
    let i = opener.lastIndex
    let fields = ''
    for (; i < query.length && depth > 0; i++) {
      const c = query[i]
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (depth === 1) fields += c
    }
    selections.push(fields.split(/\s+/).filter(Boolean))
  }
  return selections
}

// A view list without topics replaces the menu copy, and a custom view without its
// topics shows every post of its types (#1841)
describe('groupViews selections', () => {
  const queries = {
    fetchGroupsMenuData: fetchGroupsMenuData(['1']).graphql.query,
    fetchGroupSpaces: fetchGroupSpaces('1').graphql.query,
    fetchGroupViews: fetchGroupViews('1').graphql.query,
    createGroupView: createGroupView({ groupId: '1', type: 'custom' }).graphql.query
  }

  Object.entries(queries).forEach(([name, query]) => {
    it(`${name} requests the filter fields of every view, nested ones too`, () => {
      const selections = groupViewItemSelections(query)
      expect(selections.length).toBeGreaterThan(0)
      selections.forEach(fields => {
        expect(fields).toEqual(expect.arrayContaining(['id', 'type', 'topics', 'settings', 'link', 'pageContent']))
      })
    })
  })
})
