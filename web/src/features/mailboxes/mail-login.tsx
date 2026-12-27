import { useMutation } from '@tanstack/react-query'
import { ChevronDown, CircleAlert, ExternalLink } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import type { MailboxView, SmtpConfig } from '@shared/campaigns'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { CopyLine } from '@/features/settings/google-sign-in'
import { api } from '@/lib/api'
import { queryClient as qc, useMailboxes } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { LIST } from './data'
import { Field, Toggle } from './mailbox-parts'

type Server = Omit<SmtpConfig, 'port'> & { port: string }
const NONE: Server = { host: '', port: '', secure: true, user: '' }
const at = (host: string, port: number, secure: boolean): Server => ({ host, port: String(port), secure, user: '' })
const PLACES = [
  { key: 'proton', name: 'Proton Mail', out: at('127.0.0.1', 1025, false), into: at('127.0.0.1', 1143, false), hint: 'Install Proton Mail Bridge on this computer and sign in there. It comes with the paid plans. Bridge shows a password of its own, and that one goes here.' },
  { key: 'fastmail', name: 'Fastmail', out: at('smtp.fastmail.com', 465, true), into: at('imap.fastmail.com', 993, true), hint: 'Make an app password at Fastmail, in the settings under Privacy & Security. That one goes here.' },
  { key: 'zoho', name: 'Zoho Mail', out: at('smtp.zoho.com', 465, true), into: at('imap.zoho.com', 993, true), hint: 'Switch IMAP on in the settings of Zoho Mail first. With an address of your own domain, take the names of the servers from there and change them under More options.' },
  { key: 'other', name: 'Another mail server', out: { ...NONE, port: '465' }, into: { ...NONE, port: '993' }, hint: 'Your provider calls these SMTP and IMAP. Many want an app password, which you make in their settings.' },
] as const

const Wrong = ({ error }: { error: Error | null }) => error && <p role="alert" className="flex items-start gap-1.5 text-[13px] text-pretty wrap-anywhere text-destructive"><CircleAlert className="mt-0.5 size-3.5 shrink-0" />{error.message}</p>
function More({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild><Button type="button" variant="ghost" size="sm" className="-ml-2.5 text-muted-foreground"><ChevronDown className={cn('transition-transform', open && 'rotate-180')} />More options</Button></CollapsibleTrigger>
      <CollapsibleContent className="space-y-4 pt-3">{children}</CollapsibleContent>
    </Collapsible>
  )
}
const secret = { type: 'password', autoComplete: 'off', spellCheck: false, 'data-1p-ignore': true } as const

function ServerFields({ label, hint, value, safePort, onChange }: { label: string; hint?: string; value: Server; safePort: string; onChange: (server: Server) => void }) {
  return (
    <div className="flex gap-3">
      <div className="min-w-0 flex-1"><Field label={label} hint={hint}>{id => <Input id={id} spellCheck={false} autoCapitalize="none" value={value.host} onChange={e => onChange({ ...value, host: e.target.value })} />}</Field></div>
      <div className="w-24"><Field label="Port">{id => <Input id={id} inputMode="numeric" className="tabular-nums" value={value.port} onChange={e => onChange({ ...value, port: e.target.value, secure: e.target.value === safePort })} />}</Field></div>
    </div>
  )
}

const saved = (mailbox: MailboxView) => { qc.setQueryData<MailboxView[]>(LIST, old => (old?.some(m => m.id === mailbox.id) ? old.map(m => (m.id === mailbox.id ? mailbox : m)) : [...old ?? [], mailbox])) }
export function MailLogin({ provider, mailbox, onDone, onCancel }: { provider: 'resend' | 'smtp'; mailbox?: MailboxView; onDone?: () => void; onCancel?: () => void }) {
  const was = mailbox?.config, resend = provider === 'resend'
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [place, setPlace] = useState<string>(mailbox ? 'other' : 'proton'), { hint, out: first, into: second } = PLACES.find(p => p.key === place)!
  const [out, setOut] = useState<Server>(was?.smtp ? { ...was.smtp, port: String(was.smtp.port) } : first), [into, setInto] = useState<Server>(was?.imap ? { ...was.imap, port: String(was.imap.port) } : mailbox ? NONE : second)
  const [folder, setFolder] = useState(was?.imap?.mailbox ?? 'INBOX'), [readPassword, setReadPassword] = useState('')
  const choose = (key: string) => { const p = PLACES.find(x => x.key === key)!; setPlace(key); setOut(p.out); setInto(p.into); save.reset() }
  const address = (mailbox?.email ?? email).trim(), server = (s: Server) => ({ ...s, host: s.host.trim(), port: Number(s.port), user: s.user.trim() || address })
  const save = useMutation({
    mutationFn: () => {
      const login = resend ? { ...(password && { apiKey: password }) } : { smtp: server(out), imap: into.host.trim() ? { ...server(into), mailbox: folder.trim() || 'INBOX' } : null, ...(password && { smtpPass: password }), ...(readPassword && { imapPass: readPassword }) }
      return mailbox ? api.patch<MailboxView>(`/mailboxes/${mailbox.id}/credentials`, login) : api.post<MailboxView>('/mailboxes/connect', { provider, email: address, ...login })
    },
    onError: () => {},
    onSuccess: now => { saved(now); toast.success(mailbox ? `${now.email} works again` : `${now.email} is connected`, { id: 'connected' }); onDone?.() },
  })
  const ready = !!address && (!!password || !!mailbox) && (resend || !!out.host.trim())
  const servers = <>
    <ServerFields label="Sends through" value={out} safePort="465" onChange={setOut} />
    <ServerFields label="Replies come from" hint="Empty means that it only sends." value={into} safePort="993" onChange={setInto} />
  </>
  return (
    <form className="max-w-lg space-y-4" onSubmit={e => { e.preventDefault(); if (ready && !save.isPending) save.mutate() }}>
      {!mailbox && !resend && <Field label="Where is your mailbox?" hint={hint}>{id => <Select value={place} onValueChange={choose}><SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger><SelectContent>{PLACES.map(p => <SelectItem key={p.key} value={p.key}>{p.name}</SelectItem>)}</SelectContent></Select>}</Field>}
      {!mailbox && resend && <div className="space-y-2 text-[13px] text-pretty text-muted-foreground"><p>Add your domain at Resend and wait until it says "Verified". Then make an API key. With "Full access" replies can come in too.</p><Button asChild size="sm" variant="outline"><a href="https://resend.com/api-keys" target="_blank" rel="noreferrer">Open Resend<ExternalLink /></a></Button></div>}
      {!mailbox && <Field label="Email address">{id => <Input id={id} type="email" autoComplete="off" spellCheck={false} placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} />}</Field>}
      {!mailbox && !resend && place === 'other' && servers}
      <Field label={resend ? 'API key' : 'Password'} hint={mailbox ? 'Leave it empty to try the saved one again.' : undefined}>{id => <Input id={id} {...secret} placeholder={resend ? 're_' : undefined} value={password} onChange={e => setPassword(e.target.value)} />}</Field>
      {!resend && (
        <More>
          {(mailbox || place !== 'other') && servers}
          <Field label="Username" hint="Empty means your email address.">{id => <Input id={id} autoComplete="off" spellCheck={false} autoCapitalize="none" value={out.user === address ? '' : out.user} onChange={e => { setOut({ ...out, user: e.target.value }); setInto({ ...into, user: e.target.value }) }} />}</Field>
          <Field label="Another password for reading" hint="Only if yours differ.">{id => <Input id={id} {...secret} value={readPassword} onChange={e => setReadPassword(e.target.value)} />}</Field>
          <Field label="Folder">{id => <Input id={id} spellCheck={false} value={folder} onChange={e => setFolder(e.target.value)} />}</Field>
          <Toggle label="Sending is encrypted from the first word" hint="On for port 465. Off means that it starts right after the greeting." checked={out.secure} onChange={secure => setOut({ ...out, secure })} />
          <Toggle label="Reading is encrypted from the first word" hint="On for port 993." checked={into.secure} onChange={secure => setInto({ ...into, secure })} />
        </More>
      )}
      <Wrong error={save.error} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!ready || save.isPending}>{save.isPending && <Spinner />}{mailbox ? 'Try and save' : 'Connect'}</Button>
        {onCancel && <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  )
}

export function UpdateLogin({ id, label = 'Update the login', size = 'sm', variant = 'outline' }: { id: string; label?: string; size?: 'xs' | 'sm'; variant?: 'default' | 'outline' }) {
  const [open, setOpen] = useState(false), { data } = useMailboxes(open), mailbox = data?.find(m => m.id === id)
  return (
    <>
      <Button size={size} variant={variant} onClick={() => setOpen(true)}>{label}</Button>
      <Dialog open={open && !!mailbox} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90svh] overflow-y-auto">
          <DialogHeader><DialogTitle className="wrap-anywhere">{mailbox?.email}</DialogTitle><DialogDescription>It is tried first, and saved once it works.</DialogDescription></DialogHeader>
          {mailbox && mailbox.provider !== 'google' && <MailLogin key={mailbox.id} provider={mailbox.provider} mailbox={mailbox} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

const worker = (address: string) => `export default {
  async email(message, env) {
    const res = await fetch('${address}', {
      method: 'POST',
      headers: { 'Content-Type': 'message/rfc822', 'X-Homou-Webhook-Secret': env.HOMOU_WEBHOOK_SECRET },
      body: await new Response(message.raw).arrayBuffer(),
    })
    if (res.status === 413) return message.setReject('This email is too big')
    if (!res.ok) throw new Error('Homou answered ' + res.status)
  },
}`
export function ResendReplies({ mailbox: m }: { mailbox: MailboxView }) {
  const [typed, setTyped] = useState(''), save = useMutation({ mutationFn: (webhookSecret: string) => api.patch<MailboxView>(`/mailboxes/${m.id}/credentials`, { webhookSecret }), onError: () => {}, onSuccess: now => { saved(now); setTyped(''); toast.success(now.readsMail ? 'Replies and bounces come in' : 'Replies and bounces do not come in any more') } })
  if (!m.webhookUrl) return <p className="text-[13px] text-pretty text-muted-foreground">Resend can only bring them to a CRM that runs online, because nobody reaches this computer from outside. Until then, choose another mailbox of yours under Replies go to. <Link to="/settings/connections#online" className="text-foreground underline underline-offset-4">Run it online</Link></p>
  if (m.readsMail) return <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><p className="min-w-48 flex-1 text-[13px] text-pretty text-muted-foreground">They come in through the webhook at Resend.</p><Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate('')}>{save.isPending && <Spinner />}Set it up again</Button></div>
  return (
    <form className="space-y-3 text-[13px] text-pretty text-muted-foreground" onSubmit={e => { e.preventDefault(); if (typed.trim()) save.mutate(typed.trim()) }}>
      <ol className="list-decimal space-y-2 pl-4">
        <li>Open <a href="https://resend.com/webhooks" target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-4">Webhooks at Resend</a> and add one with this address.<CopyLine text={m.webhookUrl} label="Copy the address" /></li>
        <li>Choose the events email.received, email.delivered, email.bounced and email.complained.</li>
        <li>Resend shows a signing secret then. Paste it here.</li>
      </ol>
      <div className="flex max-w-lg gap-2"><Input {...secret} aria-label="Signing secret" placeholder="whsec_" className="min-w-0 flex-1" value={typed} onChange={e => setTyped(e.target.value)} /><Button type="submit" size="sm" variant="outline" className="h-9" disabled={!typed.trim() || save.isPending}>{save.isPending && <Spinner />}Save</Button></div>
      <Wrong error={save.error} />
      <More>
        <p>Does the email of your domain come in at Cloudflare? Then make an Email Worker there with this code, and give it the same signing secret under the name HOMOU_WEBHOOK_SECRET.</p>
        <CopyLine text={worker(m.webhookUrl)} label="Copy the code" />
      </More>
    </form>
  )
}
