import { useMutation, useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useState } from 'react'
import type { ConversationView } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, showError } from '@/lib/api'
import { notice } from './data'

/** Someone who got in touch by themselves. Says so quietly until you decide who it is. */
export function StrangerBar({ conversation: c, onGone }: { conversation: ConversationView; onGone: () => void }) {
  const qc = useQueryClient(), { contact } = c
  const known = [contact.firstName, contact.lastName].filter(Boolean).join(' '), [name, setName] = useState(known)
  /** The bar goes at once, and comes back when the server says no. */
  const show = (stranger: boolean, type = contact.type) => qc.setQueriesData<ConversationView>({ queryKey: ['conversations'], predicate: q => ['one', 'contact'].includes(String(q.queryKey[1])) }, old => (old?.id === c.id ? { ...old, stranger, contact: { ...old.contact, type } } : old))
  const rename = useMutation({ mutationFn: (value: string) => api.patch(`/contacts/${contact.id}`, { name: value }), onError: err => { setName(known); showError(err) } })
  const save = () => { const value = name.trim(); if (value !== known && value) rename.mutate(value); else setName(known) }
  const keep = useMutation({
    mutationFn: (as: 'lead' | 'other') => api.post(`/conversations/${c.id}/keep`, { as }),
    onMutate: as => show(false, as),
    onSuccess: (_, as) => { if (as === 'lead') notice(`${name.trim() || contact.name} is a lead now`, { action: { label: 'Undo', onClick: () => { show(true, 'other'); api.patch(`/contacts/${contact.id}`, { type: 'other' }).catch(showError) } } }) },
    onError: err => { show(true); showError(err) },
  })
  const drop = useMutation({
    mutationFn: () => api.post(`/conversations/${c.id}/not-a-contact`),
    onMutate: onGone,
    onSuccess: () => { notice(`Removed ${contact.name}. What they send stays out from now on.`, { duration: 8000, action: { label: 'Undo', onClick: () => void api.del(`/conversations/${c.id}/not-a-contact`).catch(showError) } }) },
  })
  return (
    <section aria-label="Someone new" className="@container shrink-0 border-b bg-muted/40"><div className="flex flex-wrap items-center gap-1.5 px-3 py-2 @md:flex-nowrap md:px-4">
      <p className="mr-auto shrink-0 pr-1.5 text-[13px] text-muted-foreground @md:mr-0">New here<span className="@max-lg:hidden">. Who is it?</span></p>
      <form className="order-last min-w-0 basis-full @md:order-none @md:mr-auto @md:max-w-56 @md:flex-1 @md:basis-auto" onSubmit={e => { e.preventDefault(); save() }}><Input aria-label="Name" placeholder="Add a name" className="h-8 bg-background" value={name} onChange={e => setName(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Escape') setName(known) }} /></form>
      <Button variant="ghost" size="sm" title="Removes them, and keeps their address out" disabled={drop.isPending} onClick={() => drop.mutate()}>Not a contact</Button>
      <Button variant="outline" size="sm" disabled={keep.isPending} onClick={() => keep.mutate('lead')}>Add as lead</Button>
      <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Keep them as they are" title="Keep them as they are" disabled={keep.isPending} onClick={() => keep.mutate('other')}><X /></Button>
    </div></section>
  )
}
