import { useLayoutEffect, useState, type RefObject } from 'react'

/** Whether there is room for an extra column, or for more in a top bar. Measures the screen's own area, because Ask AI can take part of the window, and leaves out what a bar keeps free for the buttons at the top right. */
export function useWide(ref: RefObject<HTMLElement | null>, min: number) {
  const [wide, setWide] = useState(true)
  useLayoutEffect(() => {
    const el = ref.current!
    const measure = () => { const { paddingLeft, paddingRight } = getComputedStyle(el); setWide(el.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight) >= min) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, min])
  return wide
}
