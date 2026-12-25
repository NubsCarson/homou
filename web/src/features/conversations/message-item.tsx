import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, ChevronDown, Download, FileText, Forward, Globe, Lock, Mail, MessageSquare, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Reply, ReplyAll, Send, Sparkles, Voicemail, Zap, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import type { Call, ContactView, FileRow, MessageView } from '@shared/types'
import { isConfirmation } from '@shared/widget'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { AgentMark } from '@/features/ai/agent-face'
import { useGo, useNeed } from '@/features/needs/use-need'
import { kindOf } from '@/features/files/files'
import { useWhichNumber } from '@/features/phone/numbers'
import { usePhone } from '@/features/phone/phone-provider'
import { ResultMenu } from '@/features/phone/results'
import { api } from '@/lib/api'
import { dateTime, duration, fileSize, phoneText, timeLabel } from '@/lib/format'
import { cn } from '@/lib/utils'
import { focusComposer } from './composer'
import { canUndo, undoSend, useMyAddress } from './data'
import { getDraft, patchDraft, type ReplyRef } from './drafts'
import { EmailBody, Linkify } from './email-body'
import { hasOthers, splitText, wentElsewhere } from './email-html'

const SOURCE = { workflow: 'Sent by an automation', agent: 'Sent by an AI agent' } as Partial<Record<MessageView['source'], string>>

/** How far a sent message got, in a word. */
function Delivery({ message: m }: { message: MessageView }) {
  const qc = useQueryClient()
  if (m.direction === 'in') return m.simulated ? <span>Practice</span> : null
  if (m.channel === 'comment' || m.channel === 'call' || m.status === 'failed') return null
  if (canUndo(m)) return <><span>Sending</span><button type="button" className="font-medium text-brand hover:underline" onClick={() => void undoSend(qc, m)}>Undo</button></>
  if (m.status === 'sending' || m.status === 'queued') return <span>Sending</span>
  return <span>{m.simulated ? 'Practice, not sent' : m.status === 'delivered' ? 'Delivered' : 'Sent'}</span>
}
function Failure({ message: m }: { message: MessageView }) {
  const retry = useMutation({ mutationFn: () => api.post(`/messages/${m.id}/retry`) }), go = useGo()
  const text = m.error ?? 'Something went wrong', need = useNeed(/registr|registered/i.test(text) ? 'texts_to_us' : m.channel === 'sms' ? 'texts' : 'email')
  if (m.status !== 'failed') return null
  return (
    <div role="alert" className="flex max-w-md items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[13px]">
      <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1"><p><span className="font-medium">Not sent.</span> {text}</p>{/settings|sign in|registr|registered|\b(re)?connect\b/i.test(text) && <button type="button" className="rounded-sm text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring" onClick={() => (need.missing ? need.ask() : go(need.key))}>{need.missing ? need.action : `Open ${need.name}`}</button>}</div>
      <Button variant="outline" size="xs" disabled={retry.isPending} onClick={() => retry.mutate()}>{retry.isPending && <Spinner className="size-3" />}Retry</Button>
    </div>
  )
}
/** Channel, time and what happened to it, under the last message of a group. */
function Meta({ message: m, icon: Icon, label, address }: { message: MessageView; icon: LucideIcon; label: string; address?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-1.5 px-1 text-xs text-muted-foreground tabular-nums [&>*+*]:before:mr-1.5 [&>*+*]:before:content-['·']", m.direction === 'out' && 'justify-end')}>
      <span className="flex items-center gap-1"><Icon className="size-3" />{label}</span>
      {address && <span>{address}</span>}
      <time dateTime={new Date(m.createdAt).toISOString()} title={dateTime(m.createdAt)}>{timeLabel(m.createdAt)}</time>
      <Delivery message={m} />
      {m.status !== 'failed' && m.error && <span>{m.error}</span>}
      {m.sentBy ? <span className="flex max-w-56 min-w-0 items-center" title={`Sent by ${m.sentBy.name}`}>{m.source === 'workflow' ? <Zap className="mr-1 size-3 shrink-0" /> : m.source === 'campaign' ? <Send className="mr-1 size-3 shrink-0" /> : <AgentMark id={m.sentBy.link?.match(/^\/agents\/([^?]+)/)?.[1]} className="mr-1" />}{m.sentBy.link ? <Link to={m.sentBy.link} className="truncate underline-offset-2 hover:text-foreground hover:underline"><span className="sr-only">Sent by </span>{m.sentBy.name}</Link> : m.sentBy.name}</span> : isConfirmation(m.id) ? <span>Confirms that they agreed to texts</span> : SOURCE[m.source] && <span>{SOURCE[m.source]}</span>}
    </div>
  )
}

function Files({ files }: { files: FileRow[] }) {
  // Pictures the browser cannot draw, such as HEIC from an iPhone, are files to download.
  const [broken, setBroken] = useState<string[]>([])
  if (!files.length) return null
  return (
    <div className="flex flex-wrap gap-1.5">
      {files.map(f => kindOf(f) === 'image' && !broken.includes(f.id)
        ? <a key={f.id} href={`/api/files/${f.id}/content`} target="_blank" rel="noopener" title={f.name}><img src={`/api/files/${f.id}/content`} alt={f.name} className="max-h-60 max-w-full rounded-lg border object-contain" onError={() => setBroken(b => [...b, f.id])} /></a>
        : <a key={f.id} href={`/api/files/${f.id}/content?download=1`} className="flex max-w-64 items-center gap-2 rounded-md border bg-background px-2.5 py-1.5 text-[13px] hover:bg-accent"><FileText className="size-4 shrink-0 text-muted-foreground" /><span className="min-w-0"><span className="block truncate">{f.name}</span><span className="block text-xs text-muted-foreground">{fileSize(f.size)}</span></span><Download className="size-3.5 shrink-0 text-muted-foreground" /></a>)}
    </div>
  )
}

type Props = { message: MessageView; contact: ContactView; first: boolean; last: boolean }

function TextBubble({ message: m, contact, first, last }: Props) {
  const which = useWhichNumber()
  const out = m.direction === 'out', comment = m.channel === 'comment'
  const other = out ? m.toAddress : m.fromAddress, mine = comment ? undefined : which(out ? m.fromAddress : m.toAddress)
  return (
    <div className={cn('group flex flex-col gap-1', out ? 'items-end' : 'items-start')}>
      <div className={cn('flex max-w-[85%] items-center gap-2', out && 'flex-row-reverse')}>
        <div className={cn('flex min-w-0 flex-col gap-1', out ? 'items-end' : 'items-start')}>
          <Files files={m.files} />
          {m.body && <div className={cn('rounded-2xl px-3.5 py-2 leading-relaxed wrap-anywhere whitespace-pre-wrap', comment ? 'border border-warning/40 bg-warning/10' : out ? 'bg-brand-soft' : 'bg-muted', out ? cn(!first && 'rounded-tr-md', !last && 'rounded-br-md') : cn(!first && 'rounded-tl-md', !last && 'rounded-bl-md'), m.status === 'sending' && 'opacity-60')}><Linkify text={m.body} /></div>}
        </div>
        {!last && <time className="shrink-0 text-xs text-muted-foreground tabular-nums opacity-0 transition-opacity group-hover:opacity-100">{timeLabel(m.createdAt)}</time>}
      </div>
      <Failure message={m} />
      {last && m.provider === 'widget' ? <Meta message={m} icon={Globe} label={m.subject ?? 'Website chat'} /> : (last || m.status === 'failed') && <Meta message={m} icon={comment ? Lock : MessageSquare} label={comment ? 'Private comment' : 'Text'} address={[!comment && other && other !== contact.phone && `${out ? 'to' : 'from'} ${phoneText(other)}`, mine && `${out ? 'from' : 'to'} ${mine}`].filter(Boolean).join(' ') || undefined} />}
    </div>
  )
}

function EmailCard({ message: m, contact, onToggle }: Props & { onToggle: (opened?: HTMLElement) => void }) {
  const [open, setOpen] = useState(false)
  const my = useMyAddress(), mine = my.of(m)
  const out = m.direction === 'out', who = m.writer?.name ?? contact.name
  const reply = (mode: ReplyRef['mode']) => { const { files } = getDraft(contact.id); patchDraft(contact.id, { channel: 'email', files: mode === 'forward' ? [...files, ...m.files.filter(f => !files.some(x => x.id === f.id))] : files, reply: { id: m.id, mode }, from: undefined, to: undefined, cc: undefined, bcc: undefined, subject: undefined }); if (mode !== 'forward') focusComposer() }
  const people = [['From', out ? (m.fromAddress?.includes('@') ? m.fromAddress : 'You') : m.writer && who === m.fromAddress ? who : `${who} <${m.fromAddress ?? contact.email ?? ''}>`], ['To', m.toAddress ?? (out ? contact.email : mine)], ['Cc', m.cc], ['Bcc', m.bcc]].filter(([, v]) => v)
  return (
    <div className={cn('flex flex-col gap-1', out ? 'items-end' : 'items-start')}>
      <article className={cn('w-full overflow-hidden rounded-xl border bg-card', !open && 'max-w-[34rem]', m.status === 'sending' && 'opacity-60')}>
        <button type="button" aria-expanded={open} className="block w-full px-4 py-3 text-left outline-none hover:bg-accent/50 focus-visible:bg-accent" onClick={e => { onToggle(open ? undefined : e.currentTarget.parentElement!); setOpen(!open) }}>
          <span className="flex items-center gap-2 text-[13px] text-muted-foreground"><Mail className="size-3.5 shrink-0" /><span className="truncate">{out ? m.writer ? `You to ${who}` : wentElsewhere(m, contact) ? `You to ${m.toAddress}` : 'You' : who}</span>{m.files.length > 0 && !open && <span className="shrink-0 text-xs">{m.files.length === 1 ? '1 file' : `${m.files.length} files`}</span>}<ChevronDown className={cn('ml-auto size-3.5 shrink-0 transition-transform', open && 'rotate-180')} /></span>
          <span className="mt-0.5 block font-medium wrap-anywhere">{m.subject || '(no subject)'}</span>
          {!open && <span className="mt-0.5 line-clamp-2 text-muted-foreground wrap-anywhere">{splitText(m.body).own ?? m.body}</span>}
        </button>
        {open && (
          <div className="space-y-3 px-4 pb-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-2 border-b pb-3 text-xs text-muted-foreground">{people.map(([k, v]) => <div key={k} className="contents"><dt>{k}</dt><dd className="wrap-anywhere">{v}</dd></div>)}<dt>Date</dt><dd>{dateTime(m.createdAt)}</dd></dl>
            <EmailBody html={m.html} text={m.body} title={m.subject ?? 'Email'} />
            <Files files={m.files} />
            <div className="flex flex-wrap gap-1.5 pt-1">
              <Button variant="outline" size="sm" onClick={() => reply('reply')}><Reply />Reply</Button>
              {hasOthers(m, contact, mine, my.all) && <Button variant="outline" size="sm" onClick={() => reply('all')}><ReplyAll />Reply all</Button>}
              <Button variant="outline" size="sm" onClick={() => reply('forward')}><Forward />Forward</Button>
            </div>
          </div>
        )}
      </article>
      <Failure message={m} />
      <Meta message={m} icon={Mail} label="Email" address={my.several && m.provider === 'gmail' && mine ? `${out ? 'from' : 'to'} ${mine}` : undefined} />
    </div>
  )
}

const CALL: Partial<Record<Call['status'], [string, string]>> = { completed: ['Incoming call', 'Outgoing call'], missed: ['Missed call', 'No answer'], voicemail: ['Voicemail', 'No answer'], ringing: ['Ringing', 'Calling'], in_progress: ['On a call now', 'On a call now'], busy: ['Missed call', 'Line was busy'], no_answer: ['Missed call', 'No answer'], failed: ['Call failed', 'Call failed'], canceled: ['Missed call', 'Call cancelled'] }
function CallCard({ message: m, contact, onToggle }: Props & { onToggle: (opened?: HTMLElement) => void }) {
  const { call: dial, over } = usePhone(), which = useWhichNumber()
  const [open, setOpen] = useState(false)
  const out = m.direction === 'out', going = m.call?.status === 'ringing' || m.call?.status === 'in_progress'
  // It ended right here. Twilio takes a moment to say how, and then its word counts.
  const ended = going ? over[m.call!.providerSid ?? ''] : undefined, call = ended?.answered ? { ...m.call!, status: 'completed' as const, durationSec: ended.sec } : m.call
  const missed = !!call && !out && ['missed', 'busy', 'no_answer', 'canceled'].includes(call.status)
  const Icon = call?.status === 'voicemail' ? Voicemail : missed ? PhoneMissed : out ? PhoneOutgoing : PhoneIncoming
  const number = (out ? call?.toNumber : call?.fromNumber) ?? contact.phone, mine = which(out ? call?.fromNumber : call?.toNumber)
  return (
    <div className={cn('flex flex-col gap-1', out ? 'items-end' : 'items-start')}>
      <div className="w-full max-w-[26rem] space-y-2.5 rounded-xl border bg-card px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Icon className={cn('size-4 shrink-0 text-muted-foreground', missed && 'text-destructive')} />
          <div className="min-w-0 flex-1"><p className="font-medium">{ended && !ended.answered ? 'Call ended' : call ? CALL[call.status]?.[out ? 1 : 0] : m.body || 'Call'}</p>{call && (!going || ended) && <div className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground tabular-nums">{m.simulated && m.provider === 'practice' && <span>Practice, nobody was called</span>}{call.durationSec > 0 && <span>{duration(call.durationSec)}</span>}{(call.status === 'completed' || call.outcome || out) && <ResultMenu key={call.outcome} call={call} />}</div>}</div>
          {number && <Button variant="outline" size="sm" onClick={() => dial({ phone: number, contactId: contact.id, name: contact.name })}><Phone />{out ? 'Call again' : 'Call back'}</Button>}
        </div>
        {call?.recordingFileId && <audio controls preload="none" src={`/api/files/${call.recordingFileId}/content`} aria-label={call.status === 'voicemail' ? 'Voicemail' : 'Call recording'} className="h-9 w-full dark:scheme-dark" />}
        {call?.summary && <p className="flex gap-2 text-[13px]"><Sparkles className="mt-0.5 size-3.5 shrink-0 text-brand" /><span>{call.summary}</span></p>}
        {call?.notes && <p className="text-[13px] whitespace-pre-wrap text-muted-foreground">{call.notes}</p>}
        {call?.transcript && (
          <>
            <button type="button" aria-expanded={open} className="flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground" onClick={() => { onToggle(); setOpen(!open) }}><ChevronDown className={cn('size-3.5 -rotate-90 transition-transform', open && 'rotate-0')} />Transcript</button>
            {open && <p className="border-l-2 pl-3 text-[13px] leading-relaxed whitespace-pre-wrap text-muted-foreground">{call.transcript}</p>}
          </>
        )}
      </div>
      <Meta message={m} icon={Phone} label="Call" address={[number && number !== contact.phone && phoneText(number), mine && `${out ? 'from' : 'to'} ${mine}`].filter(Boolean).join(' ') || undefined} />
    </div>
  )
}

/** One thing in the timeline. `onToggle` runs before something opens, so the list can hold its place. */
export function MessageItem(props: Props & { onToggle: (opened?: HTMLElement) => void }) {
  // Written in the chat on the website. How it can be answered does not make it an email.
  if (props.message.channel === 'email' && props.message.provider !== 'widget') return <EmailCard {...props} />
  if (props.message.channel === 'call') return <CallCard {...props} />
  return <TextBubble {...props} />
}
