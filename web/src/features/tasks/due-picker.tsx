import { addDays, format, nextMonday, set } from 'date-fns'
import { Clock, Repeat, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { TaskRepeat } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { endOfDay, hasTime, repeatLabel } from './parse'

/** Moves a due date to another day and keeps its time, if it had one. */
export const toDay = (day: Date, from: number | null | undefined) => (from && hasTime(from) ? set(day, { hours: new Date(from).getHours(), minutes: new Date(from).getMinutes(), seconds: 0, milliseconds: 0 }).getTime() : endOfDay(day))
export const quickDays = (): [label: string, day: Date][] => [['Today', new Date()], ['Tomorrow', addDays(new Date(), 1)], ['Next week', nextMonday(new Date())]]
export const REPEATS: (TaskRepeat | null)[] = [null, { every: 'day', n: 1 }, { every: 'weekday', n: 1 }, { every: 'week', n: 1 }, { every: 'week', n: 2 }, { every: 'month', n: 1 }, { every: 'year', n: 1 }]

type Choices = { value: number | null; onChange: (ms: number | null) => void; /** Something was chosen that needs nothing after it. */ onDone: () => void; /** Only a day, no time. */ dayOnly?: boolean; repeat?: TaskRepeat | null; onRepeat?: (repeat: TaskRepeat | null) => void }
export function DueChoices({ value, onChange, onDone, dayOnly, repeat, onRepeat }: Choices) {
  const [addTime, setAddTime] = useState(false)
  const [month, setMonth] = useState(() => new Date(value ?? Date.now()))
  useEffect(() => { if (value) setMonth(new Date(value)) }, [value])
  const pick = (ms: number | null) => { onChange(ms); onDone() }
  const timed = value != null && hasTime(value)
  return (
    <>
      <div className="flex gap-1 border-b p-2">
        {quickDays().map(([label, day]) => <Button key={label} variant="ghost" size="sm" className="flex-1 px-2 font-normal" onClick={() => pick(toDay(day, value))}>{label}</Button>)}
      </div>
      <Calendar mode="single" className="mx-auto" selected={value ? new Date(value) : undefined} month={month} onMonthChange={setMonth} onSelect={d => { if (d) (dayOnly ? pick : onChange)(toDay(d, value)); else if (dayOnly) onDone() }} />
      <div className="flex flex-wrap items-center gap-1 border-t p-2">
        {!dayOnly && (timed || addTime
          ? <Input type="time" aria-label="Time" autoFocus={addTime} className="h-8 w-26 [&::-webkit-calendar-picker-indicator]:hidden" value={timed ? format(value, 'HH:mm') : ''} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onDone() } }} onChange={e => { const [hours, minutes] = e.target.value.split(':').map(Number); const day = value ?? Date.now(); onChange(Number.isNaN(hours) || minutes === undefined ? endOfDay(day) : set(day, { hours, minutes, seconds: 0, milliseconds: 0 }).getTime()) }} />
          : <Button variant="ghost" size="sm" className="font-normal" onClick={() => setAddTime(true)}><Clock />Add a time</Button>)}
        {onRepeat && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" size="sm" className={cn('font-normal', !repeat && 'text-muted-foreground')}><Repeat />{repeat ? repeatLabel(repeat) : 'Repeat'}</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="start">{REPEATS.map(r => <DropdownMenuItem key={r ? repeatLabel(r) : ''} onSelect={() => onRepeat(r)}>{r ? repeatLabel(r) : 'Does not repeat'}</DropdownMenuItem>)}</DropdownMenuContent>
          </DropdownMenu>
        )}
        {(value || dayOnly) && <Button variant="ghost" size="sm" className="ml-auto font-normal text-muted-foreground" onClick={() => pick(null)}><X />No date</Button>}
      </div>
    </>
  )
}
/** One day for several tasks at once. */
export function DayPicker({ onChange, children }: { onChange: (ms: number | null) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="w-auto p-0"><DueChoices value={null} onChange={onChange} onDone={() => setOpen(false)} dayOnly /></PopoverContent>
    </Popover>
  )
}
