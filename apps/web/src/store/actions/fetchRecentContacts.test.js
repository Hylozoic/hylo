import { print } from 'graphql'
import fetchRecentContacts from './fetchRecentContacts'

describe('fetchRecentContacts', () => {
  it('asks for connections in both directions', () => {
    const action = fetchRecentContacts()
    expect(print(action.graphql.query)).toContain('includeIncoming: true')
    expect(action.graphql.variables).toEqual({ first: 20, autocomplete: undefined })
    expect(action.meta.extractModel).toEqual('PersonConnection')
  })

  it('passes a search term', () => {
    expect(fetchRecentContacts({ autocomplete: 'al' }).graphql.variables).toEqual({ first: 20, autocomplete: 'al' })
  })
})
