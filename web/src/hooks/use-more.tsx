import { useEffect, useRef, useState } from 'react'

/** Draws a long list a piece at a time. `end` goes right below it: when it gets near the screen, the next piece follows. Starts over when `about` changes. */
export function useMore(total: number, about = '', step = 100) {
  const [drawn, setDrawn] = useState({ about, n: step }), n = drawn.about === about ? drawn.n : step, more = total > n
  const near = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!more) return
    const watch = new IntersectionObserver(([e]) => { if (e.isIntersecting) setDrawn({ about, n: n + step }) })
    watch.observe(near.current!)
    return () => watch.disconnect()
  }, [more, about, n, step])
  // It reaches up over what is drawn already, so the next piece is there before the last one ends.
  return { n, end: more && <div aria-hidden className="relative"><div ref={near} className="pointer-events-none absolute bottom-0 h-[1000px] w-px" /></div> }
}
