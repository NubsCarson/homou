import { CalendarClock } from 'lucide-react'
import { useState } from 'react'
import { DateTimePicker } from '@/components/app/date-time'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenuItem, DropdownMenuShortcut } from '@/components/ui/dropdown-menu'
import { dateTime, shortWhen, timeLabel } from '@/lib/format'
import { laterChoices } from './data'

/** Menu items with quick times. "Pick a time" opens the dialog below, which has to live outside the menu. */
export function LaterItems({ onPick, onCustom }: { onPick: (at: number) => void; onCustom: () => void }) {
  return (
    <>
      {laterChoices().map(c => <DropdownMenuItem key={c.label} onSelect={() => onPick(c.at)}>{c.label}<DropdownMenuShortcut className="tracking-normal">{shortWhen(c.at) === timeLabel(c.at) ? timeLabel(c.at) : `${new Date(c.at).toLocaleDateString('en-US', { weekday: 'short' })}, ${timeLabel(c.at)}`}</DropdownMenuShortcut></DropdownMenuItem>)}
      <DropdownMenuItem onSelect={onCustom}><CalendarClock />Pick a date and time</DropdownMenuItem>
    </>
  )
}
export function PickTimeDialog({ open, onOpenChange, onPick, title, description, action }: { open: boolean; onOpenChange: (open: boolean) => void; onPick: (at: number) => void; title: string; description?: string; action: string }) {
  const [at, setAt] = useState<number | null>(null)
  const past = at != null && at <= Date.now()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[30%] sm:max-w-sm">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description ?? 'Choose a day and time.'}</DialogDescription></DialogHeader>
        <DateTimePicker value={at} onChange={setAt} placeholder="Pick a date and time" />
        {past && <p className="text-xs text-destructive">That time has already passed.</p>}
        <DialogFooter><Button disabled={!at || past} onClick={() => { onPick(at!); onOpenChange(false); setAt(null) }}>{at && !past ? `${action} ${dateTime(at).replace(/^To/, 'to')}` : action}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
