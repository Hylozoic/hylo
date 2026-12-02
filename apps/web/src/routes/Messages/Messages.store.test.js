import orm from 'store/models'
import ormReducer from 'store/reducers/ormReducer'
import {
  CREATE_MESSAGE,
  FETCH_MESSAGES,
  FETCH_THREAD
} from 'store/constants'
import reducer, {
  defaultState,
  getMessages,
  filterThreadsByParticipant,
  findOrCreateThread,
  fetchThread,
  fetchMessages,
  createMessage,
  updateMessageText,
  moduleSelector,
  getTextForCurrentMessageThread,
  UPDATE_MESSAGE_TEXT,
  setContactsSearch,
  SET_CONTACTS_SEARCH,
  getParticipantsFromQuerystring,
  getContactsList
} from './Messages.store'
import { people } from './Messages.test.json'

describe('reducer', () => {
  it('should return the initial state', () => {
    const expected = defaultState
    const actual = reducer(undefined, { type: 'FLARGLE' })
    expect(actual).toEqual(expected)
  })

  it('should handle SET_CONTACTS_SEARCH', () => {
    const state = {}
    const expected = { contactsSearch: 'flargleargle' }
    const actual = reducer(state, { type: SET_CONTACTS_SEARCH, payload: 'flargleargle' })
    expect(actual).toEqual(expected)
  })

  it('sets the form text for a thread', () => {
    const state = {
      1: ''
    }
    const action = {
      type: UPDATE_MESSAGE_TEXT,
      meta: {
        messageThreadId: '1',
        messageText: 'biscuit'
      }
    }
    expect(reducer(state, action)).toEqual({ 1: 'biscuit' })
  })
})

describe('getMessages', () => {
  it('should order the messages by their ID', () => {
    const session = orm.mutableSession(orm.getEmptyState())
    session.MessageThread.create({
      id: '1'
    })
    session.Message.create({
      id: '4',
      messageThread: '1'
    })
    session.Message.create({
      id: '10',
      messageThread: '1'
    })
    session.Message.create({
      id: '1',
      messageThread: '1'
    })
    session.Message.create({
      id: '200',
      messageThread: '1'
    })
    const routeParams = { messageThreadId: '1' }
    const state = {
      orm: session.state
    }
    const actual = getMessages(state, routeParams)
    expect(actual.map(m => m.id)).toEqual(['1', '4', '10', '200'])
  })

  it('should return empty array if the messageThread is not found', () => {
    const session = orm.mutableSession(orm.getEmptyState())
    const routeParams = { messageThreadId: '1' }
    const state = {
      orm: session.state
    }
    const actual = getMessages(state, routeParams)
    expect(actual).toEqual([])
  })
})

describe('filterThreadsByParticipant', () => {
  it('works as expected', () => {
    const mockThread = (names, messages = []) => {
      return {
        participants: {
          toRefArray: function () {
            return names.map(name => ({ name }))
          }
        },
        messages: {
          toRefArray: function () {
            return messages
          }
        }
      }
    }

    const filter = filterThreadsByParticipant('fo')
    expect(filter(mockThread(['boxhead', 'footballface', 'tvnose']))).toBeTruthy()
    expect(filter(mockThread(['Fearsome Foe', 'jim jam']))).toBeTruthy()
    expect(filter(mockThread(['Tiresome toe', 'jim jam']))).toBeFalsy()
    expect(filter(mockThread(['jim jam'], [{ text: 'foosball tonight' }]))).toBeTruthy()

    const noFilter = filterThreadsByParticipant()
    expect(noFilter(mockThread(['whomever']))).toBeTruthy()
  })
})

describe('findOrCreateThread', () => {
  it('matches the last snapshot', () => {
    const graphql = {
      query: 'All the lonely people / Where do they all come from?',
      variables: {
        participantIds: ['1', '2', '3']
      }
    }
    const { query, variables } = graphql
    const actual = findOrCreateThread(variables.participantIds, query)
    expect(actual).toMatchSnapshot()
  })
})

describe('fetchThread', () => {
  it('skips graphql when id is the new-thread route sentinel', () => {
    const action = fetchThread('new')
    expect(action.type).toEqual(FETCH_THREAD)
    expect(action.graphql).toBeUndefined()
    expect(action.meta.skipped).toBe(true)
  })

  // Refetching an open thread (e.g. on returning to the app) brings back only the
  // newest page of messages; older ones the person scrolled back to load must stay
  it('merges a refetch into the messages already loaded', () => {
    const session = orm.mutableSession(orm.getEmptyState())
    session.MessageThread.create({ id: '1' })
    ;['1', '2', '3', '4'].forEach(id => session.Message.create({ id, messageThread: '1', text: `old ${id}` }))

    const action = {
      ...fetchThread('1'),
      payload: {
        data: {
          messageThread: {
            id: '1',
            unreadCount: 1,
            messages: {
              items: [
                { id: '5', text: 'new 5', creator: { id: '2', name: 'Greg' } },
                { id: '4', text: 'old 4', creator: { id: '2', name: 'Greg' } }
              ],
              total: 5,
              hasMore: true
            }
          }
        }
      }
    }
    const nextOrm = ormReducer(session.state, action)

    const messages = getMessages({ orm: nextOrm }, { messageThreadId: '1' })
    expect(messages.map(m => m.id)).toEqual(['1', '2', '3', '4', '5'])
    expect(messages[4].text).toEqual('new 5')
  })
})

describe('fetchMessages', () => {
  it('skips graphql when id is the new-thread route sentinel', () => {
    const action = fetchMessages('new')
    expect(action.type).toEqual(FETCH_MESSAGES)
    expect(action.graphql).toBeUndefined()
    expect(action.meta.skipped).toBe(true)
  })
})

describe('createMessage', () => {
  const messageThreadId = '1'
  const text = 'hey you'
  const attachments = [{ attachmentType: 'image', url: 'https://example.com/a.png' }]
  const action = createMessage(messageThreadId, text, false, attachments)
  it('uses messageThreadId and text as variables in the graphql mutation', () => {
    expect(action.graphql.variables.messageThreadId).toEqual(messageThreadId)
    expect(action.graphql.variables.text).toEqual(text)
    expect(action.graphql.variables.attachments).toEqual(attachments)
  })
  it('behaves optimistically and generates a temp id for each message namespaced to the thread', () => {
    expect(action.meta.optimistic).toBeTruthy()
    expect(action.meta.tempId).toEqual('messageThread1_1')
  })
  it('has action type CREATE_MESSAGE', () => {
    expect(action.type).toEqual(CREATE_MESSAGE)
  })
  it('will use extractModel middleware to pull out the message returned', () => {
    expect(action.meta.extractModel).toEqual('Message')
  })
  it('passes the messageThreadId as metadata', () => {
    expect(action.meta.messageThreadId).toEqual('1')
  })
  it('passes the message text as metadata', () => {
    expect(action.meta.messageText).toEqual('hey you')
    expect(action.meta.text).toEqual('hey you')
    expect(action.meta.attachments).toEqual(attachments)
  })
})

describe('updateMessageText', () => {
  const action = updateMessageText('1', 'hey you')
  it('has action type UPDATE_MESSAGE_TEXT', () => {
    expect(action.type).toEqual(UPDATE_MESSAGE_TEXT)
  })
  it('passes the correct metadata', () => {
    expect(action.meta).toEqual({
      messageThreadId: '1',
      messageText: 'hey you'
    })
  })
})

describe('moduleSelector', () => {
  it('gets the correct sub-state object from the global state', () => {
    const state = {
      Messages: {
        test: 'something'
      }
    }
    expect(moduleSelector(state)).toEqual({
      test: 'something'
    })
  })
})

describe('getTextForCurrentMessageThread', () => {
  it('returns the correct text for a given thread id', () => {
    const state = {
      Messages: {
        1: 'trinket'
      }
    }
    const routeParams = {
      messageThreadId: '1'
    }
    expect(getTextForCurrentMessageThread(state, routeParams)).toEqual('trinket')
  })

  it('returns an empty string if there is no matching thread id', () => {
    const state = {
      Messages: {
        1: 'trinket'
      }
    }
    const routeParams = {
      messageThreadId: '2'
    }
    expect(getTextForCurrentMessageThread(state, routeParams)).toEqual('')
  })
})

it('returns the correct action from setContactsSearch', () => {
  const expected = {
    type: SET_CONTACTS_SEARCH,
    payload: 'flargle'
  }
  const actual = setContactsSearch('flargle')
  expect(actual).toEqual(expected)
})

describe('getParticipantsFromQuerystring', () => {
  let session = null
  let state = null

  beforeEach(() => {
    session = orm.mutableSession(orm.getEmptyState())

    people.forEach(person => {
      session.Person.create({
        ...person,
        memberships: person.memberships.map(m => m.id)
      })
      session.Membership.create({
        ...person.memberships[0],
        person: person.id,
        group: person.memberships[0].group.id
      })
      session.Group.create(person.memberships[0].group)
    })

    state = { orm: session.state }
  })

  it('returns the correct id', () => {
    const location = { search: '?participants=72297' }
    const expected = session.Person.filter(p => p.id === '72297').toRefArray()
    const actual = getParticipantsFromQuerystring(state, location)
    expect(actual).toEqual(expected)
  })

  it('returns null if no search', () => {
    const actual = getParticipantsFromQuerystring(state, { search: '' })
    expect(actual).toBe(null)
  })

  it('filters out ids from store', () => {
    const participantIds = people.map(p => p.id)
    const location = { search: `?participants=${participantIds.join(',')}` }
    const expected = session.Person.all().toRefArray()
    const actual = getParticipantsFromQuerystring(state, location)
    expect(actual).toEqual(expected)
  })
})

describe('getContactsList', () => {
  let session

  beforeEach(() => {
    session = orm.mutableSession(orm.getEmptyState())
    session.Me.create({ id: '1', name: 'Me' })
    session.Group.create({ id: 'g1', name: 'My Group', members: ['1', '2', '3'] })
    session.Group.create({ id: 'g2', name: 'Not My Group', members: ['4'] })
    session.Membership.create({ id: 'm1', person: '1', group: 'g1' })
    session.Person.create({ id: '1', name: 'Me' })
    session.Person.create({ id: '2', name: 'Alice Member' })
    session.Person.create({ id: '3', name: 'Deleted User' })
    session.Person.create({ id: '4', name: 'Alan Other Group' })
    session.Person.create({ id: '5', name: 'Alma Connection' })
    // Loaded elsewhere, e.g. as an old thread's participant or a public post's author
    session.Person.create({ id: '6', name: 'Alex Stranger' })
    session.PersonConnection.create({ id: 'c1', person: '5', type: 'message' })
    // Messaged me; I never replied. fetchRecentContacts asks for these (includeIncoming)
    // and the server returns them like my own connections.
    session.Person.create({ id: '7', name: 'Alva Messaged Me' })
    session.PersonConnection.create({ id: 'c2', person: '7', type: 'message' })
    // Was in My Group but left: they're not in its members, only an old membership is cached
    session.Person.create({ id: '8', name: 'Albert Left My Group' })
    session.Membership.create({ id: 'm8', person: '8', group: 'g1' })
  })

  const state = (contactsSearch = '') => ({ orm: session.state, Messages: { contactsSearch } })
  const ids = list => list.map(p => p.id).sort()

  it('offers only members of my groups and my connections in both directions', () => {
    expect(ids(getContactsList(state()))).toEqual(['2', '5', '7'])
  })

  it('searches only members of my groups and my connections in both directions', () => {
    expect(ids(getContactsList(state('al')))).toEqual(['2', '5', '7'])
  })

  it('does not offer someone who has left my group', () => {
    expect(ids(getContactsList(state('albert')))).toEqual([])
  })
})
