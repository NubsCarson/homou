import { Activity, use, useEffect, useLayoutEffect, useRef } from 'react'
import { UNSAFE_LocationContext as Location, useOutlet } from 'react-router'
import { pathOf, setTrip, trip } from './ask'

/**
 * The screen you are on. While you are away setting something up, the one you came from waits out of sight, with every open
 * window and everything you typed, and it still believes it is at its own address. It comes back as it was.
 */
export function Screens() {
  const outlet = useOutlet(), at = use(Location), going = trip.use()
  const last = useRef({ outlet, at }), gone = useRef(false)
  const away = !!going && pathOf(at.location) !== going.from
  // Whoever goes somewhere else from there has moved on.
  const over = away && !at.location.pathname.startsWith('/settings') && at.location.pathname !== going.to.split(/[?#]/)[0]
  // After a reload there is nothing left to hold, only the address.
  const held = away && !over && pathOf(last.current.at.location) === going.from ? last.current : null
  useLayoutEffect(() => {
    if (!held) last.current = { outlet, at }
    if (away) gone.current = true
    if (over || (gone.current && !away)) { gone.current = false; setTrip(null) }
  })
  // Whoever turned around before the other screen was even there never left.
  useEffect(() => { if (!going || away) return; const timer = setTimeout(() => setTrip(null), 5_000); return () => clearTimeout(timer) }, [going, away])
  return (
    <>
      <Activity key="screen" mode={held ? 'hidden' : 'visible'}><Location value={held?.at ?? at}>{held?.outlet ?? outlet}</Location></Activity>
      {held && <Location key="away" value={at}>{outlet}</Location>}
    </>
  )
}
