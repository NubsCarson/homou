import { X } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { MailboxView, Protection } from '@shared/campaigns'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group'
import { Switch } from '@/components/ui/switch'
import { api } from '@/lib/api'
import { putBack, queryClient as qc } from '@/lib/queries'
import { cn } from '@/lib/utils'

export const LIST = ['mailboxes', 'list'], PROTECTION = ['mailboxes', 'protection']
export const useProtection = () => useQuery({ queryKey: PROTECTION, queryFn: () => api.get<Protection>('/mailboxes/protection') })
let changes = 0
/** Shows it first and saves it. An older answer never takes back what was changed after it. */
export async function patchProtection(patch: Partial<Protection>) {
  const mine = ++changes
  await qc.cancelQueries({ queryKey: PROTECTION })
  qc.setQueryData<Protection>(PROTECTION, old => old && { ...old, ...patch })
  api.patch<Protection>('/mailboxes/protection', patch).then(saved => { if (mine === changes) qc.setQueryData(PROTECTION, saved) }, putBack('mailboxes'))
}
/** Every tag in use, in the order of the alphabet. */
export const tagsOf = (mailboxes: Pick<MailboxView, 'tags'>[]) => [...new Set(mailboxes.flatMap(m => m.tags))].sort((a, b) => a.localeCompare(b))

export const Block = ({ title, note, action, children }: { title: string; note?: ReactNode; action?: ReactNode; children: ReactNode }) => <section className="space-y-4"><div className="flex items-start gap-3"><div className="min-w-0 flex-1"><h3 className="font-medium">{title}</h3>{note && <p className="text-[13px] text-pretty text-muted-foreground">{note}</p>}</div>{action}</div>{children}</section>
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId()
  return <div className="min-w-0 space-y-1.5"><label htmlFor={id} className="block text-[13px] font-medium">{label}</label>{children(id)}{hint && <p className="text-[13px] text-pretty text-muted-foreground">{hint}</p>}</div>
}
export function Toggle({ label, hint, checked, onChange }: { label: string; hint: ReactNode; checked: boolean; onChange: (on: boolean) => void }) {
  const id = useId()
  return <div className="flex items-start gap-4"><div className="min-w-0 flex-1"><label htmlFor={id} className="text-[13px] font-medium">{label}</label><p id={`${id}-hint`} className="text-[13px] text-pretty text-muted-foreground">{hint}</p></div><Switch id={id} aria-describedby={`${id}-hint`} checked={checked} onCheckedChange={onChange} className="mt-0.5" /></div>
}
/**
 * Saved when you leave the box. Out of range goes to the nearest number that is allowed. Null shows the placeholder, and emptying it
 * only counts with `onEmpty`.
 */
export function Amount({ id, value, min, max, unit, placeholder, className, onSave, onEmpty }: { id?: string; value: number | null; min: number; max: number; unit: string; placeholder?: string; className?: string; onSave: (n: number) => void; onEmpty?: () => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    setDraft(null)
    if (!draft.trim()) return void (value !== null && onEmpty?.())
    const n = Math.min(max, Math.max(min, Math.round(+draft)))
    if (n !== value) onSave(n)
  }
  return <InputGroup className={cn('w-36', className)}><InputGroupInput id={id} type="number" inputMode="numeric" min={min} max={max} placeholder={placeholder} className="tabular-nums" value={draft ?? value ?? ''} onChange={e => setDraft(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setDraft(null) }} /><InputGroupAddon align="inline-end"><InputGroupText>{unit}</InputGroupText></InputGroupAddon></InputGroup>
}

export const Chip = ({ children, onRemove, label, className }: { children: ReactNode; onRemove?: () => void; label?: string; className?: string }) => (
  <span className={cn('inline-flex h-5 max-w-40 min-w-0 items-center gap-1 rounded-md bg-muted px-1.5 text-xs text-muted-foreground', className)}><span className="truncate">{children}</span>{onRemove && <button type="button" aria-label={label} onClick={onRemove} className="-mr-0.5 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"><X className="size-3" /></button>}</span>
)
/** A short list of words. Enter or a comma adds one, and so does leaving the box. `ideas` are one click away. */
export function Words({ id, label, value, onChange, placeholder, ideas = [], max = 30 }: { id?: string; label?: string; value: string[]; onChange: (value: string[]) => void; placeholder: string; ideas?: string[]; max?: number }) {
  const [text, setText] = useState(''), has = (w: string) => value.some(v => v.toLowerCase() === w.toLowerCase()), more = ideas.filter(i => !has(i) && i.toLowerCase().includes(text.trim().toLowerCase())).slice(0, 8)
  const add = (typed: string) => { const fresh = typed.split(',').map(w => w.trim().slice(0, max)).filter((w, i, all) => w && !has(w) && all.indexOf(w) === i); setText(''); if (fresh.length) onChange([...value, ...fresh]) }
  return (
    <div className="space-y-2">
      {value.length > 0 && <div className="flex flex-wrap gap-1.5">{value.map(w => <Chip key={w} label={`Remove ${w}`} className="text-foreground" onRemove={() => onChange(value.filter(v => v !== w))}>{w}</Chip>)}</div>}
      <Input id={id} aria-label={label} value={text} placeholder={placeholder} autoComplete="off" onChange={e => (e.target.value.includes(',') ? add(e.target.value) : setText(e.target.value))} onBlur={() => add(text)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(text) } else if (e.key === 'Escape') setText(''); else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1)) }} />
      {/* Taken before the box is left, or half a word would be added as well. */}
      {more.length > 0 && <div className="flex flex-wrap gap-1.5">{more.map(i => <button key={i} type="button" onPointerDown={e => e.preventDefault()} onClick={() => { setText(''); onChange([...value, i]) }} className="inline-flex h-5 max-w-40 items-center rounded-md border border-dashed px-1.5 text-xs text-muted-foreground outline-none hover:border-foreground/30 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"><span className="truncate">{i}</span></button>)}</div>}
    </div>
  )
}
