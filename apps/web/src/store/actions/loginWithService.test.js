import { ACQUISITION_SOURCE_KEY } from 'util/acquisitionSource'
import { authWithService } from './loginWithService'

describe('authWithService', () => {
  let open

  beforeEach(() => { open = jest.spyOn(window, 'open').mockReturnValue({ close: jest.fn() }) })
  afterEach(() => {
    open.mockRestore()
    window.localStorage.clear()
  })

  const openedParams = () => {
    authWithService('google')
    const url = new URL(open.mock.calls[0][0], 'https://www.hylo.com')
    expect(url.pathname).toBe('/noo/login/google')
    return url.searchParams
  }

  it('sends the stored source with the start of Google sign-in', () => {
    const source = { utm_source: 'news & more', channel: 'invite' }
    window.localStorage.setItem(ACQUISITION_SOURCE_KEY, JSON.stringify(source))
    const params = openedParams()
    expect(JSON.parse(params.get('acquisitionSource'))).toEqual(source)
    expect(params.get('authContext')).toBe('login')
  })

  it('leaves the parameter out when there is no source', () => {
    expect(openedParams().has('acquisitionSource')).toBe(false)
  })
})
