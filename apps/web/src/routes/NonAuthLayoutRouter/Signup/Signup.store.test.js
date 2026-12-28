import { register, sendEmailVerification, verifyEmail } from './Signup.store'

const ANONYMOUS_ID = 'anon-test-id'

beforeEach(() => {
  window.localStorage.setItem('hylo_anonymous_id', ANONYMOUS_ID)
})

afterEach(() => {
  window.localStorage.removeItem('hylo_anonymous_id')
})

describe('register', () => {
  it('should match latest snapshot', () => {
    expect(register('name', 'test@hylo.com', 'testPassword')).toMatchSnapshot()
  })

  it('selects the error returned by the server', () => {
    expect(register('name', 'testPassword').graphql.query).toMatch(/^\s*error\s*$/m)
  })

  it('does not track Registered from the action, so a failed registration is not counted', () => {
    expect(register('name', 'testPassword').meta.analytics).toBeUndefined()
  })
})

describe('sendEmailVerification', () => {
  it('sends the return path so the emailed link can carry it', () => {
    const action = sendEmailVerification('test@hylo.com', '/post/91?action=unfollow')
    expect(action.graphql.query).toMatch(/returnToUrl: \$returnToUrl/)
    expect(action.graphql.variables).toEqual({ email: 'test@hylo.com', returnToUrl: '/post/91?action=unfollow', acquisitionSource: null })
  })

  it('sends no return path when there is none', () => {
    expect(sendEmailVerification('test@hylo.com').graphql.variables).toEqual({ email: 'test@hylo.com', returnToUrl: null, acquisitionSource: null })
  })

  it('sends where the person first came from', () => {
    window.localStorage.setItem('hylo_acquisition_source', '{"utm_source":"newsletter"}')
    const { graphql } = sendEmailVerification('test@hylo.com')
    window.localStorage.removeItem('hylo_acquisition_source')
    expect(graphql.query).toMatch(/acquisitionSource: \$acquisitionSource/)
    expect(graphql.variables.acquisitionSource).toEqual({ utm_source: 'newsletter' })
  })
})

describe('verifyEmail', () => {
  it('does not track Email Verified from the action, so a wrong code is not counted', () => {
    expect(verifyEmail('test@hylo.com', '123456').meta.analytics).toBeUndefined()
  })
})
