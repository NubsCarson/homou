import { useRef, useState, type RefObject } from 'react'

/**
 * Where the keyboard goes when a dialog closes. One that something else opened has no trigger of its own to give it back to, and then Tab would
 * start at the top of the page again. Only for whoever came by keyboard: with the mouse nothing is marked, before or after.
 */
export function useGiveBack(first?: (e: Event) => void) {
  const had = useRef<HTMLElement | null>(null)
  return [had, (e: Event) => {
    first?.(e)
    if (e.defaultPrevented || !had.current?.isConnected || document.activeElement !== document.body) return
    e.preventDefault()
    had.current.focus({ preventScroll: true })
  }] as const
}
/** Lies in the dialog, so it is there anew each time that opens, and looks before anything in it takes the keyboard. */
export function Had({ by }: { by: RefObject<HTMLElement | null> }) {
  useState(() => { const now = document.activeElement; by.current = now instanceof HTMLElement && now.matches(':focus-visible') ? now : null })
  return null
}
