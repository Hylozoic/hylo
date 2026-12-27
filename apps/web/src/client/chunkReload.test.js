import {
  RELOAD_COOLDOWN_MS,
  RELOAD_STORAGE_KEY,
  handleVitePreloadError,
  isCssPreloadError,
  reloadForLoadError,
  resetReloadStateForTests
} from './chunkReload'

function memoryStorage (initial = {}) {
  const data = { ...initial }
  return {
    getItem: key => (key in data ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value) },
    data
  }
}

const NOW = 1_800_000_000_000

describe('reloadForLoadError', () => {
  beforeEach(() => resetReloadStateForTests())

  it('reloads on the first failure and records when', () => {
    const storage = memoryStorage()
    const reload = jest.fn()

    expect(reloadForLoadError({ storage, now: NOW, reload })).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(storage.data[RELOAD_STORAGE_KEY]).toBe(String(NOW))
  })

  it('does not reload again soon after a reload (the next page load)', () => {
    const storage = memoryStorage({ [RELOAD_STORAGE_KEY]: String(NOW) })
    const reload = jest.fn()

    expect(reloadForLoadError({ storage, now: NOW + 2000, reload })).toBe(false)
    expect(reloadForLoadError({ storage, now: NOW + RELOAD_COOLDOWN_MS - 1, reload })).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads again once the cooldown has passed, so later deploys still recover', () => {
    const storage = memoryStorage({ [RELOAD_STORAGE_KEY]: String(NOW) })
    const reload = jest.fn()

    expect(reloadForLoadError({ storage, now: NOW + RELOAD_COOLDOWN_MS, reload })).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(storage.data[RELOAD_STORAGE_KEY]).toBe(String(NOW + RELOAD_COOLDOWN_MS))
  })

  it('treats the old "1" flag as an old attempt', () => {
    const storage = memoryStorage({ [RELOAD_STORAGE_KEY]: '1' })
    const reload = jest.fn()

    expect(reloadForLoadError({ storage, now: NOW, reload })).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload when session storage is unavailable', () => {
    const reload = jest.fn()
    expect(reloadForLoadError({ storage: null, now: NOW, reload })).toBe(false)

    const throwing = {
      getItem: () => { throw new Error('SecurityError') },
      setItem: () => { throw new Error('SecurityError') }
    }
    expect(reloadForLoadError({ storage: throwing, now: NOW, reload })).toBe(false)

    const notSaving = { getItem: () => null, setItem: () => {} }
    expect(reloadForLoadError({ storage: notSaving, now: NOW, reload })).toBe(false)

    expect(reload).not.toHaveBeenCalled()
  })

  it('does not reload when window.sessionStorage throws on access', () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'sessionStorage')
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get: () => { throw new Error('SecurityError') }
    })
    const reload = jest.fn()
    try {
      expect(reloadForLoadError({ now: NOW, reload })).toBe(false)
    } finally {
      Object.defineProperty(window, 'sessionStorage', descriptor)
    }
    expect(reload).not.toHaveBeenCalled()
  })

  it('reports a reload in progress to later failures on the same page without reloading twice', () => {
    const storage = memoryStorage()
    const reload = jest.fn()

    expect(reloadForLoadError({ storage, now: NOW, reload })).toBe(true)
    expect(reloadForLoadError({ storage, now: NOW + 10, reload })).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('handleVitePreloadError', () => {
  beforeEach(() => resetReloadStateForTests())

  function preloadEvent (payload) {
    const event = new Event('vite:preloadError', { cancelable: true })
    event.payload = payload
    return event
  }

  it('lets the module load without a stylesheet that failed', () => {
    const storage = memoryStorage({ [RELOAD_STORAGE_KEY]: String(NOW) })
    const reload = jest.fn()
    const event = preloadEvent(new Error('Unable to preload CSS for /assets/HyloEditor.DXIOKkOv.css'))

    handleVitePreloadError(event, { storage, now: NOW + 1000, reload })

    expect(reload).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(true)
  })

  it('reloads once for a failed JS chunk and lets the error through', () => {
    const storage = memoryStorage()
    const reload = jest.fn()
    const event = preloadEvent(new TypeError('Failed to fetch dynamically imported module: /assets/x.js'))

    handleVitePreloadError(event, { storage, now: NOW, reload })

    expect(reload).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(false)
  })

  it('does not reload again for a JS chunk that keeps failing', () => {
    const storage = memoryStorage({ [RELOAD_STORAGE_KEY]: String(NOW) })
    const reload = jest.fn()
    const event = preloadEvent(new TypeError('Failed to fetch dynamically imported module: /assets/x.js'))

    handleVitePreloadError(event, { storage, now: NOW + 1000, reload })

    expect(reload).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })
})

describe('isCssPreloadError', () => {
  it('matches only Vite stylesheet preload errors', () => {
    expect(isCssPreloadError(new Error('Unable to preload CSS for /assets/a.css'))).toBe(true)
    expect(isCssPreloadError(new Error('Failed to fetch dynamically imported module'))).toBe(false)
    expect(isCssPreloadError(undefined)).toBe(false)
  })
})
