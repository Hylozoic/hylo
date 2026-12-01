import tippy from 'tippy.js'
import suggestions from './index'

jest.mock('tippy.js', () => jest.fn())

jest.mock('@tiptap/react', () => ({
  ReactRenderer: jest.fn().mockImplementation(() => ({
    element: global.document.createElement('div'),
    updateProps: jest.fn(),
    destroy: jest.fn()
  }))
}))

function makePopupInstance () {
  const instance = {
    state: { isDestroyed: false },
    setProps: jest.fn(),
    destroy: jest.fn(() => { instance.state.isDestroyed = true })
  }
  return instance
}

function makeProps (overrides = {}) {
  return {
    editor: {},
    query: 'ab',
    items: { items: [{ id: '1', name: 'Abby' }], hasMore: false },
    clientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }),
    ...overrides
  }
}

describe('suggestions render', () => {
  let popupInstance

  beforeEach(() => {
    jest.useFakeTimers()
    popupInstance = makePopupInstance()
    tippy.mockReturnValue([popupInstance])
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('repositions the popup shortly after an update', () => {
    const renderer = suggestions.render()
    renderer.onStart(makeProps())
    renderer.onUpdate(makeProps({ query: 'abb' }))

    jest.advanceTimersByTime(100)

    expect(popupInstance.setProps).toHaveBeenCalledTimes(1)
  })

  it('does not throw when the suggestion exits while a reposition is pending', () => {
    const renderer = suggestions.render()
    renderer.onStart(makeProps())
    renderer.onUpdate(makeProps({ query: 'abb' }))
    renderer.onExit()

    expect(() => jest.runAllTimers()).not.toThrow()
    expect(popupInstance.setProps).not.toHaveBeenCalled()
  })

  it('does not reposition a new popup with a stale update from the previous suggestion', () => {
    const renderer = suggestions.render()
    renderer.onStart(makeProps())
    renderer.onUpdate(makeProps({ query: 'abb' }))
    renderer.onExit()

    const nextPopupInstance = makePopupInstance()
    tippy.mockReturnValue([nextPopupInstance])
    renderer.onBeforeStart(makeProps({ query: '' }))

    jest.advanceTimersByTime(100)

    expect(popupInstance.setProps).not.toHaveBeenCalled()
    expect(nextPopupInstance.setProps).not.toHaveBeenCalled()
  })
})
