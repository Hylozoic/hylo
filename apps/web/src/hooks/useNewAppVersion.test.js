import { renderHook, act } from '@testing-library/react'
import useNewAppVersion, { extractBundleHash, POLL_INTERVAL } from './useNewAppVersion'

jest.mock('config/index', () => ({ isDev: false }))

describe('extractBundleHash', () => {
  it('reads the hash from the current `index.HASH.js` bundle name', () => {
    expect(extractBundleHash('/assets/index.CTktxyPz.js')).toBe('CTktxyPz')
  })

  it('reads the hash from the older `index-HASH.js` bundle name', () => {
    expect(extractBundleHash('/assets/index-BfkNvL5j.js')).toBe('BfkNvL5j')
  })

  it('keeps "-" and "_" that appear inside the hash', () => {
    expect(extractBundleHash('/assets/index.C-tk_xyP.js')).toBe('C-tk_xyP')
  })

  it('reads the hash from an absolute script src', () => {
    expect(extractBundleHash('https://www.hylo.com/assets/index.ChBsep8M.js')).toBe('ChBsep8M')
  })

  it('reads the hash from the served HTML', () => {
    const html = '<head><script type="module" crossorigin src="/assets/index.ChBsep8M.js"></script></head>'
    expect(extractBundleHash(html)).toBe('ChBsep8M')
  })

  it('ignores other bundles and empty input', () => {
    expect(extractBundleHash('/assets/vendor.ChBsep8M.js')).toBeNull()
    expect(extractBundleHash('<html></html>')).toBeNull()
    expect(extractBundleHash(null)).toBeNull()
  })
})

describe('useNewAppVersion', () => {
  let script, servedSrc

  function addScript (src) {
    script = document.createElement('script')
    script.src = src
    document.head.appendChild(script)
  }

  function mockServedHtml (src) {
    servedSrc = src
  }

  async function pollOnce () {
    await act(async () => {
      jest.advanceTimersByTime(POLL_INTERVAL)
    })
  }

  beforeEach(() => {
    jest.useFakeTimers()
    jest.spyOn(global, 'fetch').mockImplementation(() => Promise.resolve({
      text: () => Promise.resolve(`<html><head><script type="module" crossorigin src="${servedSrc}"></script></head></html>`)
    }))
  })

  afterEach(() => {
    jest.useRealTimers()
    script && script.remove()
    script = null
    jest.restoreAllMocks()
  })

  it('reports a new version once the served bundle hash changes', async () => {
    addScript('/assets/index.OldHash1.js')
    mockServedHtml('/assets/index.OldHash1.js')
    const { result } = renderHook(() => useNewAppVersion())

    await pollOnce()
    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(result.current).toBe(false)

    mockServedHtml('/assets/index.NewHash2.js')
    await pollOnce()
    expect(global.fetch).toHaveBeenCalledTimes(2)
    expect(result.current).toBe(true)
  })

  it('does not poll when the running bundle cannot be identified', async () => {
    addScript('/assets/something-else.js')
    mockServedHtml('/assets/index.NewHash2.js')
    const { result } = renderHook(() => useNewAppVersion())

    await pollOnce()
    expect(global.fetch).not.toHaveBeenCalled()
    expect(result.current).toBe(false)
  })
})
