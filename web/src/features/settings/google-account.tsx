import { useMutation, useQuery } from '@tanstack/react-query'
import { format } from 'date-fns'
import { useId, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { MailboxView } from '@shared/campaigns'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { api } from '@/lib/api'
import { plural } from '@/lib/format'
import { putBack, queryClient as qc } from '@/lib/queries'
import { Away, closeSignIn, consoleUrl, openGoogle, useGoogle } from './google-sign-in'

const LIST = ['mailboxes', 'list']
let changes = 0
/** Shows it first and saves it. An older answer never takes back what was changed after it. */
export const patchMailbox = async (id: string, patch: Partial<MailboxView>) => {
  const mine = ++changes
  await qc.cancelQueries({ queryKey: LIST })
  qc.setQueryData<MailboxView[]>(LIST, old => old?.map(m => (m.id === id ? { ...m, ...patch } : patch.main ? { ...m, main: false } : m)))
  api.patch<MailboxView>(`/mailboxes/${id}`, patch).then(saved => { if (mine === changes) qc.setQueryData<MailboxView[]>(LIST, old => old?.map(m => (m.id === id ? saved : m))) }, putBack('mailboxes'))
}

/** What the CRM uses one account for. The same everywhere it is shown. */
export function AccountUses({ account: m }: { account: MailboxView }) {
  return (
    <div className="space-y-4">
      <Choice label="Bring in its email" hint="What it sends and receives shows up in your conversations, with the last 90 days to start. Answers to automations come in either way." checked={m.syncMail} onChange={syncMail => void patchMailbox(m.id, { syncMail })} />
      <Choice label="Only people already in my CRM" hint="Turn this off to add anyone who writes to it as a new contact. Newsletters are always skipped." checked={!m.newContactsFromMail} disabled={!m.syncMail} onChange={only => void patchMailbox(m.id, { newContactsFromMail: !only })} />
      <Choice label={m.main ? 'Use its calendar' : 'Use its calendar too'} hint={m.calendarAllowed || m.syncCalendar ? 'Appointments can go there, and nobody can book over what is in it.' : 'Appointments can go there, and nobody can book over what is in it. Google asks you to allow it first.'}
        // Google has to be asked in a window of its own, so the switch follows once that is done.
        checked={m.syncCalendar} onChange={syncCalendar => { if (syncCalendar && !m.calendarAllowed) openGoogle({ account: m.id, email: m.email, calendar: true }); else void patchMailbox(m.id, { syncCalendar }) }} />
    </div>
  )
}
export function Choice({ label, hint, checked, disabled, onChange }: { label: string; hint: ReactNode; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  const id = useId()
  return (
    <div className="flex items-start gap-4 has-disabled:opacity-50">
      <div className="min-w-0 flex-1"><label htmlFor={id} className="font-medium">{label}</label><p id={`${id}-hint`} className="text-[13px] text-pretty text-muted-foreground">{hint}</p></div>
      <Switch id={id} aria-describedby={`${id}-hint`} checked={checked} disabled={disabled} onCheckedChange={onChange} className="mt-0.5 disabled:opacity-100" />
    </div>
  )
}

/** The page that ends signing in every week. */
export function PublishApp() { const { data: google } = useGoogle(); return <Away href={consoleUrl('auth/audience', google?.app.clientId)}>Publish your app</Away> }
/** While the Google app is not published, every sign-in ends after a week. */
export const endsText = (m: MailboxView) => (m.endsAt && !m.problem ? `Google signs it out on ${format(m.endsAt, 'MMMM d')}, because your Google app is not published. Publish it, then sign in once more.` : null)

export function Disconnect({ account: m, onDone, className }: { account: MailboxView; onDone?: () => void; className?: string }) {
  const [open, setOpen] = useState(false), [deleteMail, setDeleteMail] = useState(false)
  const { data: mail } = useQuery({ queryKey: ['messages', 'mailbox', m.id], queryFn: () => api.get<{ count: number }>(`/mailboxes/${m.id}/mail`), enabled: open })
  const disconnect = useMutation({
    mutationFn: () => api.del(`/mailboxes/${m.id}?deleteMail=${deleteMail}`),
    onMutate: () => { closeSignIn(); onDone?.() }, onSuccess: () => { qc.setQueryData<MailboxView[]>(LIST, old => old?.filter(x => x.id !== m.id)); toast(`${m.email} is disconnected`) },
  })
  return (
    <AlertDialog open={open} onOpenChange={o => { setOpen(o); setDeleteMail(false) }}>
      <AlertDialogTrigger asChild><Button variant="ghost" size="sm" className={className} disabled={disconnect.isPending}>{disconnect.isPending && <Spinner />}Disconnect</Button></AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">Disconnect {m.email}?</AlertDialogTitle>
          <AlertDialogDescription>{m.syncCalendar ? 'Its email and calendar stop syncing' : 'Its email stops coming in'} until you connect it again. Nothing changes at Google.{m.automations > 0 && ` ${plural(m.automations, 'automation uses', 'automations use')} it. People it already wrote to get no more follow-ups.`}</AlertDialogDescription>
        </AlertDialogHeader>
        {!!mail?.count && (
          <label className="flex gap-3 rounded-md border p-3 text-sm">
            <Checkbox className="mt-0.5" checked={deleteMail} onCheckedChange={v => setDeleteMail(v === true)} />
            <span>Also delete the {plural(mail.count, 'email')} that came in from it<span className="block text-[13px] text-muted-foreground">They stay in Gmail, and so does everything you sent from here.</span></span>
          </label>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={deleteMail ? 'destructive' : 'default'} onClick={() => disconnect.mutate()}>{deleteMail ? 'Disconnect and delete' : 'Disconnect'}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
