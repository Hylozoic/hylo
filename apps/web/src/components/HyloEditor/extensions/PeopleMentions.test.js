import React from 'react'
import { print } from 'graphql'
import { queryHyloAPI } from 'util/graphql'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'
import { loadPeople } from './PeopleMentions'
import SuggestionList from './suggestions/SuggestionList'

jest.mock('util/graphql', () => ({
  ...jest.requireActual('util/graphql'),
  queryHyloAPI: jest.fn()
}))

const makeEditor = (storage = {}) => ({
  extensionStorage: { mention: { groupIds: ['5'], suggestParentMembers: true, ...storage } }
})
const person = (id, name) => ({ id, name, avatarUrl: `${name}.png` })
const people = (items, hasMore = false) => ({ people: { items, hasMore } })
const openSpace = { id: '5', parentId: '1', mentionsNotifyParentMembers: true }
const variablesOfCall = index => queryHyloAPI.mock.calls[index][0].variables

describe('loadPeople', () => {
  beforeEach(() => {
    queryHyloAPI.mockReset()
  })

  it('appends parent-group members, marked as not in the space, in an eligible space', async () => {
    queryHyloAPI
      .mockResolvedValueOnce({ data: { ...people([person('10', 'Ana')]), group: openSpace } })
      .mockResolvedValueOnce({ data: people([person('11', 'Andy')], true) })

    const result = await loadPeople(0, 'an', makeEditor())

    expect(variablesOfCall(0)).toMatchObject({ autocomplete: 'an', groupIds: ['5'], spaceId: '5', withSpace: true })
    expect(variablesOfCall(1)).toMatchObject({ autocomplete: 'an', groupIds: ['1'], excludeGroupId: '5', offset: 0 })
    // People who left the space would not be notified
    expect(print(queryHyloAPI.mock.calls[1][0].query)).toContain('excludeFormerMembers: true')
    expect(result.items.map(i => [i.label, !!i.notInSpace])).toEqual([['Ana', false], ['Andy', true]])
    expect(result.hasMore).toBe(true)
  })

  it('pages through the people outside the space by their own count', async () => {
    queryHyloAPI
      .mockResolvedValueOnce({ data: { ...people([person('10', 'Ana')]), group: openSpace } })
      .mockResolvedValueOnce({ data: people([person('11', 'Andy')], true) })
      .mockResolvedValueOnce({ data: people([person('12', 'Anya')]) })
    const editor = makeEditor()
    const first = await loadPeople(0, 'an', editor)

    const next = await loadPeople(2, 'an', editor, first.items)

    expect(queryHyloAPI).toHaveBeenCalledTimes(3)
    expect(variablesOfCall(2)).toMatchObject({ groupIds: ['1'], excludeGroupId: '5', offset: 1 })
    expect(next.items).toEqual([expect.objectContaining({ id: '12', notInSpace: true })])
  })

  it('waits until the space members run out', async () => {
    queryHyloAPI.mockResolvedValueOnce({ data: { ...people([person('10', 'Ana')], true), group: openSpace } })
    const result = await loadPeople(0, '', makeEditor())
    expect(queryHyloAPI).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ hasMore: true, items: [{ id: '10' }] })
  })

  it('suggests only space members when the server says mentions do not notify other people', async () => {
    queryHyloAPI.mockResolvedValueOnce({ data: { ...people([person('10', 'Ana')]), group: { ...openSpace, mentionsNotifyParentMembers: false } } })
    const result = await loadPeople(0, 'an', makeEditor())
    expect(queryHyloAPI).toHaveBeenCalledTimes(1)
    expect(result.items).toHaveLength(1)
  })

  it.each([
    ['the editor does not ask for them', { suggestParentMembers: false }],
    ['the post is in several groups', { groupIds: ['5', '6'] }],
    ['there is no group', { groupIds: undefined }]
  ])('does not look outside the space when %s', async (_, storage) => {
    queryHyloAPI.mockResolvedValueOnce({ data: people([]) })
    await loadPeople(0, 'an', makeEditor(storage))
    expect(queryHyloAPI).toHaveBeenCalledTimes(1)
    expect(variablesOfCall(0).withSpace).toBe(false)
  })

  it('still shows space members when the second search fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    queryHyloAPI
      .mockResolvedValueOnce({ data: { ...people([person('10', 'Ana')]), group: openSpace } })
      .mockRejectedValueOnce(new Error('offline'))
    const result = await loadPeople(0, 'an', makeEditor())
    expect(result.items.map(i => i.id)).toEqual(['10'])
    console.error.mockRestore()
  })
})

describe('SuggestionList', () => {
  it('labels only the people who are not in the space', () => {
    render(
      <SuggestionList
        command={jest.fn()}
        items={{ items: [{ id: '10', suggestionLabel: 'Ana' }, { id: '11', suggestionLabel: 'Andy', notInSpace: true }] }}
      />
    )
    expect(screen.getAllByText('Not in this space')).toHaveLength(1)
    expect(screen.getByRole('button', { name: /Andy/ })).toHaveTextContent('Not in this space')
    expect(screen.getByRole('button', { name: /Ana/ })).not.toHaveTextContent('Not in this space')
  })
})
