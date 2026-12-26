import { format, parse } from 'date-fns'
import { Trash2 } from 'lucide-react'
import type { DayOff } from '@shared/slots'
import type { Availability, DayKey } from '@shared/types'
import { MultiSelect } from '@/components/app/multi-select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { dayLabel } from '@/lib/format'

const WEEK: { value: DayKey; label: string }[] = [{ value: 'mon', label: 'Monday' }, { value: 'tue', label: 'Tuesday' }, { value: 'wed', label: 'Wednesday' }, { value: 'thu', label: 'Thursday' }, { value: 'fri', label: 'Friday' }, { value: 'sat', label: 'Saturday' }, { value: 'sun', label: 'Sunday' }]
const clock = (hhmm: string) => (hhmm === '24:00' ? 'midnight' : format(parse(hhmm, 'HH:mm', 0), hhmm.endsWith(':00') ? 'h a' : 'h:mm a'))
const openOn = (hours: Availability) => WEEK.filter(d => hours[d.value]?.length)
/** "Mon to Fri, 9 AM to 5 PM". */
export function hoursText(hours: Availability): string {
  const open = openOn(hours), at = open.map(d => WEEK.indexOf(d)), short = open.map(d => d.label.slice(0, 3))
  if (!open.length) return 'No working days'
  const days = open.length === 7 ? 'Every day' : open.length > 2 && at.at(-1)! - at[0] === open.length - 1 ? `${short[0]} to ${short.at(-1)}` : short.join(', ')
  return new Set(open.map(d => JSON.stringify(hours[d.value]))).size > 1 ? `${days}, hours vary` : `${days}, ${hours[open[0].value]!.map(r => `${clock(r.start)} to ${clock(r.end)}`).join(' and ')}`
}
function Between({ start, end, onChange }: { start: string; end: string; onChange: (start: string, end: string) => void }) {
  const time = 'w-28 tabular-nums [&::-webkit-calendar-picker-indicator]:hidden'
  return (
    <div key={`${start}${end}`} className="flex items-center gap-2">
      <Input type="time" aria-label="From" defaultValue={start} onBlur={e => { if (e.target.value !== start) onChange(e.target.value, end) }} className={time} />
      <span className="text-muted-foreground">to</span>
      <Input type="time" aria-label="Until" defaultValue={end === '24:00' ? '23:59' : end} onBlur={e => { if (e.target.value !== end) onChange(start, e.target.value) }} className={time} />
    </div>
  )
}
/** One day that is not like the others: they are off, or work at other hours. */
export function OtherDay({ value: d, onChange, onRemove }: { value: DayOff; onChange: (day: DayOff) => void; onRemove: () => void }) {
  const at = d.hours?.[0], say = (day: string) => dayLabel(new Date(`${day}T00:00`).getTime()), name = `${say(d.from)}${d.to !== d.from ? ` to ${say(d.to)}` : ''}`, { from, to } = d
  return (
    <li className="flex flex-wrap items-center gap-2 py-1.5 pr-1.5 pl-3.5 tabular-nums">
      <span className="mr-auto">{name}</span>
      <Select value={at ? 'hours' : 'off'} onValueChange={v => onChange(v === 'off' ? { from, to } : { from, to, hours: [{ start: '09:00', end: '17:00' }] })}><SelectTrigger size="sm" aria-label={`What is different: ${name}`} className="w-32"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="off">Day off</SelectItem><SelectItem value="hours">Other hours</SelectItem></SelectContent></Select>
      {at && <Between start={at.start} end={at.end} onChange={(start, end) => { if (start && start < end) onChange({ from, to, hours: [{ start, end }] }) }} />}
      <Button variant="ghost" size="icon-xs" aria-label={`Take it off: ${name}`} className="text-muted-foreground" onClick={onRemove}><Trash2 /></Button>
    </li>
  )
}
/** Which days, and from when to when. The same hours on each of them, which is all most people need. */
export function HoursField({ value, onChange }: { value: Availability | null; onChange: (hours: Availability | null) => void }) {
  const days = value ? openOn(value).map(d => d.value) : [], { start, end } = (value && days.length && value[days[0]]?.[0]) || { start: '09:00', end: '17:00' }
  const save = (on: DayKey[], from: string, to: string) => { if (from && to && from < to) onChange(on.length ? Object.fromEntries(WEEK.map(d => [d.value, on.includes(d.value) ? [{ start: from, end: to }] : []])) : null) }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <MultiSelect aria-label="Working days" options={WEEK} value={days} onChange={v => save(v as DayKey[], start, end)} placeholder="Always reachable" className="w-56 max-sm:w-full" />
      {days.length > 0 && <Between start={start} end={end} onChange={(from, to) => save(days, from, to)} />}
    </div>
  )
}
