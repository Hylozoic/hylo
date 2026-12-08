import { act, renderHook } from '@testing-library/react'
import useAloneTimeout from './useAloneTimeout'

describe('useAloneTimeout', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  const minutes = count => act(() => { jest.advanceTimersByTime(count * 60 * 1000) })
  const seconds = count => { for (let i = 0; i < count; i++) act(() => { jest.advanceTimersByTime(1000) }) }
  const start = alone => {
    const onTimeout = jest.fn()
    const hook = renderHook(props => useAloneTimeout(props.alone, onTimeout), { initialProps: { alone } })
    return { onTimeout, ...hook }
  }

  it('asks after ten minutes alone, and leaves a minute later if nobody answers', () => {
    const { result, onTimeout } = start(true)
    minutes(9)
    expect(result.current.asking).toBe(false)
    minutes(1)
    expect(result.current.asking).toBe(true)
    expect(result.current.secondsLeft).toBe(60)
    seconds(59)
    expect(onTimeout).not.toHaveBeenCalled()
    seconds(1)
    expect(onTimeout).toHaveBeenCalledTimes(1)
    expect(result.current.asking).toBe(false)
  })

  it('never asks while someone else is in the room', () => {
    const { result, onTimeout } = start(false)
    minutes(60)
    expect(result.current.asking).toBe(false)
    expect(onTimeout).not.toHaveBeenCalled()
  })

  it('starts the count again when the person says they are staying', () => {
    const { result, onTimeout } = start(true)
    minutes(10)
    seconds(30)
    act(() => result.current.stay())
    expect(result.current.asking).toBe(false)
    minutes(9)
    expect(result.current.asking).toBe(false)
    minutes(1)
    expect(result.current.asking).toBe(true)
    expect(result.current.secondsLeft).toBe(60)
    expect(onTimeout).not.toHaveBeenCalled()
  })

  it('stops asking when someone comes in, and counts from the start when they go', () => {
    const { result, onTimeout, rerender } = start(true)
    minutes(10)
    expect(result.current.asking).toBe(true)
    rerender({ alone: false })
    expect(result.current.asking).toBe(false)
    minutes(5)
    rerender({ alone: true })
    minutes(9)
    expect(result.current.asking).toBe(false)
    expect(onTimeout).not.toHaveBeenCalled()
  })
})
