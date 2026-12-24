/* global KeyboardEvent */
import { renderHook } from '@testing-library/react'
import useFullScreenModal from './useFullScreenModal'

describe('useFullScreenModal', () => {
  let slot, content, video, dialog

  beforeEach(() => {
    document.body.innerHTML = ''
    slot = document.createElement('div')
    content = document.createElement('div')
    video = document.createElement('video')
    video.play = jest.fn(() => Promise.resolve())
    content.appendChild(video)
    slot.appendChild(content)
    dialog = document.createElement('div')
    dialog.className = 'PostDialog-Content'
    document.body.append(slot, dialog)
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => fn())
  })
  afterEach(() => jest.restoreAllMocks())

  it('moves the room, not a copy of it, into a labelled modal on the page body while open', () => {
    const { result, rerender } = renderHook(({ open }) => useFullScreenModal(content, { open, label: 'Main Studio' }), { initialProps: { open: false } })
    expect(result.current).toBe(null)
    expect(document.querySelector('[data-testid=live-room-fullscreen]')).toBe(null)

    rerender({ open: true })
    const modal = document.querySelector('[data-testid=live-room-fullscreen]')
    expect(modal.parentElement).toBe(document.body)
    expect(modal.getAttribute('role')).toBe('dialog')
    expect(modal.getAttribute('aria-modal')).toBe('true')
    expect(modal.getAttribute('aria-label')).toBe('Main Studio')
    // The same element, with the same video in it, which is told to keep playing
    expect(modal.firstChild).toBe(content)
    expect(content.firstChild).toBe(video)
    expect(video.play).toHaveBeenCalled()
    expect(document.activeElement).toBe(modal)
    expect(document.body.style.overflow).toBe('hidden')
    // The post dialog is hidden by a stylesheet rule on this
    expect(document.body.dataset.liveRoomFullscreen).toBe('open')

    rerender({ open: false })
    expect(document.querySelector('[data-testid=live-room-fullscreen]')).toBe(null)
    expect(document.body.style.overflow).toBe('')
    expect(document.body.dataset.liveRoomFullscreen).toBe(undefined)
  })

  it('leaves full screen on Escape, before a post dialog behind it can hear it, but not while a menu is open over it or someone is typing', () => {
    const onClose = jest.fn()
    const behind = jest.fn()
    document.addEventListener('keydown', behind, true)
    renderHook(() => useFullScreenModal(content, { open: true, label: 'Main Studio', onClose }))

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(behind).not.toHaveBeenCalled()

    const input = document.createElement('input')
    content.appendChild(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(onClose).toHaveBeenCalledTimes(1)

    const menu = document.createElement('div')
    menu.setAttribute('data-radix-popper-content-wrapper', '')
    document.body.appendChild(menu)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(onClose).toHaveBeenCalledTimes(1)
    // The menu hears it, to close itself
    expect(behind).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', behind, true)
  })
})
