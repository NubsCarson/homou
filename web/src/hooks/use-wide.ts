import { useLayoutEffect, useState, type RefObject } from 'react'

/** Whether there is room for an extra column. Measures the screen's own area, because Ask AI can take part of the window. */
export function useWide(ref: RefObject<HTMLElement | null>, min: number) {
  const [wide, setWide] = useState(true)
  useLayoutEffect(() => {
    const el = ref.current!
    const measure = () => setWide(el.clientWidth >= min)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, min])
  return wide
}
