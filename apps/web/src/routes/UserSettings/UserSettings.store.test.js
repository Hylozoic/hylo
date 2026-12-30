import orm from 'store/models'
import ormReducer from 'store/reducers/ormReducer'
import getMe from 'store/selectors/getMe'
import updateUserSettingsGlobal from 'store/actions/updateUserSettings'
import { updateAllMemberships, registerStripeAccount, requestEmailChange, updateUserSettings, verifyEmailChange } from './UserSettings.store'

describe('updateAllMemberships', () => {
  it('matches snapshot', () => {
    expect(updateAllMemberships({ sendEmail: true })).toMatchSnapshot()
  })
})

describe('registerStripeAccount', () => {
  it('matches snapshot', () => {
    expect(registerStripeAccount('anauthorizationcodexyz')).toMatchSnapshot()
  })
})

describe('requestEmailChange', () => {
  it('sends the email through updateMe without an optimistic update', () => {
    const action = requestEmailChange('new@example.com')
    expect(action.graphql.variables).toEqual({ changes: { email: 'new@example.com' } })
    expect(action.graphql.query).toContain('pendingEmail')
    expect(action.meta.optimistic).toBeUndefined()
  })
})

describe('verifyEmailChange', () => {
  it('passes the code or token', () => {
    expect(verifyEmailChange({ code: '123456' }).graphql.variables).toEqual({ code: '123456', token: undefined })
    expect(verifyEmailChange({ token: 'abc' }).graphql.variables).toEqual({ code: undefined, token: 'abc' })
  })
})

describe.each([
  ['UserSettings.store', updateUserSettings],
  ['store/actions', updateUserSettingsGlobal]
])('updateUserSettings in %s', (_, action) => {
  // The Member Directory offers its Distance sort based on this location
  it('stores a newly saved location on Me, and clears a removed one', () => {
    const session = orm.mutableSession(orm.getEmptyState())
    session.Me.create({ id: '1', name: 'You' })
    const save = (state, locationObject) => {
      const { type, graphql, meta } = action({ locationId: locationObject?.id || null })
      expect(graphql.query).toContain('locationObject')
      return ormReducer(state, { type, meta: { ...meta, graphql }, payload: { data: { updateMe: { id: '1', locationObject } } } })
    }

    const center = { lat: 37.8, lng: -122.27 }
    const withLocation = save(session.state, { id: '7', center })
    expect(getMe({ orm: withLocation }).locationObject.center).toEqual(center)

    const cleared = save(withLocation, null)
    expect(getMe({ orm: cleared }).locationObject).toBeNull()
  })
})
