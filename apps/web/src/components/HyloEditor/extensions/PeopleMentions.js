import Mention from '@tiptap/extension-mention'
import { PluginKey } from 'prosemirror-state'
import { queryHyloAPI } from 'util/graphql'
import suggestions from './suggestions'
import findMentions from 'store/actions/findMentions'

const MAX_SUGGESTIONS = 7

let mentionSearchId = 0

const fetchPeople = async (params) => {
  const { data } = await queryHyloAPI(findMentions({ maxItems: MAX_SUGGESTIONS, ...params }).graphql) || {}
  return {
    group: data?.group,
    hasMore: data?.people?.hasMore || false,
    items: data?.people?.items?.map(person => ({
      id: person.id,
      label: person.name,
      avatarUrl: person.avatarUrl,
      suggestionLabel: person.name
    })) || []
  }
}

/** Members of the space's parent group who have never been in the space; a mention notifies them. */
const fetchPeopleOutsideSpace = async ({ query, space, offset }) => {
  const { items, hasMore } = await fetchPeople({
    autocomplete: query,
    excludeGroupId: space.id,
    groupIds: [space.parentId],
    offset
  })
  return { items: items.map(item => ({ ...item, notInSpace: true })), hasMore }
}

/**
 * Loads people matching `query` for the @-mention dropdown.
 * Empty query returns members of the post's groups so the list can open immediately.
 * With `suggestParentMembers`, once a space's own members run out, the list goes on with
 * parent-group members, if the server says a mention notifies them.
 */
export const loadPeople = async (offset = 0, query, editor, loadedItems = []) => {
  const storage = editor.extensionStorage.mention
  const { groupIds, suggestParentMembers } = storage
  const outsideCount = loadedItems.filter(item => item.notInSpace).length

  // Scrolling further through the people outside the space
  if (outsideCount > 0 && storage.mentionSpace) {
    const more = await fetchPeopleOutsideSpace({ query, space: storage.mentionSpace, offset: outsideCount })
    return { ...more, query }
  }

  const spaceId = suggestParentMembers && groupIds?.length === 1 ? groupIds[0] : undefined
  const { group, items, hasMore } = await fetchPeople({ autocomplete: query, groupIds, offset, spaceId })
  if (hasMore || !group?.mentionsNotifyParentMembers || !group.parentId) return { items, hasMore, query }

  storage.mentionSpace = group
  try {
    const outside = await fetchPeopleOutsideSpace({ query, space: group, offset: 0 })
    return { items: [...items, ...outside.items], hasMore: outside.hasMore, query }
  } catch (error) {
    // The space's own members are still worth showing
    console.error('Error loading people outside the space:', error)
    return { items, hasMore, query }
  }
}

export const PeopleMentions = ({ groupIds, onSelection, suggestParentMembers = false, suggestionsThemeName }) =>
  Mention
    .extend({
      name: 'mention',
      addStorage () {
        return {
          loading: false,
          groupIds,
          onSelection,
          suggestParentMembers
        }
      },
      onUpdate ({ transaction }) {
        if (this.storage.onSelection) {
          // Look into `doc.descendents` for possible better or more idiomatic way to get this last node
          const firstTransactionStepName = transaction?.steps[0]?.slice?.content?.content[0]?.type?.name

          if (firstTransactionStepName && firstTransactionStepName === 'mention') {
            const attrs = transaction?.steps[0]?.slice?.content?.content[0]?.attrs

            this.storage.onSelection(attrs)
          }
        }
      }
    })
    .configure({
      HTMLAttributes: {
        class: 'mention'
      },
      renderHTML: ({ options, node }) => {
        return ['span', { class: 'mention', ...options.HTMLAttributes }, node.attrs.label ?? node.attrs.id]
      },
      suggestion: {
        char: '@',
        allowSpaces: true,
        pluginKey: new PluginKey('mentionSuggestion'),
        render: () => suggestions.render(
          suggestionsThemeName,
          loadPeople
        ),
        items: async ({ query, editor }) => {
          const requestId = ++mentionSearchId
          editor.extensionStorage.mention.loading = true
          const results = await loadPeople(0, query, editor)
          editor.extensionStorage.mention.loading = false
          return { ...results, requestId }
        }
      }
    })

export default PeopleMentions
