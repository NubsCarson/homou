import { useMutation, useQuery } from '@tanstack/react-query'
import { Merge, UserRoundCheck } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import type { ContactView } from '@shared/types'
import { ContactAvatar, ContactPicker } from '@/components/app/contact'
import { EmptyState } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { api, showError } from '@/lib/api'
import { dayLabel, phoneText, plural } from '@/lib/format'
import { useContact, useFields } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { valueText } from './data'

type Side = 'a' | 'b'
/** Two people side by side. Only what differs needs a choice. */
function Compare({ a, b, onCancel, onMerged, cancel = 'Cancel' }: { a: ContactView; b: ContactView; onCancel: () => void; onMerged: (kept: ContactView) => void; cancel?: string }) {
  const { data: fields = [] } = useFields()
  const rows = useMemo(() => {
    const plain = (label: string, keys: (keyof ContactView)[], text: (c: ContactView) => string | null | undefined) => ({ label, keys: keys as string[], a: text(a) || '', b: text(b) || '' })
    return [
      plain('Name', ['firstName', 'lastName'], c => `${c.firstName} ${c.lastName}`.trim()), plain('Main phone', ['phone'], c => phoneText(c.phone)), plain('Main email', ['email'], c => c.email), plain('Company', ['companyId'], c => c.companyName),
      plain('Job title', ['jobTitle'], c => c.jobTitle), plain('Type', ['type'], c => ({ lead: 'Lead', customer: 'Customer', cold: 'Cold lead', other: 'Other' })[c.type]), plain('Source', ['source'], c => c.source), plain('Website', ['website'], c => c.website),
      plain('Address', ['address1'], c => c.address1), plain('City', ['city'], c => c.city), plain('State', ['state'], c => c.state), plain('Postal code', ['postalCode'], c => c.postalCode), plain('Country', ['country'], c => c.country), plain('Timezone', ['timezone'], c => c.timezone), plain('Birthday', ['dateOfBirth'], c => valueText('date', c.dateOfBirth)),
      ...fields.filter(f => f.object === 'contact').map(f => ({ label: f.name, keys: [`custom.${f.key}`], a: valueText(f.type, a.custom[f.key]), b: valueText(f.type, b.custom[f.key]) })),
    ].filter(r => r.a || r.b)
  }, [a, b, fields])
  const differ = rows.filter(r => r.a && r.b && r.a !== r.b)
  const [choice, setChoice] = useState<Record<string, Side>>({})
  const merge = useMutation({
    mutationFn: () => api.post<ContactView>(`/contacts/${a.id}/merge`, { otherId: b.id, take: differ.filter(r => choice[r.label] === 'b').flatMap(r => r.keys) }),
    onSuccess: kept => { toast.success(`Merged into ${kept.name}`); onMerged(kept) },
  })
  const head = (side: Side, c: ContactView) => (
    <div className="min-w-0 px-2">
      <div className="flex items-center gap-2"><ContactAvatar name={c.name} className="size-7" /><span className="truncate font-medium">{c.name}</span></div>
      <p className="mt-1 text-xs text-muted-foreground">Added {dayLabel(c.createdAt)}</p>
      {differ.length > 1 && <Button variant="link" size="xs" className="h-6 px-0 text-brand" onClick={() => setChoice(Object.fromEntries(differ.map(r => [r.label, side])))}>Use all of these</Button>}
    </div>
  )
  return (
    <>
      <div className="max-h-[55svh] min-w-0 overflow-y-auto">
        <div className="grid grid-cols-[minmax(4.5rem,6.5rem)_minmax(0,1fr)_minmax(0,1fr)] items-stretch gap-x-2 gap-y-1.5">
          <span />{head('a', a)}{head('b', b)}
          {rows.map(r => {
            const picks = differ.includes(r), on = choice[r.label] ?? 'a'
            const cell = (side: Side) => picks ? (
              <button type="button" role="radio" aria-checked={on === side} onClick={() => setChoice({ ...choice, [r.label]: side })} className={cn('min-w-0 rounded-md border px-2 py-1.5 text-left break-words outline-none focus-visible:ring-2 focus-visible:ring-ring/50', on === side ? 'border-brand bg-brand-soft' : 'text-muted-foreground hover:bg-muted')}>{r[side]}</button>
            ) : <span className="min-w-0 border border-transparent px-2 py-1.5 break-words">{r[side]}</span>
            return <div key={r.label} role={picks ? 'radiogroup' : undefined} aria-label={r.label} className="contents"><span className="truncate py-1.5 text-[13px] text-muted-foreground">{r.label}</span>{cell('a')}{cell('b')}</div>
          })}
        </div>
      </div>
      <p className="text-[13px] text-muted-foreground">{differ.length ? 'Pick which value to keep where they differ. ' : ''}Both phone numbers and emails are kept, and all messages, notes, tasks, opportunities and files end up together. This cannot be undone.</p>
      <DialogFooter><Button variant="outline" onClick={onCancel}>{cancel}</Button><Button disabled={merge.isPending} onClick={() => merge.mutate()}><Merge />Merge into one</Button></DialogFooter>
    </>
  )
}

/** From a contact's page: pick the other record, then compare. */
export function MergeDialog({ contact, open, onOpenChange, onMerged }: { contact: ContactView; open: boolean; onOpenChange: (open: boolean) => void; onMerged: (kept: ContactView) => void }) {
  const [otherId, setOtherId] = useState<string | null>(null)
  const { data: other } = useContact(otherId)
  const close = () => { onOpenChange(false); setOtherId(null) }
  return (
    <Dialog open={open} onOpenChange={o => { if (!o) close() }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>Merge {contact.name} with someone</DialogTitle><DialogDescription>For when the same person is here twice.</DialogDescription></DialogHeader>
        <ContactPicker value={otherId} onChange={id => setOtherId(id === contact.id ? null : id)} placeholder="Find the other record" allowCreate={false} />
        {other && <Compare key={other.id} a={contact} b={other} onCancel={close} onMerged={kept => { close(); onMerged(kept) }} />}
      </DialogContent>
    </Dialog>
  )
}

type Group = { reason: string; contacts: ContactView[] }
/** People who are probably in here twice. */
export function DuplicatesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data, isPending } = useQuery({ queryKey: ['contacts', 'duplicates'], queryFn: () => api.get<{ total: number; groups: Group[] }>('/contacts/duplicates'), enabled: open }), groups = data?.groups
  const [pair, setPair] = useState<ContactView[] | null>(null)
  const dismiss = (g: Group) => {
    const tell = (back: boolean) => api.post('/contacts/duplicates/dismiss', { ids: g.contacts.map(c => c.id), back })
    tell(false).then(() => toast('Kept as separate people', { action: { label: 'Undo', onClick: () => void tell(true).catch(showError) } }), showError)
  }
  return (
    <Dialog open={open} onOpenChange={o => { onOpenChange(o); if (!o) setPair(null) }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{pair ? 'Merge into one contact' : 'Duplicates'}</DialogTitle>
          <DialogDescription>{pair ? 'Blue is what stays.' : isPending ? 'Looking for people who are here twice' : data?.total ? `${plural(data.total, 'person', 'people')} may be here more than once.${data.total > data.groups.length ? ` These are the first ${data.groups.length}.` : ''}` : 'Checked emails, phone numbers and names.'}</DialogDescription>
        </DialogHeader>
        {pair ? <Compare key={pair[1].id} a={pair[0]} b={pair[1]} cancel="Back" onCancel={() => setPair(null)} onMerged={() => setPair(null)} /> : isPending ? <div className="space-y-2"><Skeleton className="h-20" /><Skeleton className="h-20" /></div> : !groups?.length ? (
          <EmptyState icon={UserRoundCheck} title="No duplicates" description="Everyone is in here once." className="p-6 md:p-6" />
        ) : (
          <ul className="-mx-2 max-h-[60svh] space-y-2 overflow-y-auto px-2">
            {groups.map(g => (
              <li key={g.contacts.map(c => c.id).join()} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
                <div className="min-w-56 flex-1 space-y-2">
                  {g.contacts.map(c => <div key={c.id} className="flex items-center gap-2.5"><ContactAvatar name={c.name} className="size-7" /><span className="min-w-0"><span className="block truncate">{c.name}</span><span className="block truncate text-xs text-muted-foreground">{[phoneText(c.phone), c.email, c.companyName].filter(Boolean).join(' · ') || 'No phone or email'}</span></span></div>)}
                </div>
                <div className="flex w-36 flex-col items-stretch gap-1 text-center max-sm:w-full"><span className="text-xs text-muted-foreground">{g.reason}</span><Button size="sm" variant="outline" onClick={() => setPair(g.contacts.slice(0, 2))}>Compare</Button><Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => dismiss(g)}>Not the same person</Button></div>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
