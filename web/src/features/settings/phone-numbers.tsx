import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query'
import { ChevronDown, ExternalLink, Phone, Plus, RefreshCw, Zap } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { NUMBER_SAYS } from '@shared/registration'
import type { PhoneLine, PhoneStatus, PhoneTexting, PhoneUses } from '@shared/views'
import { TwilioLogo } from '@/components/app/brand-logo'
import { useConfirm } from '@/components/app/confirm'
import { EmptyState } from '@/components/app/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { AgentMark } from '@/features/ai/agent-face'
import { useGo, useNeed } from '@/features/needs/use-need'
import { ApiError, api, showError } from '@/lib/api'
import { ago, phoneText, plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { CallResults } from './call-results'
import { NEW_KEY, Notice, Row, useChange, usePhoneStatus } from './phone'
import { GetNumber, priceText } from './phone-get'
import { ownLink, TextingRegistration } from './phone-texting'
import { useRegistration } from './registration/use-registration'

type Options = Partial<Pick<PhoneStatus, 'record' | 'voicemailGreeting' | 'ringSeconds'>>
type LinePatch = Partial<{ label: string | null; greeting: string | null; toVoicemail: boolean; isDefault: true }>

/** How calls go is worth setting up without a number too: calls from your own phone are written down the same way. */
export function PhoneNumbers() { const { waiting } = useNumbers(); return <div className="space-y-8"><Numbers />{!waiting && <CallResults />}</div> }
/** The registration stands in the middle and the results below, so everything comes at once. Otherwise it would move when the rest came later. */
function useNumbers() {
  const { data: status, error } = usePhoneStatus(), registration = useRegistration(!!status?.accountName)
  return { status, error, waiting: !error && (!status || (!!status.accountName && registration.isPending)) }
}
/** Every number, and everything about it. The Twilio account itself is under Connections. */
function Numbers() {
  const { status, error, waiting } = useNumbers(), qc = useQueryClient(), need = useNeed('texts'), go = useGo()
  const [getting, setGetting] = useState(false), [open, setOpen] = useState<string | null>(null)
  const save = useChange((v: Options) => api.patch<PhoneStatus>('/phone/settings', v))
  const check = useMutation({ mutationFn: () => api.post('/phone/sync'), onSuccess: () => { toast.success('Checked with Twilio') }, onSettled: () => qc.invalidateQueries({ queryKey: ['connections', 'phone'] }) })
  if (error) return <p className="text-destructive">{error.message}</p>
  if (!status || waiting) return <div className="space-y-2">{[0, 1].map(i => <Skeleton key={i} className="h-16 rounded-lg" />)}</div>
  if (!status.accountName) return <EmptyState icon={TwilioLogo} title="Phone numbers come from Twilio" description={`${need.why} ${need.without}`}><Button onClick={() => go('phone')}>{need.action}</Button><p className="mt-3 text-[13px] text-muted-foreground">{[need.costs, need.takes].join(' · ')}</p></EmptyState>
  const { lines } = status
  return (
    <div className="space-y-8">
      {status.problem && <Notice>{status.needsKey ? NEW_KEY : status.problem}{status.needsKey && <p className="mt-1"><Link to="/settings/connections#phone" className="font-medium underline underline-offset-4">Connect it again</Link></p>}</Notice>}
      {!lines.length ? <EmptyState icon={Phone} title="No number yet" description={status.numbers.length ? 'You already have numbers at Twilio. Use one of them here, or buy a new one.' : 'Search by area code, city or a word, and buy it with one click. Twilio charges for it.'}><Button onClick={() => setGetting(true)}>Get a number</Button></EmptyState> : (
        <section aria-label="Your numbers" className="space-y-3">
          <div className="flex items-center gap-2">
            <p className="mr-auto text-[13px] text-muted-foreground max-sm:hidden">{status.lastSyncAt ? `Checked ${ago(status.lastSyncAt)}` : ''}</p>
            <Button variant="ghost" size="sm" className="max-sm:mr-auto max-sm:-ml-2.5" disabled={check.isPending} onClick={() => check.mutate()}><RefreshCw className={cn(check.isPending && 'animate-spin')} />Check now</Button>
            <Button size="sm" variant="outline" onClick={() => setGetting(true)}><Plus />Get a number</Button>
          </div>
          <div className="divide-y rounded-lg border">{lines.map(l => <Line key={l.sid} line={l} status={status} open={open === l.sid} onOpen={o => setOpen(o ? l.sid : null)} />)}</div>
        </section>
      )}
      <TextingRegistration status={status} />
      {lines.length > 0 && (
        <section aria-labelledby="for-all">
          <h3 id="for-all" className="mb-4 font-semibold">{lines.length > 1 ? 'For all numbers' : 'Calls'}</h3>
          <div className="divide-y"><ForAll status={status} save={save} /></div>
        </section>
      )}
      <GetNumber open={getting} onOpenChange={setGetting} />
    </div>
  )
}

const TEXTING: Record<PhoneTexting['state'], { label: string; dot: string }> = {
  registered: { label: NUMBER_SAYS.ready, dot: 'bg-success' }, setting_up: { label: NUMBER_SAYS.getting_ready, dot: 'bg-warning' }, not_needed: { label: 'No registration needed', dot: 'bg-success' }, waiting: { label: NUMBER_SAYS.waiting, dot: 'bg-warning' },
  refused: { label: 'Registration turned down', dot: 'bg-destructive' }, missing: { label: NUMBER_SAYS.out, dot: 'bg-warning' }, cannot: { label: 'Calls only', dot: 'bg-muted-foreground/40' },
}
const State = ({ label, dot, className }: { label: string; dot: string; className: string }) => <span className={cn('flex items-center gap-1.5 text-[13px] text-muted-foreground', className)}><span className={cn('size-1.5 rounded-full', dot)} />{label}</span>
function Line({ line: l, status, open, onOpen }: { line: PhoneLine; status: PhoneStatus; open: boolean; onOpen: (open: boolean) => void }) {
  const state = l.gone ? { label: 'Not at Twilio any more', dot: 'bg-destructive' } : l.elsewhere ? { label: 'Calls go elsewhere', dot: 'bg-warning' } : TEXTING[l.texting.state]
  return (
    <Collapsible open={open} onOpenChange={onOpen}>
      <CollapsibleTrigger className="group flex w-full items-center gap-3 px-4 py-3 text-left outline-none first:rounded-t-lg hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2"><span className="truncate font-medium tabular-nums">{l.label || phoneText(l.number)}</span>{l.isDefault && status.lines.length > 1 && <Badge variant="secondary" className="shrink-0">Default</Badge>}</span>
          <span className="block text-[13px] text-pretty text-muted-foreground tabular-nums">{[l.label && phoneText(l.number), !l.gone && l.sms && 'Texts and calls', !l.gone && l.monthly && `${priceText(l.monthly)} a month`].filter(Boolean).join(' · ') || 'Nothing goes out or comes in'}</span>
          <State {...state} className="mt-0.5 sm:hidden" />
        </span>
        <State {...state} className="shrink-0 max-sm:hidden" />
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent><Details line={l} status={status} /></CollapsibleContent>
    </Collapsible>
  )
}

function Setting({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  const Label = htmlFor ? 'label' : 'p'
  return <div className="gap-4 sm:grid sm:grid-cols-[8.5rem_1fr]"><Label htmlFor={htmlFor} className="pt-1.5 pb-1 text-[13px] text-muted-foreground">{label}</Label><div className="min-w-0">{children}</div></div>
}
function Details({ line: l, status }: { line: PhoneLine; status: PhoneStatus }) {
  const id = useId(), number = phoneText(l.number), many = status.lines.length > 1
  const save = useChange((patch: LinePatch) => api.patch<PhoneStatus>(`/phone/lines/${l.sid}`, patch))
  const repair = useChange(() => api.post<PhoneStatus>(`/phone/lines/${l.sid}/repair`))
  const [name, setName] = useState(l.label ?? '')
  const keepName = () => { if (name.trim() !== (l.label ?? '')) save.mutate({ label: name.trim() || null }) }
  return (
    <div className="space-y-4 border-t bg-muted/30 px-4 py-4">
      {l.gone && <Notice>{number} is not on your Twilio account any more. Nothing goes out from it and nothing comes in. Get another one, or take it off your list.</Notice>}
      {!l.gone && l.elsewhere && <Notice>Calls to this number do not ring here{l.elsewhere === 'nothing' ? '' : `. They go to ${l.elsewhere}`}, because it was changed at Twilio.<p className="mt-2"><Button size="sm" variant="outline" disabled={repair.isPending} onClick={() => repair.mutate(undefined)}>{repair.isPending && <Spinner />}Set it up again</Button></p></Notice>}
      <Setting label="Name" htmlFor={`${id}-name`}><Input id={`${id}-name`} className="max-w-72 bg-background" maxLength={40} placeholder="Like Sales, or Austin" value={name} onChange={e => setName(e.target.value)} onBlur={keepName} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setName(l.label ?? '') }} /></Setting>
      {many && !l.gone && <Setting label="New people">{l.isDefault ? <p className="pt-1.5 text-pretty">Texts and calls to them go out from this one. It is your default.</p> : <Button variant="outline" size="sm" disabled={save.isPending} onClick={() => save.mutate({ isDefault: true })}>Make it your default</Button>}</Setting>}
      {!l.gone && <Setting label="Texts"><p className="pt-1.5 text-pretty">{l.texting.message}</p>{ownLink(l) && <Button asChild variant="outline" size="sm" className="mt-2"><a href={ownLink(l)!} target="_blank" rel="noreferrer">Open in Twilio<ExternalLink /></a></Button>}</Setting>}
      {!l.gone && (
        <>
          <Setting label="Calls" htmlFor={`${id}-calls`}>
            <Select value={l.toVoicemail ? 'voicemail' : 'ring'} disabled={save.isPending} onValueChange={v => save.mutate({ toVoicemail: v === 'voicemail' })}>
              <SelectTrigger id={`${id}-calls`} className="w-full max-w-72 bg-background"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="ring">Ring here, then voicemail</SelectItem><SelectItem value="voicemail">Straight to voicemail</SelectItem></SelectContent>
            </Select>
          </Setting>
          {many && <Setting label="Voicemail greeting" htmlFor={`${id}-greeting`}><Greeting key={l.greeting ?? ''} id={`${id}-greeting`} saved={l.greeting ?? ''} placeholder={status.voicemailGreeting} hint={l.greeting ? 'Only for this number. Clear it to use the one for all numbers.' : 'Uses the one for all numbers.'} save={save} onSave={text => ({ greeting: text || null })} /></Setting>}
        </>
      )}
      {l.usedBy.length > 0 && <Setting label="Used by"><ul className="flex flex-wrap gap-1.5 pt-1">{l.usedBy.map(u => <li key={u.id}><Link to={u.link} className="flex h-7 max-w-60 items-center gap-1.5 rounded-md border bg-background px-2 text-[13px] hover:bg-accent">{u.kind === 'agent' ? <AgentMark id={u.id} /> : <Zap className="size-3.5 shrink-0 text-muted-foreground" />}<span className="truncate">{u.name}</span></Link></li>)}</ul></Setting>}
      <Away line={l} />
    </div>
  )
}

/** The two ways to part with a number. */
function Away({ line: l }: { line: PhoneLine }) {
  const confirm = useConfirm(), number = phoneText(l.number)
  const [asking, setAsking] = useState(false)
  const leave = useChange(() => api.post<PhoneStatus>(`/phone/lines/${l.sid}/leave`)), giveBack = useChange(() => api.post<PhoneStatus>(`/phone/lines/${l.sid}/give-back`, { number: l.number }))
  const working = asking || leave.isPending || giveBack.isPending
  const ask = async (back: boolean) => {
    setAsking(true)
    try {
      const uses = await api.get<PhoneUses>(`/phone/lines/${l.sid}/uses`)
      const yes = await confirm({
        title: back ? `Give ${number} back to Twilio?` : l.gone ? `Take ${number} off your list?` : `Stop using ${number} here?`, action: back ? `Give back ${number}` : l.gone ? 'Take it off' : 'Stop using it', destructive: back,
        description: back ? `You cannot get it back from here. Twilio stops charging for it and holds it for 10 days, when you can still buy it back on their site. After that anybody can get it.` : l.gone ? 'Your conversations stay.' : 'It goes back to its old settings and stays on your Twilio account, which still charges for it. You can use it here again later.',
        body: <Consequences uses={uses} />,
      })
      if (yes) (back ? giveBack : leave).mutate(undefined, { onSuccess: () => { toast.success(back ? `${number} was given back` : l.gone ? `${number} is off your list` : `${number} is not used here any more`) } })
    } catch (err) { showError(err instanceof ApiError ? err : new Error('That did not work')) } finally { setAsking(false) }
  }
  return (
    <div className="flex flex-wrap gap-2 border-t pt-4">
      <Button variant="outline" size="sm" disabled={working} onClick={() => void ask(false)}>{leave.isPending && <Spinner />}{l.gone ? 'Take it off the list' : 'Stop using it here'}</Button>
      {!l.gone && <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={working} onClick={() => void ask(true)}>{giveBack.isPending && <Spinner />}Give it back</Button>}
    </div>
  )
}
function Consequences({ uses: { usedBy, planned, people, nextDefault } }: { uses: PhoneUses }) {
  const rows = [
    usedBy.length > 0 && `${new Intl.ListFormat('en').format(usedBy.map(u => u.name))} ${usedBy.length > 1 ? 'send' : 'sends'} from it. Those texts stop until you pick another number there.`,
    planned > 0 && `${plural(planned, 'planned text')} will not go out.`,
    people > 0 && `${plural(people, 'person knows', 'people know')} this number. ${nextDefault ? `Your messages to them go out from ${phoneText(nextDefault)} from now on.` : 'You cannot text or call them until you get another one.'}`,
    people === 0 && !nextDefault && 'It is your only number, so texts and calls stop.',
  ].filter(Boolean)
  return rows.length > 0 && <ul className="list-disc space-y-1.5 pl-5 text-pretty marker:text-muted-foreground">{rows.map(r => <li key={String(r)}>{r}</li>)}</ul>
}

function Greeting<P>({ id, saved, placeholder, hint, save, onSave }: { id: string; saved: string; placeholder?: string; hint: string; save: UseMutationResult<PhoneStatus, Error, P>; onSave: (text: string) => P }) {
  const [text, setText] = useState(saved), changed = text.trim() !== saved
  return (
    <div>
      <Textarea id={id} className="min-h-16 bg-background" maxLength={400} placeholder={placeholder} value={text} onChange={e => setText(e.target.value)} />
      {changed ? <div className="mt-2 flex gap-2"><Button size="sm" variant="outline" disabled={save.isPending || (!text.trim() && !placeholder)} onClick={() => save.mutate(onSave(text.trim()), { onSuccess: () => { toast.success('Greeting saved') } })}>{save.isPending && <Spinner />}Save greeting</Button><Button size="sm" variant="ghost" onClick={() => setText(saved)}>Cancel</Button></div>
        : <p className="mt-1.5 text-[13px] text-muted-foreground">{hint}</p>}
    </div>
  )
}
function ForAll({ status, save }: { status: PhoneStatus; save: UseMutationResult<PhoneStatus, Error, Options> }) {
  const confirm = useConfirm(), id = useId()
  const record = async (on: boolean) => {
    if (!on || await confirm({ title: 'Record your calls?', description: 'Tell people at the start of the call. Several states, California among them, require everyone on the call to agree. Recordings are saved on this computer and cost about a quarter of a cent per minute.', action: 'Turn on recording' })) save.mutate({ record: on })
  }
  return (
    <>
      <Row title="Ring for" note="Calls ring here while the CRM is open. After this long they go to voicemail.">
        <Select value={String(status.ringSeconds)} onValueChange={v => save.mutate({ ringSeconds: Number(v) })}>
          <SelectTrigger size="sm" aria-label="Ring for"><SelectValue /></SelectTrigger>
          <SelectContent>{[...new Set([10, 15, 20, 30, 45, status.ringSeconds])].sort((a, b) => a - b).map(n => <SelectItem key={n} value={String(n)}>{n} seconds</SelectItem>)}</SelectContent>
        </Select>
      </Row>
      <Row title="Record calls" note={status.record ? 'On. Tell people at the start of the call.' : 'Off. Voicemails are always saved.'}><Switch aria-label="Record calls" checked={status.record} disabled={save.isPending} onCheckedChange={v => void record(v)} /></Row>
      <div className="py-4"><label htmlFor={id} className="mb-2 block font-medium">Voicemail greeting</label><Greeting key={status.voicemailGreeting} id={id} saved={status.voicemailGreeting} hint="Read aloud by a computer voice when you do not pick up." save={save} onSave={voicemailGreeting => ({ voicemailGreeting })} /></div>
    </>
  )
}
