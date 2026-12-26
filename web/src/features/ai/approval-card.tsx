import { Check, CircleAlert, Ellipsis, Mail, MessageSquare, ShieldCheck, Trash2, Zap } from 'lucide-react'
import { useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Link } from 'react-router'
import type { ApprovalView, KnowledgeView } from '@shared/ai'
import { useConfirm } from '@/components/app/confirm'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { Spinner } from '@/components/ui/spinner'
import { plainText } from '@/features/conversations/data'
import { api, qs, showError } from '@/lib/api'
import { dateTime } from '@/lib/format'
import { keys as shortcut } from '@/lib/keys'
import { useContact, useMe } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { OtherTime } from './other-time'
import { ActionEditor, actionTitle, ActionView, canEdit, messageChannel, type Args } from './action-view'

const plain = (markdown: string) => markdown.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
/** What happened after a yes, in a few words. */
export function outcome(a: ApprovalView) {
  const channel = messageChannel(a.tool), word = channel === 'sms' ? 'Text' : 'Email', to = a.contactName ? ` to ${a.contactName}` : ''
  if (!channel) return plain(a.result ?? 'Done')
  if (a.args.scheduledAt) return `${word}${to} is scheduled`
  if (/^Not sent yet/.test(a.result ?? '')) return a.result!
  return /^Practice/.test(a.result ?? '') ? `Practice ${word.toLowerCase()} saved, not sent` : `${word} sent${to}`
}

export type CardHandle = { approve: () => void; edit: () => void; skip: () => void }
type Props = {
  approval: ApprovalView
  /** The one in focus gets the filled button. */
  active?: boolean
  /** Shows the single-key shortcuts, for screens that listen for them. */
  keys?: boolean
  /** For a narrow column among other things: a long message scrolls inside the card. */
  compact?: boolean
  onDecided?: (after: ApprovalView) => void
  ref?: Ref<CardHandle>
  className?: string
}
/** Something AI wants to do, shown exactly as it will happen, with yes, change it, or no. */
export function ApprovalCard({ approval: a, active, keys, compact, onDecided, ref, className }: Props) {
  const confirm = useConfirm(), automations = useMe()?.rights.automations !== false
  const { data: contact } = useContact(a.contactId)
  const channel = messageChannel(a.tool)
  const [draft, setDraft] = useState<Args | null>(null)
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const [rebooked, setRebooked] = useState<number | null>(null)
  const call = { tool: a.tool, args: draft ?? a.args, title: a.title, toolLabel: a.toolLabel, contactId: a.contactId, from: a.from }
  const editing = !!draft, pending = a.status === 'pending'
  /** Emptied something it cannot do without. */
  const blank = editing && (['body', 'title', 'subject', 'tag'].some(k => typeof a.args[k] === 'string' && a.args[k].trim() && !String(draft[k] ?? '').trim()) || (!!a.args.html && !plainText(draft.html ?? '').trim()))

  const decide = async (how: 'approve' | 'deny', always = false) => {
    if (busy || !pending || (how === 'approve' && (blank || !a.may))) return
    if (how === 'approve' && a.risk === 'destructive' && !await confirm({ title: `${a.title}?`, action: 'Delete', destructive: true })) return
    setBusy(how)
    try {
      if (how === 'approve' && draft) await api.patch(`/ai/approvals/${a.id}`, { args: draft })
      const after = await api.post<ApprovalView>(`/ai/approvals/${a.id}/${how}`, always ? { always } : {})
      setDraft(null)
      onDecided?.(after)
    } catch (err) { showError(err) }
    setBusy(null)
  }
  const edit = () => { if (!busy && pending && canEdit(call)) setDraft({ ...a.args }) }
  const cancel = () => { setDraft(null); box.current?.focus({ preventScroll: true }) }
  const allow = async () => {
    const what = a.toolLabel.toLowerCase()
    // Code and messages nobody checks are a risky pair, and this is the moment they come together.
    const code = a.risk === 'outbound' ? (await api.get<KnowledgeView[]>(`/knowledge${qs({ agentId: a.agentId })}`).catch(() => [])).filter(k => k.kind === 'repo' && k.enabled) : []
    if (await confirm({
      title: `Let ${a.agentName} ${what} without asking?`, action: 'Approve and always allow',
      description: <>This one goes ahead now. From then on {a.agentName} will {what} by itself for anyone it works on, and you will not see it here first.{a.risk === 'outbound' && ' It still asks before it copies others in, before it writes to someone whose AI replies are off, and after 10 messages to the same person in a day.'}{a.tool === 'create_contact' && ' It still asks when something a customer did, or an automation, started it.'}{code.length > 0 && <span className="mt-2 mb-2 block rounded-md bg-warning/10 px-3 py-2 text-foreground">{a.agentName} can read the code in {code.map(k => k.title).join(' and ')}. A message with a key, a file name or a piece of code in it still waits for your yes, but something it learned there could end up in one that nobody checked.</span>} You can change this on the agent's page at any time.</>,
    })) void decide('approve', true)
  }
  useImperativeHandle(ref, () => ({ approve: () => void decide('approve'), edit, skip: () => void decide('deny') }))

  const Icon = channel === 'sms' ? MessageSquare : channel === 'email' ? Mail : a.risk === 'destructive' ? Trash2 : Zap
  const yes = a.risk === 'destructive' ? 'Delete' : editing ? 'Approve with changes' : 'Approve'
  return (
    <div ref={box} tabIndex={-1} aria-label={a.title} onKeyDown={e => {
      // A menu or date picker drawn elsewhere on the page closes by itself.
      if (!editing || !e.currentTarget.contains(e.target as Node)) return
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel() }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void decide('approve') }
    }} className={cn('rounded-lg border bg-card p-3.5 outline-none', busy && 'opacity-60', className)}>
      <div className="mb-2.5 flex items-start gap-2">
        <Icon className={cn('mt-0.5 size-4 shrink-0', a.risk === 'destructive' ? 'text-destructive' : 'text-muted-foreground')} />
        <p className="min-w-0 flex-1 font-medium text-pretty [overflow-wrap:anywhere]">{actionTitle(call, a.contactName)}</p>
        {pending && a.agentId && a.risk !== 'destructive' && !editing && automations && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-xs" aria-label="More" className="-my-0.5 text-muted-foreground"><Ellipsis /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => void allow()}><ShieldCheck />Always allow this for {a.agentName}</DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {editing ? <ActionEditor call={call} from={a.args} onChange={setDraft} /> : <ActionView call={call} className={cn('ml-6', compact && 'max-h-60 overflow-y-auto')} />}
      {a.stale && <p className="mt-2.5 ml-6 flex flex-wrap items-center gap-x-1.5 text-[13px] text-warning"><CircleAlert className="size-3.5" />{contact?.firstName || a.contactName || 'They'} wrote again after this was drafted. <Link to={`/contacts/${a.contactId}`} className="font-medium underline underline-offset-4">Read it first</Link></p>}
      {a.sentSince && <p className="mt-2.5 ml-6 flex items-start gap-1.5 text-[13px] text-warning"><CircleAlert className="mt-0.5 size-3.5 shrink-0" /><span className="line-clamp-2 [overflow-wrap:anywhere]">Another message has gone out to {contact?.firstName || a.contactName || 'them'} since: "{a.sentSince}"</span></p>}
      {a.status === 'failed' && !rebooked && <p role="alert" className="mt-2.5 ml-6 flex items-start gap-1.5 text-[13px] text-destructive"><CircleAlert className="mt-0.5 size-3.5 shrink-0" />{a.result}</p>}
      {a.status === 'failed' && a.tool === 'book_appointment' && <div className="mt-2.5 ml-6">{rebooked ? <p role="status" className="flex items-center gap-1.5 text-[13px]"><Check className="size-3.5 text-success" />Booked for {dateTime(rebooked).replace(/^To/, 'to')}</p> : <OtherTime args={a.args} contactId={a.contactId} onBooked={b => setRebooked(b.startAt)} />}</div>}
      {pending && (
        <div className={cn('mt-3 flex flex-wrap items-center gap-2', !editing && 'ml-6')}>
          {!a.may ? <p className="mr-1 text-[13px] text-muted-foreground">You need more rights to say yes to this. An admin can.</p> : <Button size="sm" variant={active ? (a.risk === 'destructive' ? 'destructive' : 'default') : 'outline'} disabled={!!busy || blank} onClick={() => void decide('approve')}>{busy === 'approve' && <Spinner />}{yes}{keys && active && <Kbd className="hidden bg-primary-foreground/15 text-inherit md:inline-flex">{editing ? shortcut('⌘↵') : 'A'}</Kbd>}</Button>}
          {editing ? <Button size="sm" variant="ghost" onClick={cancel}>Cancel</Button> : (
            <>
              {canEdit(call) && a.may && <Button size="sm" variant="ghost" disabled={!!busy} onClick={edit}>Edit{keys && active && <Kbd className="hidden md:inline-flex">E</Kbd>}</Button>}
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void decide('deny')}>{busy === 'deny' && <Spinner />}Skip{keys && active && <Kbd className="hidden md:inline-flex">S</Kbd>}</Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
