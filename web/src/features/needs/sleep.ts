import { useQuery } from '@tanstack/react-query'
import { SLEEP, type SleepKey } from '@shared/needs'
import { NEED_STATES, usePref } from '@/lib/queries'

/** The CRM itself runs online, so nothing depends on a computer being on. */
export const useOnline = () => useQuery(NEED_STATES).data?.online === 'on'
/** What happens while this computer is off, for the moment it starts to matter. Said once for each, so later it is empty. */
export function useSleepNote() {
  const [told, setTold, loading] = usePref<SleepKey[]>('told_sleep', [])
  const online = useOnline()
  return (about: SleepKey) => { if (loading || online || told.includes(about)) return; setTold([...told, about]); return SLEEP[about] }
}
