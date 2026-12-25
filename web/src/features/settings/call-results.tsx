import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ALWAYS_ON, THEN, type CallResult } from '@shared/calls'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SortableList, SortableRow } from '@/features/contacts/sortable'
import { AddResult, ThenSelect, useResults } from '@/features/phone/results'
import { api, showError } from '@/lib/api'
import { cn } from '@/lib/utils'

const KEY = ['calls', 'results']
/** What you can say about a call, in your order and with your own ones. */
export function CallResults() {
  const all = useResults(), qc = useQueryClient(), shown = all.filter(r => !r.gone)
  const save = useMutation({
    mutationFn: (next: CallResult[]) => api.patch<{ results: CallResult[]; usedBy: string[] }>('/phone/results', { results: next.map(({ id, name, then, off }) => ({ id, name, then, off })) }),
    onMutate: next => { qc.setQueryData(KEY, [...next, ...all.filter(r => !next.some(n => n.id === r.id)).map(r => ({ ...r, gone: true }))]) },
    onSuccess: ({ results }) => qc.setQueryData(KEY, results), onError: err => { showError(err); void qc.invalidateQueries({ queryKey: KEY }) },
  })
  const names = (usedBy: string[]) => new Intl.ListFormat('en').format(usedBy.map(n => `"${n}"`))
  const patch = (id: string, change: Partial<CallResult>) => save.mutate(shown.map(r => (r.id === id ? { ...r, ...change } : r)), { onSuccess: ({ usedBy }) => { if (change.off && usedBy.length) toast(`Nobody can choose "${shown.find(r => r.id === id)!.name}" now`, { description: `Your automation${usedBy.length > 1 ? 's' : ''} ${names(usedBy)} still wait${usedBy.length > 1 ? '' : 's'} for it. Choose another result there, or show it again.`, duration: 12_000 }) } })
  const remove = (r: CallResult) => save.mutate(shown.filter(x => x.id !== r.id), { onSuccess: ({ usedBy }) => { toast(`"${r.name}" is removed. Old calls keep it`, { description: usedBy.length ? `Still used by ${names(usedBy)}. Choose another result there.` : undefined, duration: usedBy.length ? 12_000 : undefined, action: { label: 'Undo', onClick: () => save.mutate(shown) } }) } })
  return (
    <section aria-labelledby="call-results">
      <h3 id="call-results" className="font-semibold">How calls went</h3>
      <p className="mt-1 mb-4 text-[13px] text-pretty text-muted-foreground">What you choose from after a call. It decides what happens with the call on your list, and automations can start with it.</p>
      <SortableList ids={shown.map(r => r.id)} onReorder={ids => save.mutate(ids.map(id => shown.find(r => r.id === id)!))}>
        <div className="divide-y rounded-lg border">{shown.map(r => <ResultRow key={r.id} result={r} onChange={change => patch(r.id, change)} onRemove={() => remove(r)} />)}</div>
      </SortableList>
      <AddResult><Button variant="outline" size="sm" className="mt-3"><Plus />Add your own</Button></AddResult>
    </section>
  )
}
function ResultRow({ result: r, onChange, onRemove }: { result: CallResult; onChange: (change: Partial<CallResult>) => void; onRemove: () => void }) {
  const [name, setName] = useState(r.name), keep = () => { const next = name.trim(); if (!next) setName(r.name); else if (next !== r.name) onChange({ name: next }) }
  // Also back to the old one when the new one was turned down.
  useEffect(() => setName(r.name), [r.name])
  return (
    <SortableRow id={r.id} label={r.name} className="min-h-11 flex-wrap gap-x-2 gap-y-1 px-2 py-1.5">
      <div className="min-w-32 flex-1">{r.own ? <Input aria-label="Name" maxLength={40} value={name} onChange={e => setName(e.target.value)} onBlur={keep} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setName(r.name) } }} className="h-8 border-transparent bg-transparent px-1.5 shadow-none hover:border-input dark:bg-transparent" /> : <span className={cn('px-1.5', r.off && 'text-muted-foreground')}>{r.name}{r.off && <span className="ml-2 text-xs">Hidden</span>}</span>}</div>
      {r.own ? <ThenSelect value={r.then} onChange={then => onChange({ then })} label={`What happens after ${r.name}`} className="max-sm:order-1 max-sm:ml-6 sm:w-68" /> : <span className="text-[13px] text-muted-foreground max-sm:hidden sm:w-68 sm:px-3">{r.id === 'do_not_call' ? 'Nobody calls them any more' : r.id === 'wrong_number' ? 'That number is not called again' : THEN[r.then]}</span>}
      {r.own ? <Button variant="ghost" size="icon-sm" aria-label={`Remove ${r.name}`} title="Remove" className="text-muted-foreground" onClick={onRemove}><Trash2 /></Button>
        : <Button variant="ghost" size="icon-sm" aria-label={r.off ? `Show ${r.name}` : `Hide ${r.name}`} title={ALWAYS_ON.includes(r.id) ? 'Always there, because calling one after another needs it' : r.off ? 'Show it' : 'Hide it'} disabled={ALWAYS_ON.includes(r.id)} className="text-muted-foreground" onClick={() => onChange({ off: !r.off })}>{r.off ? <EyeOff /> : <Eye />}</Button>}
    </SortableRow>
  )
}
