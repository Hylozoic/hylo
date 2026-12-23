import { useEffect, useLayoutEffect, useMemo } from 'react'

// Above the global navigation (z-50), the centre column (z-60) and a post's dialog (z-100/101,
// hidden while this is open), and below the dialogs, popovers and menus that can be opened from
// inside the room (z-100 and up, all drawn after this in the page), so those show over it.
const MODAL_CLASS = 'fixed inset-0 z-[99] bg-background outline-none'

// A post opened over a view sits in a dialog that is drawn above the page (PostDialog). The room
// leaves it for full screen, so it is hidden meanwhile rather than left showing through.
const HIDDEN_WHILE_OPEN = '.PostDialog-Overlay, .PostDialog-Content'

// Menus, popovers and dialogs that can be open over the room, which Escape should close first
const LAYERED_OVER = '[data-radix-popper-content-wrapper], [data-testid=room-layout-menu], [role=dialog][data-state=open]:not(.PostDialog-Content), [role=alertdialog]'

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable=true]'

/**
 * Full screen for a live room: a modal of its own, put straight into the page's body so no layout
 * column, dialog or transform can hold it in, that `content` (an element already holding the room)
 * is moved into while `open`. The room's element is moved, never drawn again, so the call, its
 * media and everything on screen carry on as they were.
 *
 * While it is open it covers the whole window (role="dialog", aria-modal, labelled `label`), takes
 * the focus and keeps Tab within it, stops the page behind from scrolling, and calls `onClose` on
 * Escape (unless a menu, popover or dialog is open over it, or someone is typing).
 *
 * Returns the modal element (null while closed), for tests.
 */
export default function useFullScreenModal (content, { open, label, onClose }) {
  const modal = useMemo(() => {
    const element = document.createElement('div')
    element.className = MODAL_CLASS
    element.setAttribute('role', 'dialog')
    element.setAttribute('aria-modal', 'true')
    element.tabIndex = -1
    element.dataset.testid = 'live-room-fullscreen'
    return element
  }, [])

  useLayoutEffect(() => {
    if (label) modal.setAttribute('aria-label', label)
  }, [modal, label])

  useLayoutEffect(() => {
    if (!open || !content) return
    const before = document.activeElement
    document.body.appendChild(modal)
    modal.appendChild(content)
    // A video or audio element stops when it is moved
    content.querySelectorAll('video, audio').forEach(element => { element.play?.()?.catch?.(() => {}) })

    const scroll = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const hidden = [...document.querySelectorAll(HIDDEN_WHILE_OPEN)].map(element => [element, element.style.visibility])
    hidden.forEach(([element]) => { element.style.visibility = 'hidden' })
    modal.focus({ preventScroll: true })

    return () => {
      modal.remove()
      document.body.style.overflow = scroll
      hidden.forEach(([element, visibility]) => { element.style.visibility = visibility })
      // Back to where the person was, once the room is back in its place on the page
      window.requestAnimationFrame(() => {
        if (before && before !== document.body && document.contains(before)) before.focus?.({ preventScroll: true })
      })
    }
  }, [open, content, modal])

  useEffect(() => {
    if (!open) return
    // Escape is taken here, before anything else on the page hears it, so a post dialog behind the
    // room (which closes on Escape) is not closed with the call in it. A menu, popover or dialog
    // opened from inside the room is left to close on it first.
    const onEscape = event => {
      if (event.key !== 'Escape') return
      if (document.querySelector(LAYERED_OVER)) return
      event.stopPropagation()
      // Not while typing, where Escape belongs to the field
      if (event.target?.closest?.('input, textarea, [contenteditable=true]')) return
      onClose?.()
    }
    const onTab = event => {
      if (event.key !== 'Tab' || !modal.contains(event.target)) return
      // Tab stays within the modal
      const focusable = [...modal.querySelectorAll(FOCUSABLE)].filter(element => element.offsetParent !== null)
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && (event.target === first || event.target === modal)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && event.target === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onEscape, true)
    document.addEventListener('keydown', onTab)
    return () => {
      window.removeEventListener('keydown', onEscape, true)
      document.removeEventListener('keydown', onTab)
    }
  }, [open, modal, onClose])

  useEffect(() => () => modal.remove(), [modal])

  return open ? modal : null
}
