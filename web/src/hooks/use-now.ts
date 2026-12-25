import { useEffect, useState } from 'react'

/** The time, a minute old at most, also after the Mac slept. For screens that say "today" or "3 hours ago" and stay open for days. */
export function useNow() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const look = () => { if (document.visibilityState === 'visible') setNow(Date.now()) }
    const timer = setInterval(look, 60_000)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look) }
  }, [])
  return now
}
