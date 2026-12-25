import { useMutation } from '@tanstack/react-query'
import { Mail, MessageSquare } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import type { ContactView, ConversationView } from '@shared/types'
import { ContactAvatar } from '@/components/app/contact'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api, ApiError } from '@/lib/api'
import { phoneText } from '@/lib/format'
import { useContactSearch } from '@/lib/queries'
import { focusComposer } from './composer'
import { patchDraft } from './drafts'

const isPhone = (s: string) => /^\+?[\d\s().-]{7,}$/.test(s) && s.replace(/\D/g, '').length >= 7
const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)

/** Pick a person, or type a number or address that is not a contact yet. It becomes one. */
export function NewMessage({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [search, setSearch] = useState('')
  const typed = search.trim()
  const { data } = useContactSearch(search)
  const navigate = useNavigate()
  // The dialog holds the cursor until it is gone, so the message box gets it then.
  const opened = useRef<string | null>(null)
  const fresh = isPhone(typed) || isEmail(typed)
  // Results arrive after typing, so point Enter at the first one each time.
  const [active, setActive] = useState('')
  useEffect(() => setActive(data?.rows[0]?.id ?? 'new'), [data])
  const start = useMutation({
    mutationFn: async (who: { id: string } | { phone: string } | { email: string }) => {
      const contactId = 'id' in who ? who.id : await api.post<ContactView>('/contacts', who).then(c => c.id, err => {
        if (err instanceof ApiError && err.code === 'duplicate') return err.data.contactId as string
        throw err
      })
      if ('email' in who) patchDraft(contactId, { channel: 'email' })
      return api.get<ConversationView>(`/contacts/${contactId}/conversation`)
    },
    onSuccess: c => { opened.current = c.contactId; onOpenChange(false); setSearch(''); void navigate(`/conversations/${c.id}`) },
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="overflow-hidden p-0 sm:max-w-md" onCloseAutoFocus={e => { e.preventDefault(); if (opened.current) focusComposer(opened.current); opened.current = null }}>
        <DialogHeader className="sr-only"><DialogTitle>New message</DialogTitle><DialogDescription>Choose who to write to.</DialogDescription></DialogHeader>
        <Command shouldFilter={false} value={active} onValueChange={setActive}>
          <CommandInput placeholder="Name, phone number or email" value={search} onValueChange={setSearch} />
          <CommandList className="max-h-80">
            {!fresh && <CommandEmpty className="px-6 py-6 text-center text-muted-foreground">{typed ? 'No one found. Type a full phone number or email address to write to someone new.' : 'Type a name, phone number or email address.'}</CommandEmpty>}
            <CommandGroup heading={typed ? undefined : 'Recent people'}>
              {data?.rows.map(c => (
                <CommandItem key={c.id} value={c.id} disabled={start.isPending} onSelect={() => start.mutate({ id: c.id })}>
                  <ContactAvatar name={c.name} className="size-7" />
                  <span className="min-w-0 flex-1"><span className="block truncate">{c.name}</span><span className="block truncate text-xs text-muted-foreground">{[phoneText(c.phone), c.email].filter(Boolean).join(' · ') || 'No phone number or email yet'}</span></span>
                </CommandItem>
              ))}
              {fresh && <CommandItem value="new" disabled={start.isPending} onSelect={() => start.mutate(isEmail(typed) ? { email: typed } : { phone: typed })}>{isEmail(typed) ? <Mail /> : <MessageSquare />}{isEmail(typed) ? 'Email' : 'Text'} {typed}</CommandItem>}
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
