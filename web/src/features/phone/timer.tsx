import { useEffect, useState } from 'react'
import { duration } from '@/lib/format'
import type { Live } from './phone-provider'

export const TITLES: Record<Live['phase'], string> = { incoming: 'Incoming call', connecting: 'Calling', ringing: 'Ringing', active: 'On a call', failed: 'Call did not start', ended: 'Call ended', log: 'How did it go?' }

export function Timer({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  return <span className="text-[13px] text-muted-foreground tabular-nums">{duration(Math.max(0, (now - since) / 1000))}</span>
}
