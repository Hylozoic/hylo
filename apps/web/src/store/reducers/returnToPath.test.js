import setReturnToPath from 'store/actions/setReturnToPath'
import returnToPath from './returnToPath'

describe('returnToPath', () => {
  afterEach(() => window.localStorage.clear())

  it('stores a path inside the app', () => {
    const path = '/groups/garden/about?token=abc'
    expect(returnToPath(null, setReturnToPath(path))).toBe(path)
    expect(JSON.parse(window.localStorage.getItem('returnToPath'))).toBe(path)
  })

  it.each(['https://evil.example', '//evil.example', '/\\evil.example', undefined])('stores nothing for %s', path => {
    expect(returnToPath('/old', setReturnToPath(path))).toBeNull()
    expect(window.localStorage.getItem('returnToPath')).toBe('null')
  })

  it('ignores a stored value that would leave the app', () => {
    window.localStorage.setItem('returnToPath', JSON.stringify('//evil.example'))
    jest.isolateModules(() => {
      expect(require('./returnToPath').initialState).toBeNull()
    })
  })
})
