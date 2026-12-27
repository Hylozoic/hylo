import React from 'react'
import { render, fireEvent, waitFor } from 'util/testing/reactTestingLibraryExtended'
import ScrollListener from './ScrollListener'

describe('ScrollListener', () => {
  it('calls onLeaveTop when scrolling down', () => {
    const onLeaveTop = jest.fn()

    const { getByTestId } = render(
      <div id='scroll-container' data-testid='scroll-container'>
        <ScrollListener elementId='scroll-container' onLeaveTop={onLeaveTop} />
      </div>
    )

    const container = getByTestId('scroll-container')
    container.scrollTop = 1
    fireEvent.scroll(container)

    expect(onLeaveTop).toHaveBeenCalled()
  })

  it('calls onTop when scrolling to the top', async () => {
    const onTop = jest.fn()
    const onLeaveTop = jest.fn()

    const { getByTestId } = render(
      <div id='scroll-container' data-testid='scroll-container'>
        Hello mellow
        jello wello
        hjkhjkdshf
        <ScrollListener elementId='scroll-container' onTop={onTop} onLeaveTop={onLeaveTop} />
      </div>
    )

    const container = getByTestId('scroll-container')
    container.scrollTop = 100
    fireEvent.scroll(container)
    await waitFor(() => {
      expect(onLeaveTop).toHaveBeenCalled()
    })
    container.scrollTop = 0

    // Wait 100ms before firing second scroll event
    await new Promise(resolve => setTimeout(resolve, 100))

    fireEvent.scroll(container)
    expect(onTop).toHaveBeenCalled()
  })

  describe('with a pending throttled scroll', () => {
    beforeEach(() => jest.useFakeTimers())
    afterEach(() => jest.useRealTimers())

    it('does nothing when the element is gone by the time it runs', () => {
      const onTop = jest.fn()
      const container = document.createElement('div')
      container.id = 'removed-container'
      document.body.appendChild(container)
      render(<ScrollListener elementId='removed-container' onTop={onTop} />)

      container.scrollTop = 1
      fireEvent.scroll(container)
      container.scrollTop = 0
      fireEvent.scroll(container)
      container.remove()

      expect(() => jest.advanceTimersByTime(200)).not.toThrow()
      expect(onTop).not.toHaveBeenCalled()
    })

    it('is cancelled on unmount', () => {
      const onLeaveTop = jest.fn()
      const onTop = jest.fn()
      const element = document.createElement('div')
      document.body.appendChild(element)

      const { unmount } = render(
        <ScrollListener element={element} onTop={onTop} onLeaveTop={onLeaveTop} />
      )

      element.scrollTop = 1
      fireEvent.scroll(element)
      expect(onLeaveTop).toHaveBeenCalled()
      element.scrollTop = 0
      fireEvent.scroll(element)
      unmount()
      jest.advanceTimersByTime(200)

      expect(onTop).not.toHaveBeenCalled()
      element.remove()
    })
  })

  // Add more tests for onBottom, onLeaveBottom, etc.
})
