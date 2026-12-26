import { CalendarDays, Check, ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { ALL_TIME, RANGES, rangeLabel } from '@shared/metrics'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import type { ReportRange } from './range'

const toDate = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d) }
const toDay = (date: Date) => date.toLocaleDateString('en-CA')

/** The dates a report looks at: a preset, two days picked in a calendar, or everything. */
export function RangePicker({ range, allTime = true, onPick, inherit, className }: { range: Pick<ReportRange, 'range' | 'from' | 'to' | 'today'>; allTime?: boolean; onPick: (range: string) => void; /** What "no dates of its own" is called, for a widget that can follow the page. */ inherit?: { label: string; on: boolean; choose: () => void }; className?: string }) {
  const [open, setOpen] = useState(false), [days, setDays] = useState<{ from?: Date; to?: Date } | null>(null)
  const pick = (value: string) => { onPick(value); setOpen(false) }
  const groups = [...RANGES.map(g => g.map(p => ({ value: p.value, label: p.label }))), ...(allTime ? [[{ value: ALL_TIME, label: 'All time' }]] : [])]
  const row = (label: string, on: boolean, act: () => void, key = label) => (
    <button key={key} type="button" role="menuitemradio" aria-checked={on} onClick={act} className="flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"><Check className={cn('size-4 shrink-0', !on && 'opacity-0')} />{label}</button>
  )
  return (
    <Popover open={open} onOpenChange={o => { setOpen(o); if (o) setDays(range.range.includes('..') ? { from: toDate(range.from), to: toDate(range.to) } : null) }}>
      <PopoverTrigger asChild><Button variant="outline" size="sm" aria-label={`Dates: ${inherit?.on ? inherit.label : rangeLabel(range.range)}`} className={cn('font-normal', className)}><CalendarDays className="text-muted-foreground max-sm:hidden" /><span className="truncate">{inherit?.on ? inherit.label : rangeLabel(range.range)}</span><ChevronDown className="opacity-50" /></Button></PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} className="max-h-(--radix-popover-content-available-height) w-auto overflow-y-auto p-1">
        {days ? (
          <div>
            <Calendar mode="range" autoFocus defaultMonth={days.from ?? toDate(range.today)} selected={days.from ? { from: days.from, to: days.to } : undefined}
              onDayClick={day => { if (!days.from || days.to) return setDays({ from: day }); const [a, b] = [days.from, day].sort((x, y) => x.getTime() - y.getTime()); pick(`${toDay(a)}..${toDay(b)}`) }} />
            <p className="flex items-center justify-between gap-2 border-t py-1 pr-1 pl-3 text-xs text-muted-foreground">{days.from && !days.to ? 'Now the last day' : 'Pick the first day'}<Button variant="ghost" size="xs" onClick={() => setDays(null)}>Back</Button></p>
          </div>
        ) : (
          <div role="menu" aria-label="Dates" className="w-48" onKeyDown={e => { const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!step) return; e.preventDefault(); const all = [...e.currentTarget.querySelectorAll<HTMLElement>('button')]; all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]?.focus() }}>
            {inherit && <div className="border-b pb-1 mb-1">{row(inherit.label, inherit.on, () => { inherit.choose(); setOpen(false) })}</div>}
            {groups.map((g, i) => <div key={i} className="border-b py-1 first:pt-0">{g.map(p => row(p.label, !inherit?.on && p.value === range.range, () => pick(p.value), p.value))}</div>)}
            <div className="pt-1">{row(range.range.includes('..') && !inherit?.on ? 'Pick other dates' : 'Pick dates', !inherit?.on && range.range.includes('..'), () => setDays(range.range.includes('..') ? { from: toDate(range.from), to: toDate(range.to) } : {}))}</div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
