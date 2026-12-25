import { addBusinessDays, addDays, addHours, nextMonday, roundToNearestMinutes, set } from 'date-fns'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { resultId, resultName, THEN, type CallResult, type Resulted, type Then } from '@shared/calls'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DueChoices } from '@/features/tasks/due-picker'
import { dueLabel, endOfDay, hasTime } from '@/features/tasks/parse'
import { api, showError } from '@/lib/api'
import { cn } from '@/lib/utils'

const NONE: CallResult[] = []
/** How a call can have gone, in your order. Also the hidden ones and those you removed, because old calls have them. */
export const useResults = () => useQuery({ queryKey: ['calls', 'results'], queryFn: () => api.get<CallResult[]>('/phone/results') }).data ?? NONE
export const offered = (all: CallResult[]) => all.filter(r => !r.off && !r.gone)
/** "Answered", also for a call from before results had names of their own. */
export function useResultName() { const all = useResults(); return (saved: string | null | undefined) => resultName(all, saved) }

const at = (day: Date, hours: number) => set(day, { hours, minutes: 0, seconds: 0, milliseconds: 0 }).getTime()
type When = [label: string, at: number]
/** When to call back. A time, because they said one. */
const callBack = (now = new Date()): When[] => [
  ['In an hour', roundToNearestMinutes(addHours(now, 1), { nearestTo: 5 }).getTime()], ...(now.getHours() < 14 ? [['Today, 3 PM', at(now, 15)] as When] : []), ['Tomorrow, 9 AM', at(addDays(now, 1), 9)], ['Tomorrow, 2 PM', at(addDays(now, 1), 14)], ['Next week', at(nextMonday(now), 9)],
]
/** When to try again after nobody picked up. A day is enough. */
const tryAgain = (now = new Date()): When[] => [['Later today', roundToNearestMinutes(addHours(now, 2), { nearestTo: 5 }).getTime()], ['Next working day', endOfDay(addBusinessDays(now, 1))], ['In 3 days', endOfDay(addDays(now, 3))], ['Next week', endOfDay(nextMonday(now))]]

/** "tomorrow", "Monday, 2 PM", for the middle of a sentence. */
export const dueIn = (ms: number) => dueLabel(ms).replace(/^(Today|Tomorrow)/, w => w.toLowerCase())

function Another({ onPick, children, dayOnly, side }: { onPick: (at: number) => void; children: React.ReactNode; dayOnly?: boolean; side?: 'top' | 'bottom' }) {
  const [open, setOpen] = useState(false), [value, setValue] = useState<number | null>(null)
  return (
    <Popover open={open} onOpenChange={o => { setOpen(o); if (!o) setValue(null) }}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="z-[70] w-80 p-0" side={side} align="end" collisionPadding={8}>
        <DueChoices value={value} dayOnly={dayOnly} onChange={ms => { if (dayOnly) { if (ms) onPick(ms) } else setValue(ms) }} onDone={() => { if (dayOnly) setOpen(false) }} />
        {!dayOnly && value && <div className="border-t p-2"><Button size="sm" variant="secondary" className="w-full" onClick={() => { setOpen(false); onPick(value) }}>Call back {dueIn(value)}{!hasTime(value) && ', any time'}</Button></div>}
      </PopoverContent>
    </Popover>
  )
}
/** Asked after "Call back" and your own results that want a day. */
export function AskWhen({ name, onPick, onCancel, numbered }: { name: string; onPick: (at: number) => void; onCancel: () => void; numbered?: boolean }) {
  return (
    <div role="group" aria-label={`${name}: when?`} className="space-y-2 rounded-md bg-muted p-2.5">
      <div className="flex items-center justify-between"><p className="text-[13px] font-medium">Call again when?</p><Button data-back variant="ghost" size="xs" className="text-muted-foreground" onClick={onCancel}>Back</Button></div>
      <div className="flex flex-wrap gap-1.5">
        {callBack().map(([label, ms], i) => <Button key={label} data-when={i + 1} variant="outline" size="sm" className="font-normal" onClick={() => onPick(ms)}>{numbered && <Kbd className="max-md:hidden">{i + 1}</Kbd>}{label}</Button>)}
        <Another onPick={onPick}><Button variant="outline" size="sm" className="font-normal">Another time</Button></Another>
      </div>
    </div>
  )
}
/** Changes when to call again, with one click. */
export function ChangeDay({ due, onPick }: { due: number; onPick: (at: number) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="ghost" size="xs" className="font-normal" aria-label={`Call again ${dueIn(due)}. Change it`}>{dueLabel(due)}<ChevronDown /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="z-[70]">{tryAgain().map(([label, ms]) => <DropdownMenuItem key={label} onSelect={() => onPick(ms)}>{label}<span className="ml-auto pl-4 text-xs text-muted-foreground">{dueLabel(ms)}</span></DropdownMenuItem>)}</DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A name, and what happens with the call. */
export function AddResult({ onAdded, children, align = 'start' }: { onAdded?: (r: CallResult) => void; children: React.ReactNode; align?: 'start' | 'end' }) {
  const [open, setOpen] = useState(false), [name, setName] = useState(''), [then, setThen] = useState<Then>('done'), [saving, setSaving] = useState(false)
  const add = async () => {
    if (!name.trim() || saving) return
    setSaving(true)
    try { const r = await api.post<CallResult>('/phone/results', { name, then }); setOpen(false); setName(''); setThen('done'); if (onAdded) onAdded(r); else toast.success(`"${r.name}" is on the list`) } catch (err) { showError(err) } finally { setSaving(false) }
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="z-[70] w-72 space-y-3" align={align} collisionPadding={8}>
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); e.stopPropagation(); void add() }}>
          <Input aria-label="Name of the result" autoFocus maxLength={40} placeholder="Like Asked for a quote" value={name} onChange={e => setName(e.target.value)} />
          <ThenSelect value={then} onChange={setThen} className="w-full" />
          <Button type="submit" size="sm" variant="secondary" className="w-full" disabled={!name.trim() || saving}>Add it</Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}
export const ThenSelect = ({ value, onChange, className, label = 'What happens then' }: { value: Then; onChange: (then: Then) => void; className?: string; label?: string }) => (
  <Select value={value} onValueChange={v => onChange(v as Then)}>
    <SelectTrigger size="sm" aria-label={label} className={className}><SelectValue /></SelectTrigger>
    <SelectContent position="popper" className="z-[70]">{(Object.keys(THEN) as Then[]).map(t => <SelectItem key={t} value={t}>{THEN[t]}</SelectItem>)}</SelectContent>
  </Select>
)

/** One click for how it went. `numbered` shows the keys that do the same. */
export function ResultButtons({ value, onPick, numbered }: { value: string | null | undefined; onPick: (r: CallResult) => void; numbered?: boolean }) {
  const all = offered(useResults()), now = resultId(value)
  return (
    <div role="group" aria-label="How it went" className="flex flex-wrap gap-1.5">
      {all.map((r, i) => (
        <Button key={r.id} data-result={r.id} data-key={i < 9 ? i + 1 : undefined} variant="outline" size="sm" aria-pressed={now === r.id} onClick={() => onPick(r)} className={cn('font-normal', now === r.id && 'border-foreground/40 bg-accent font-medium dark:bg-accent')}>
          {numbered && i < 9 && <Kbd className="max-md:hidden">{i + 1}</Kbd>}{r.name}
        </Button>
      ))}
      <AddResult onAdded={onPick}><Button variant="ghost" size="sm" className="font-normal text-muted-foreground"><Plus />Add your own</Button></AddResult>
    </div>
  )
}

/** Puts right how an old call went. Its task and do-not-disturb follow. */
export function ResultMenu({ call }: { call: { id: string; outcome: string | null } }) {
  const all = useResults(), now = resultId(call.outcome), name = resultName(all, call.outcome), [asking, setAsking] = useState<CallResult | null>(null)
  const save = (outcome: string | null, when?: number) => {
    setAsking(null)
    api.patch<Resulted>(`/phone/calls/${call.id}`, { outcome, at: when }).then(done => toast.success(outcome ? `Saved as "${resultName(all, outcome)}"` : 'Result taken back', { description: done.tasks.map(t => `"${t.title}" ${t.completedAt ? 'is done' : `is ${t.dueAt ? `due ${dueIn(t.dueAt)}` : 'open'}`}`).join('. ') || undefined, action: { label: 'Undo', onClick: () => void api.patch(`/phone/calls/${call.id}`, done.before).catch(showError) } }), showError)
  }
  if (asking) return <AskWhen name={asking.name} onPick={ms => save(asking.id, ms)} onCancel={() => setAsking(null)} />
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="ghost" size="xs" className={cn('-ml-2 font-normal', !name && 'text-muted-foreground')} aria-label={name ? `Result: ${name}. Change it` : 'Say how it went'}>{name ?? 'How did it go?'}<ChevronDown /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup value={now ?? ''} onValueChange={id => { const r = all.find(x => x.id === id)!; if (r.then === 'ask') setAsking(r); else save(id) }}>{all.filter(r => (!r.off && !r.gone) || r.id === now).map(r => <DropdownMenuRadioItem key={r.id} value={r.id}>{r.name}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup>
        {now && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => save(null)}>No result</DropdownMenuItem></>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
