import { format, set, startOfDay } from 'date-fns'
import { CalendarDays, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { dateTime, dayLabel } from '@/lib/format'
import { cn } from '@/lib/utils'

/** A date, or a date and time. Values are ms timestamps. */
const years = (n: number) => new Date(new Date().getFullYear() + n, 0)
export function DateTimePicker({ value, onChange, withTime = true, placeholder = 'Pick a date', className, clearable = true }: { value: number | null | undefined; onChange: (ms: number | null) => void; withTime?: boolean; placeholder?: string; className?: string; clearable?: boolean }) {
  const [open, setOpen] = useState(false)
  const pickDay = (day: Date | undefined) => {
    // A second click on the day it already is means it stays that day.
    if (!withTime) setOpen(false)
    if (!day) return
    const base = value ? new Date(value) : set(day, { hours: 9, minutes: 0 })
    onChange(withTime ? set(startOfDay(day), { hours: base.getHours(), minutes: base.getMinutes() }).getTime() : startOfDay(day).getTime())
  }
  return (
    <div className={cn('relative', className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" className={cn('w-full justify-start font-normal', !value && 'text-muted-foreground', value && clearable && 'pr-8')}><CalendarDays />{value ? (withTime ? dateTime(value) : dayLabel(value)) : placeholder}</Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          {/* A birthday is hundreds of months away, so month and year can be picked. */}
          <Calendar mode="single" {...(!withTime && { captionLayout: 'dropdown', startMonth: years(-110), endMonth: years(20) })} selected={value ? new Date(value) : undefined} defaultMonth={value ? new Date(value) : undefined} onSelect={pickDay} />
          {withTime && (
            <div className="border-t p-3">
              <Input type="time" aria-label="Time" value={value ? format(value, 'HH:mm') : '09:00'} onChange={e => { const [hours, minutes] = e.target.value.split(':').map(Number); if (!Number.isNaN(hours)) onChange(set(value ?? startOfDay(new Date()), { hours, minutes, seconds: 0, milliseconds: 0 }).getTime()) }} />
            </div>
          )}
        </PopoverContent>
      </Popover>
      {value && clearable ? <Button variant="ghost" size="icon-xs" aria-label="Clear date" className="absolute inset-y-0 right-1.5 my-auto text-muted-foreground" onClick={() => onChange(null)}><X /></Button> : null}
    </div>
  )
}
