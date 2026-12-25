import { Ban, Check, CircleCheck, CircleDashed, UserX, type LucideIcon } from 'lucide-react'
import type { AppointmentView } from '@shared/types'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'

type Status = AppointmentView['status']
export const STATUS: Record<Status, { label: string; icon: LucideIcon; className: string }> = {
  unconfirmed: { label: 'Not confirmed', icon: CircleDashed, className: 'text-warning' },
  confirmed: { label: 'Confirmed', icon: CircleCheck, className: 'text-brand' },
  showed: { label: 'Showed', icon: Check, className: 'text-success' },
  no_show: { label: 'No-show', icon: UserX, className: 'text-destructive' },
  cancelled: { label: 'Cancelled', icon: Ban, className: 'text-muted-foreground' },
  invalid: { label: 'Invalid', icon: Ban, className: 'text-muted-foreground' },
}
const CHOICES: Status[] = ['confirmed', 'showed', 'no_show', 'cancelled']

/** The four outcomes side by side, for the appointment card. */
export function StatusButtons({ value, onChange }: { value: Status; onChange: (status: Status) => void }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" value={value} onValueChange={v => { if (v) onChange(v as Status) }} aria-label="Status" className="w-full">
      {CHOICES.map(s => {
        const { icon: Icon, className } = STATUS[s]
        return <ToggleGroupItem key={s} value={s} className="flex-auto gap-1 px-1.5 text-xs font-normal data-[state=on]:font-medium"><Icon className={cn('size-3.5', value === s ? className : 'text-muted-foreground')} />{s === 'cancelled' ? (value === s ? 'Cancelled' : 'Cancel') : STATUS[s].label}</ToggleGroupItem>
      })}
    </ToggleGroup>
  )
}
/** The current status as a small button that opens the choices, for lists. */
export function StatusMenu({ value, onChange }: { value: Status; onChange: (status: Status) => void }) {
  const { icon: Icon, label, className } = STATUS[value]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="ghost" size="xs" aria-label={`Status: ${label}. Change it`} className="font-normal"><Icon className={className} />{label}</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {CHOICES.filter(s => s !== value).map(s => { const C = STATUS[s]; return <DropdownMenuItem key={s} onSelect={() => onChange(s)}><C.icon className={C.className} />{s === 'cancelled' ? 'Cancel it' : C.label}</DropdownMenuItem> })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
