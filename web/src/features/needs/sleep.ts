import { SLEEP, type SleepKey } from '@shared/needs'
import { usePref } from '@/lib/queries'

/** What happens while this computer is off, for the moment it starts to matter. Said once for each, so later it is empty. */
export function useSleepNote() {
  const [told, setTold, loading] = usePref<SleepKey[]>('told_sleep', [])
  return (about: SleepKey) => { if (loading || told.includes(about)) return; setTold([...told, about]); return SLEEP[about] }
}
