import { useMutation } from '@tanstack/react-query'
import { Clock, Ellipsis, Pencil, SendHorizontal, X } from 'lucide-react'
import { useNavigate } from 'react-router'
import { PRACTICE_LATER, SLEEP } from '@shared/needs'
import { FIRST_ID } from '@shared/team'
import type { MessageView } from '@shared/types'
import { ContactAvatar } from '@/components/app/contact'
import { usePeople } from '@/components/app/person'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { GoingOut, useGoingOut } from '@/features/contacts/going-out'
import { api, showError } from '@/lib/api'
import { dateTime } from '@/lib/format'
import { useOnline } from '@/features/needs/sleep'
import { useConnections, useMe } from '@/lib/queries'
import { notice, useScheduled, withoutTags, type ScheduledMessage } from './data'
import { EMPTY, getDraft, setDraft } from './drafts'

function editScheduled(m: ScheduledMessage) {
  const current = getDraft(m.contactId)
  const doc = new DOMParser().parseFromString(m.html ?? '', 'text/html')
  const quoted = doc.querySelector('.gmail_quote')
  quoted?.remove()
  setDraft(m.contactId, {
    ...EMPTY, channel: m.channel as 'sms' | 'email', text: m.channel === 'sms' ? withoutTags(m.body) : '', html: m.channel === 'email' ? withoutTags(doc.body.innerHTML) : '', files: m.files, reply: null,
    subject: m.subject ?? undefined, to: m.toAddress ?? undefined, cc: m.cc ?? undefined, bcc: m.bcc ?? undefined, editing: { id: m.id, at: m.scheduledAt!, subject: m.subject, quote: quoted ? `<br>${quoted.outerHTML}` : '', before: current.editing?.before ?? current },
  })
}

function ScheduledRow({ message: m, named, onEdit }: { message: ScheduledMessage; named?: boolean; onEdit?: () => void }) {
  const what = m.channel === 'sms' ? 'text' : 'email', practice = m.provider === 'practice'
  // It goes out in their name, so only they and admins change the words. Anybody can stop it.
  const me = useMe(), { callIt } = usePeople(), by = m.memberId ?? (m.source === 'me' ? FIRST_ID : null), other = !!me && !me.alone && !!by && by !== me.id
  const sendNow = useMutation({ mutationFn: () => api.patch<MessageView>(`/messages/${m.id}/scheduled`, { scheduledAt: Date.now() }), onSuccess: sent => notice(sent.status === 'failed' ? `Not sent. ${sent.error}` : practice ? 'Practice, not sent' : `Sent the ${what} to ${m.contactName}`) })
  const { data: connections } = useConnections()
  // Undo sends it anew, and by now a practice message would become a real one.
  const turnsReal = practice && connections?.[m.channel === 'sms' ? 'phone' : 'google'].connected
  const cancel = useMutation({
    mutationFn: () => api.del(`/messages/${m.id}/scheduled`),
    onSuccess: () => notice(`Scheduled ${what} cancelled`, turnsReal || other ? undefined : { action: { label: 'Undo', onClick: () => void api.post('/messages', { contactId: m.contactId, channel: m.channel, body: m.body, html: m.html ?? undefined, subject: m.subject ?? undefined, to: m.toAddress ?? undefined, cc: m.cc ?? undefined, bcc: m.bcc ?? undefined, threadId: m.threadId ?? undefined, fileIds: m.files.map(f => f.id), scheduledAt: m.scheduledAt }).catch(showError) } }),
  })
  return (
    <div className="flex items-center gap-2.5 py-1.5 text-[13px]">
      {named ? <ContactAvatar name={m.contactName} /> : <Clock className="size-3.5 shrink-0 text-muted-foreground" />}
      <div className="min-w-0 flex-1">
        {named && <div className="flex justify-between gap-2"><span className="truncate font-medium">{m.contactName}</span><span className="shrink-0 text-xs text-muted-foreground tabular-nums">{dateTime(m.scheduledAt!)}</span></div>}
        <div className="truncate text-muted-foreground">{!named && <span className="text-foreground">{m.channel === 'sms' ? 'Text' : 'Email'} {dateTime(m.scheduledAt!).replace(/^To/, 'to')}</span>}{!named && ' · '}{other && `${callIt(by)} · `}{practice && 'Practice, not sent · '}{named && (m.channel === 'sms' ? 'Text: ' : 'Email: ')}{m.subject || m.body || 'Attachment'}</div>
      </div>
      {(!other || me.role !== 'member') && <Button variant="ghost" size="icon-xs" aria-label={`Edit scheduled ${what}`} title="Edit" onClick={() => { editScheduled(m); onEdit?.() }}><Pencil /></Button>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-xs" aria-label={`More for this scheduled ${what}`}><Ellipsis /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => sendNow.mutate()}><SendHorizontal />Send now</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => cancel.mutate()}><X />Do not send</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
/** What is waiting to go out to this person, right above the composer. */
export function ScheduledStrip({ contactId, editingId }: { contactId: string; editingId?: string }) {
  const { data = [] } = useScheduled(contactId)
  const rows = data.filter(m => m.id !== editingId)
  if (!rows.length) return null
  return <div className="max-h-28 divide-y overflow-y-auto border-b px-4 py-0.5">{rows.map(m => <ScheduledRow key={m.id} message={m} />)}</div>
}
export function ScheduledDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const online = useOnline()
  const { data } = useScheduled()
  const many = useGoingOut()
  const navigate = useNavigate()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Scheduled messages</DialogTitle><DialogDescription>{data?.length && !many.length && data.every(m => m.provider === 'practice') ? PRACTICE_LATER : online ? SLEEP.online : SLEEP.message}</DialogDescription></DialogHeader>
        {data?.length === 0 && !many.length && <p className="py-4 text-center text-muted-foreground">Nothing is scheduled. Use the arrow next to Send to pick a time.</p>}
        <div className="max-h-[60svh] divide-y overflow-y-auto">{many.map(m => <GoingOut key={m.id} many={m} />)}{data?.map(m => <ScheduledRow key={m.id} message={m} named onEdit={() => { onOpenChange(false); void navigate(`/conversations/${m.conversationId}`) }} />)}</div>
      </DialogContent>
    </Dialog>
  )
}
