import { useMutation } from '@tanstack/react-query'
import { CalendarDays, CircleDollarSign, Hash, Link2, ListChecks, Mail, Phone, Plus, SquareCheck, TextCursorInput, TextInitial, Trash2, Type, UserRound, X, type LucideIcon } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import type { FieldKind } from '@shared/fields'
import type { CustomField } from '@shared/types'
import { EmptyState } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { NameInput } from '@/features/contacts/name-input'
import { SortableList, SortableRow } from '@/features/contacts/sortable'
import { api, showError } from '@/lib/api'
import { putBack, queryClient, useFields, useTeam } from '@/lib/queries'
import { CopyTag, stillUsed, type UsedBy } from './values'

type RecordKind = CustomField['object']
const KINDS: Record<FieldKind, { label: string; icon: LucideIcon }> = {
  text: { label: 'Short text', icon: Type }, longtext: { label: 'Long text', icon: TextInitial }, number: { label: 'Number', icon: Hash }, money: { label: 'Money', icon: CircleDollarSign }, date: { label: 'Date', icon: CalendarDays },
  select: { label: 'Pick one', icon: ListChecks }, multiselect: { label: 'Pick several', icon: ListChecks }, checkbox: { label: 'Yes or no', icon: SquareCheck }, url: { label: 'Link', icon: Link2 }, email: { label: 'Email', icon: Mail }, phone: { label: 'Phone', icon: Phone }, member: { label: 'Teammate', icon: UserRound },
}
/** Types that can turn into each other without breaking what is already saved. */
const FAMILIES: FieldKind[][] = [['text', 'longtext', 'url', 'email', 'phone'], ['number', 'money']]
const RECORDS: [RecordKind, string][] = [['contact', 'Contacts'], ['company', 'Companies'], ['opportunity', 'Opportunities']]
const hasChoices = (type: FieldKind) => type === 'select' || type === 'multiselect'

export function FieldSettings() {
  const { data, isPending } = useFields()
  const [object, setObject] = useState<RecordKind>('contact')
  const [editing, setEditing] = useState<CustomField | 'new' | null>(null)
  const fields = data?.filter(f => f.object === object) ?? []
  const setAll = (next: (old: CustomField[]) => CustomField[]) => queryClient.setQueryData<CustomField[]>(['fields'], old => old && next(old))
  const patch = (field: CustomField, body: Partial<CustomField>) => { setAll(old => old.map(f => (f.id === field.id ? { ...f, ...body } : f))); api.patch(`/fields/${field.id}`, body).catch(putBack('fields')) }
  const reorder = (ids: string[]) => { setAll(old => [...old.filter(f => !ids.includes(f.id)), ...ids.map(id => old.find(f => f.id === id)!)]); api.post('/fields/order', { ids }).catch(putBack('fields')) }
  const remove = (field: CustomField) => {
    const { name, type, options, position, key } = field
    setAll(old => old.filter(f => f.id !== field.id))
    // What people had filled in is kept, so Undo brings everything back.
    api.del<UsedBy>(`/fields/${field.id}`).then(r => toast(`Deleted "${name}"`, { description: stillUsed(r), duration: 10_000, action: { label: 'Undo', onClick: () => void api.post('/fields', { object: field.object, name, type, options, position, key }).catch(showError) } }), putBack('fields'))
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup type="single" variant="outline" size="sm" value={object} onValueChange={v => v && setObject(v as RecordKind)} aria-label="Fields of">{RECORDS.map(([k, label]) => <ToggleGroupItem key={k} value={k}>{label}</ToggleGroupItem>)}</ToggleGroup>
        <Button size="sm" variant="outline" onClick={() => setEditing('new')}><Plus />Add field</Button>
      </div>
      {isPending ? <div className="space-y-2"><Skeleton className="h-12" /><Skeleton className="h-12" /></div> : !fields.length ? (
        <EmptyState icon={TextCursorInput} title="No extra fields yet" description={{ contact: 'Keep anything about a person that has no place yet, like a budget, a renewal date or a favorite product.', company: 'Keep anything about a company that has no place yet, like its size or account number.', opportunity: 'Keep anything about an opportunity that has no place yet, like a contract length or a competitor.' }[object]} />
      ) : (
        <SortableList ids={fields.map(f => f.id)} onReorder={reorder}>
          <div className="divide-y rounded-lg border">
            {fields.map(f => {
              const kind = KINDS[f.type]
              return (
                <SortableRow key={f.id} id={f.id} label={f.name} className="h-12 gap-1 px-1.5">
                  <NameInput value={f.name} label={`Name of ${f.name}`} onSave={name => patch(f, { name })} />
                  <Button variant="ghost" size="xs" className="w-32 shrink-0 justify-start text-muted-foreground" onClick={() => setEditing(f)}><kind.icon />{hasChoices(f.type) ? `${kind.label}, ${f.options.length}` : kind.label}</Button>
                  <div className="flex w-56 justify-start @max-lg:hidden"><CopyTag tag={`${f.object}.${f.key}`} /></div>
                  <Button variant="ghost" size="icon-xs" aria-label={`Delete ${f.name}`} title="Delete" className="shrink-0 text-muted-foreground" onClick={() => remove(f)}><Trash2 /></Button>
                </SortableRow>
              )
            })}
          </div>
        </SortableList>
      )}
      <Dialog open={!!editing} onOpenChange={o => { if (!o) setEditing(null) }}><DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-md">{editing && <FieldForm key={editing === 'new' ? 'new' : editing.id} object={object} field={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}</DialogContent></Dialog>
    </div>
  )
}
function FieldForm({ object, field, onClose }: { object: RecordKind; field: CustomField | null; onClose: () => void }) {
  const [name, setName] = useState(field?.name ?? '')
  const [type, setType] = useState<FieldKind>(field?.type ?? 'text')
  // Each choice remembers what it used to be called, so records that have it are renamed too.
  const [choices, setChoices] = useState<{ was: string | null; text: string }[]>(() => [...(field?.options ?? []).map(o => ({ was: o, text: o })), { was: null, text: '' }])
  const team = useTeam(), types = field ? FAMILIES.find(f => f.includes(field.type)) ?? [field.type] : (Object.keys(KINDS) as FieldKind[]).filter(k => k !== 'member' || team.length > 0)
  const filled = choices.map(c => ({ ...c, text: c.text.trim() })).filter(c => c.text)
  const options = [...new Set(filled.map(c => c.text))]
  const removed = field?.options.filter(o => !filled.some(c => c.was === o)) ?? []
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), type, options: hasChoices(type) ? options : [] }
      const renames = Object.fromEntries(filled.filter(c => c.was && c.was !== c.text).map(c => [c.was!, c.text]))
      return field ? api.patch(`/fields/${field.id}`, { ...body, renames }) : api.post('/fields', { ...body, object })
    },
    onSuccess: onClose,
  })
  const ready = !!name.trim() && (!hasChoices(type) || options.length > 0)
  const submit = (e: FormEvent) => { e.preventDefault(); if (ready) save.mutate() }
  const edit = (i: number, text: string) => setChoices(old => { const next = old.map((c, n) => (n === i ? { ...c, text } : c)); return next.at(-1)!.text ? [...next, { was: null, text: '' }] : next })
  return (
    <form onSubmit={submit} className="min-w-0 space-y-4">
      <DialogHeader><DialogTitle>{field ? 'Change field' : `Add a field to ${{ contact: 'contacts', company: 'companies', opportunity: 'opportunities' }[object]}`}</DialogTitle><DialogDescription className="sr-only">Name it and choose what goes in it.</DialogDescription></DialogHeader>
      <div className="space-y-1.5"><Label htmlFor="field-name">Name</Label><Input id="field-name" autoFocus autoComplete="off" value={name} onChange={e => setName(e.target.value)} /></div>
      <div className="space-y-1.5">
        <Label htmlFor="field-type">What goes in it</Label>
        <Select value={type} onValueChange={t => setType(t as FieldKind)} disabled={types.length < 2}>
          <SelectTrigger id="field-type" className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>{types.map(t => { const { label, icon: Icon } = KINDS[t]; return <SelectItem key={t} value={t}><Icon />{label}</SelectItem> })}</SelectContent>
        </Select>
      </div>
      {hasChoices(type) && (
        <div className="space-y-1.5">
          <Label>Choices</Label>
          <div className="space-y-1.5">
            {choices.map((c, i) => (
              <div key={i} className="flex items-center gap-1">
                <Input aria-label={`Choice ${i + 1}`} placeholder={i === choices.length - 1 ? 'Add a choice' : ''} value={c.text} onChange={e => edit(i, e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && c.text.trim()) { e.preventDefault(); e.currentTarget.closest('div')?.nextElementSibling?.querySelector('input')?.focus() } }} />
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove choice ${i + 1}`} className={i === choices.length - 1 ? 'invisible' : 'text-muted-foreground'} onClick={() => setChoices(choices.filter((_, n) => n !== i))}><X /></Button>
              </div>
            ))}
          </div>
          {!!removed.length && <p className="text-[13px] text-muted-foreground">Anyone who has {removed.map(r => `"${r}"`).join(', ')} keeps it until you change it.</p>}
        </div>
      )}
      <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!ready || save.isPending}>{field ? 'Save' : 'Add field'}</Button></DialogFooter>
    </form>
  )
}
