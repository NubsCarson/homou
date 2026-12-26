import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CirclePause } from 'lucide-react'
import { Fragment } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import type { HoldView } from '@shared/views'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { dateTime, plural } from '@/lib/format'
import { putBack } from '@/lib/queries'
import { useIsOwner } from './sections'

const HOLD = ['settings', 'hold']
/** Null unless the owner went back to a backup and has not turned automations on again. What waits changes while it is there, so it is asked for now and then. */
const useHold = () => useQuery({ queryKey: HOLD, queryFn: () => api.get<HoldView | null>('/hold'), refetchInterval: q => (q.state.data ? 15_000 : false) }).data
function useTurnOn() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: () => api.del('/hold'), onMutate: () => { qc.setQueryData(HOLD, null) }, onSuccess: () => { toast.success('Automations are on again') }, onError: putBack('settings') }).mutate
}
const listed = ({ waiting: w }: HoldView) => [
  w.campaigns && { text: plural(w.campaigns, 'email campaign'), to: '/workflows' }, w.people && { text: `${plural(w.people, 'person', 'people')} in automations`, to: '/workflows' },
  w.messages && { text: plural(w.messages, 'planned message') }, w.agents && { text: plural(w.agents, 'agent'), to: '/agents' },
].filter(x => !!x)

/** In the menu, so it is there on every screen. */
export function HoldLine() {
  const hold = useHold(), turnOn = useTurnOn(), owner = useIsOwner()
  if (!hold) return null
  return (
    <div role="status" className="space-y-0.5 px-2 py-1.5 text-xs text-pretty text-muted-foreground">
      <p><span className="font-medium text-foreground">Automations are on hold.</span> Waiting: {listed(hold).map(x => x.text).join(', ') || 'nothing'}</p>
      {owner && <Button variant="link" className="h-auto p-0 text-xs" onClick={() => turnOn()}>Turn them on again</Button>}
    </div>
  )
}
/** On Home. */
export function HoldNotice() {
  const hold = useHold(), turnOn = useTurnOn(), owner = useIsOwner()
  if (!hold) return null
  const list = listed(hold)
  return (
    <section aria-label="Automations are on hold" className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border px-4 py-3">
      <CirclePause className="size-4 shrink-0 self-start mt-0.5 text-warning" />
      <div className="min-w-0 flex-1 basis-64 space-y-1">
        <p className="font-medium">Automations are on hold</p>
        <p className="text-[13px] text-pretty text-muted-foreground">{owner ? 'You' : 'An owner'} went back to how things were {dateTime(hold.to).replace(/^(To|Ye)/, start => start.toLowerCase())}. Some of what was waiting then may have gone out since, so nothing goes out by itself until {owner ? 'you turn' : 'an owner turns'} automations on again.</p>
        <p className="text-[13px] text-pretty">Waiting: {list.length ? list.map((x, i) => <Fragment key={x.text}>{i > 0 && ', '}{x.to ? <Link to={x.to} className="font-medium underline-offset-4 hover:underline">{x.text}</Link> : <span className="font-medium">{x.text}</span>}</Fragment>) : 'nothing right now'}.</p>
      </div>
      {owner && <Button variant="outline" size="sm" onClick={() => turnOn()}>Turn on again</Button>}
    </section>
  )
}
