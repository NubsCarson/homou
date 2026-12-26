import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Zap } from 'lucide-react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import type { BookingReminders, ReminderChannel } from '@shared/booking'
import type { Calendar } from '@shared/types'
import { durationMs, type Duration } from '@shared/workflows'
import { MultiSelect } from '@/components/app/multi-select'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { NeedNote } from '@/features/needs/line'
import { useSleepNote } from '@/features/needs/sleep'
import { api, showError } from '@/lib/api'
import { useMe } from '@/lib/queries'
import { Line } from './calendar-rows'

const CHANNELS: Record<ReminderChannel, string> = { email: 'Email', sms: 'Text', both: 'Text and email' }
const TIMES: Duration[] = [{ amount: 1, unit: 'weeks' }, { amount: 2, unit: 'days' }, { amount: 1, unit: 'days' }, { amount: 3, unit: 'hours' }, { amount: 1, unit: 'hours' }, { amount: 15, unit: 'minutes' }]
const say = ({ amount, unit }: Duration) => `${amount} ${amount === 1 ? unit.slice(0, -1) : unit}`

/** Reminders for one type. Behind it is an ordinary automation, so everything beyond these switches is changed there. */
export function Reminders({ type }: { type: Calendar }) {
  const qc = useQueryClient(), key = ['workflows', 'reminders', type.id], sleep = useSleepNote(), opens = useMe()?.rights.automations !== false
  const { data: r } = useQuery({ queryKey: key, queryFn: () => api.get<BookingReminders>(`/calendars/${type.id}/reminders`) })
  if (!r) return <Skeleton className="h-16" />
  const save = async (patch: Partial<Pick<BookingReminders, 'on' | 'channel' | 'before'>>) => {
    await qc.cancelQueries({ queryKey: key })
    qc.setQueryData<BookingReminders>(key, { ...r, ...patch })
    try { qc.setQueryData(key, await api.patch<BookingReminders>(`/calendars/${type.id}/reminders`, patch)) } catch (err) { qc.setQueryData(key, r); showError(err) }
  }
  const times = [...TIMES, ...r.before.filter(b => !TIMES.some(t => durationMs(t) === durationMs(b)))].sort((a, b) => durationMs(b) - durationMs(a)), chosen = r.before.map(b => String(durationMs(b)))
  const turn = async (on: boolean) => { await save({ on }); const description = on && sleep('automation'); if (description) toast('Reminders are on', { description, duration: 15_000 }) }
  return (
    <section aria-label="Reminders" className="flex flex-col divide-y rounded-lg border">
      <Line label="Remind people before" text={r.on ? undefined : 'So that fewer of them forget.'}><Switch aria-label="Remind people before" checked={r.on} onCheckedChange={on => void turn(on)} /></Line>
      {r.on && !r.changed && (
        <>
          <Line label="How">
            <Select value={r.channel} onValueChange={v => void save({ channel: v as ReminderChannel })}>
              <SelectTrigger size="sm" aria-label="How to remind them" className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(CHANNELS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
            </Select>
          </Line>
          {/* The last one stays, because without any the switch above says it better. */}
          <Line label="How long before"><MultiSelect aria-label="How long before" options={times.map(t => ({ value: String(durationMs(t)), label: say(t) }))} value={chosen} onChange={v => void save({ before: times.filter(t => v.includes(String(durationMs(t)))) })} keepOne className="h-8 w-48 sm:w-60" /></Line>
        </>
      )}
      {r.on && r.channel !== 'sms' && <NeedNote name="email" className="rounded-none bg-transparent" />}
      {r.on && r.channel !== 'email' && <NeedNote name="texts" className="rounded-none bg-transparent" />}
      {r.on && r.workflow && (
        <div className="flex items-center gap-2 py-1.5 pr-1.5 pl-3.5 text-[13px] text-muted-foreground">
          <Zap className="size-4 shrink-0" />
          <p className="min-w-0 flex-1 truncate" title={r.workflow.name}>{r.changed ? 'You changed the steps in' : 'Runs as the automation'} "{r.workflow.name}"</p>
          {opens && <Button variant="ghost" size="xs" asChild><Link to={`/workflows/${r.workflow.id}`}>{r.changed ? 'Open it' : 'Change the wording'}</Link></Button>}
        </div>
      )}
      {r.on && r.others.map(w => <p key={w.id} className="px-3.5 py-2.5 text-[13px] text-pretty text-warning">Your automation "{opens ? <Link to={`/workflows/${w.id}`} className="underline underline-offset-4">{w.name}</Link> : w.name}" reminds them too, so they would hear it twice.</p>)}
    </section>
  )
}
