import { useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { boxesOf, DEFAULT_EMAIL, openTo, type MailboxView } from '@shared/campaigns'
import { ALL_TIME } from '@shared/metrics'
import type { EmailSettings } from '@shared/types'
import type { WorkflowSummary } from '@shared/views'
import { MultiSelect, type MultiOption } from '@/components/app/multi-select'
import { usePeople } from '@/components/app/person'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Skeleton } from '@/components/ui/skeleton'
import { tagsOf } from '@/features/mailboxes/mailbox-parts'
import { useStats } from '@/features/stats/data'
import { api, showError } from '@/lib/api'
import { plural } from '@/lib/format'
import { useMailboxes, useMe } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { useGo } from '@/features/needs/use-need'
import { patchWorkflow } from './data'
import { everyone, people } from './people-data'
import { evenSplit, splitFor } from './split'
import { EmailFrom } from './team-inputs'

/** Marks a tag among the mailboxes to choose from. */
const TAG = 'tag:', and = new Intl.ListFormat('en')
const HEALTH = { good: 'bg-success', watch: 'bg-warning', bad: 'bg-destructive' }
/** Where its emails come from: mailboxes, or with a team the ones of teammates. */
export const Mailboxes = ({ workflow: w }: { workflow: WorkflowSummary }) => <EmailFrom email={w.settings.email ?? {}} onChange={sendAs => void patchWorkflow(w.id, { settings: { email: { sendAs } } })}><Picked workflow={w} /></EmailFrom>
/** Which mailboxes an automation sends from, and how they share the people. */
function Picked({ workflow: w }: { workflow: WorkflowSummary }) {
  const { data: every } = useMailboxes(), go = useGo(), email = { ...DEFAULT_EMAIL, ...w.settings.email }, me = useMe(), { nameOf } = usePeople()
  // Somebody else's own is only for admins to pick. One that is in it already stays on the list.
  const all = every?.filter(m => me?.role !== 'member' || openTo(m, me.id) || email.mailboxes.includes(m.id))
  if (!all) return <Skeleton className="h-14" />
  if (!all.length) return <div className="flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3"><p className="min-w-0 flex-1 text-[13px] text-pretty text-muted-foreground">No mailbox is connected yet. You can still try it in practice.</p><Button size="sm" variant="outline" onClick={() => go('email', '/workflows?tab=mailboxes')}>Connect a mailbox</Button></div>
  if (all.length === 1) return <Only box={all[0]} />
  const ids = boxesOf(email, all), known = all.filter(m => ids.includes(m.id)), tags = [...new Set([...tagsOf(all), ...email.mailboxTags])], tagOf = (m: MailboxView) => m.tags.find(t => email.mailboxTags.includes(t))
  /** A split names exactly the mailboxes that are picked, so it goes along with every change. */
  const pick = (chosen: string[]) => {
    const patch = { mailboxes: chosen.filter(v => !v.startsWith(TAG)), mailboxTags: chosen.filter(v => v.startsWith(TAG)).map(v => v.slice(TAG.length)) }, next = boxesOf({ ...email, ...patch }, all)
    void patchWorkflow(w.id, { settings: { email: { ...patch, ...(email.shares && { shares: next.length > 1 ? splitFor(next, email.shares) : null }) } } })
  }
  const trouble = (m: MailboxView) => m.problem ?? (m.paused ? 'Paused, so it sends nothing' : null)
  const options: MultiOption[] = [
    ...tags.map(t => ({ value: TAG + t, label: `All tagged ${t}`, hint: `${plural(all.filter(m => m.tags.includes(t)).length, 'mailbox', 'mailboxes')} now, later ones join by themselves`, group: 'By tag' })),
    ...all.map(m => ({ value: m.id, label: m.email, mark: <span className={cn('size-1.5 shrink-0 rounded-full', HEALTH[m.health])} title={m.healthNote ?? undefined} />, hint: trouble(m) ?? `${m.memberId && m.memberId !== me?.id ? `${nameOf(m.memberId)}, ` : m.main ? 'Your everyday mailbox, ' : ''}${m.sentToday} of ${m.limitToday} sent today${tagOf(m) ? `. In already, by its tag ${tagOf(m)}` : ''}`, group: tags.length ? 'One by one' : undefined })),
  ]
  const notes = known.flatMap(m => { const says = trouble(m) ?? (m.main && w.settings.sending ? 'Your everyday mailbox. A separate one for this is safer' : null); return says ? [{ m, says }] : [] })
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <MultiSelect aria-label="Mailboxes" options={options} value={[...email.mailboxTags.map(t => TAG + t), ...email.mailboxes]} onChange={pick} placeholder="Choose mailboxes" />
        {email.mailboxTags.length > 0 && <p className="text-[13px] text-pretty text-muted-foreground">{known.length ? `Now ${and.format(known.map(m => m.email))}. ` : ''}Mailboxes that get {email.mailboxTags.length === 1 ? 'this tag' : 'one of these tags'} later join by themselves.</p>}
        {notes.map(({ m, says }) => <p key={m.id} className={cn('text-[13px] text-pretty', m.problem ? 'text-destructive' : 'text-muted-foreground')}><Link to={`/workflows?tab=mailboxes&box=${m.id}`} className="font-medium underline-offset-2 hover:underline">{m.email}</Link>: {says}</p>)}
        {!ids.length && <p className="text-[13px] text-pretty text-muted-foreground">None is picked, so everything goes out from the mailbox they know, or else from your main one.</p>}
      </div>
      {known.length > 1 && <Sharing key={ids.join()} workflow={w} boxes={known} shares={email.shares} />}
      <Leaving workflow={w} chosen={ids} all={all} />
      <p className="text-[13px] text-muted-foreground">One person gets every email from the same mailbox. <Link to="/workflows?tab=mailboxes" className="underline underline-offset-2 hover:text-foreground">Manage mailboxes</Link></p>
    </div>
  )
}
function Only({ box: m }: { box: MailboxView }) {
  return <p className="text-pretty">Everything goes out from <b className="font-medium">{m.email}</b>.{m.problem || m.paused ? <span className={cn('block text-[13px]', m.problem ? 'text-destructive' : 'text-muted-foreground')}>{m.problem ?? 'It is paused, so nothing goes out.'} <Link to={`/workflows?tab=mailboxes&box=${m.id}`} className="underline underline-offset-2">Open it</Link></span> : <span className="block text-[13px] text-muted-foreground">{m.sentToday} of {m.limitToday} sent today. <Link to="/workflows?tab=mailboxes" className="underline underline-offset-2 hover:text-foreground">Add more mailboxes</Link></span>}</p>
}

/** Take turns, or a percent each. A new split only counts once it adds up. */
function Sharing({ workflow: w, boxes, shares }: { workflow: WorkflowSummary; boxes: MailboxView[]; shares: EmailSettings['shares'] }) {
  const id = useId(), [typed, setTyped] = useState<Record<string, string> | null>(null), [setting, setSetting] = useState(false)
  const { data: stats } = useStats(w.id, ALL_TIME, ''), reached = stats?.email?.mailboxes.filter(m => m.contacted) ?? []
  const fixed = !!shares || setting, now = shares ?? evenSplit(boxes.map(m => m.id)), value = (m: MailboxView) => typed?.[m.id] ?? String(now[m.id] ?? 0), number = (m: MailboxView) => Math.max(0, Math.round(Number(value(m)) || 0))
  const sum = boxes.reduce((n, m) => n + number(m), 0), changed = !shares || boxes.some(m => number(m) !== shares[m.id])
  const save = async () => { if (await patchWorkflow(w.id, { settings: { email: { shares: Object.fromEntries(boxes.map(m => [m.id, number(m)])) } } })) { setTyped(null); setSetting(false); toast.success('The split counts from now on') } }
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h4 id={id} className="text-[13px] font-medium">How they share the people</h4>
      <RadioGroup value={fixed ? 'shares' : 'turns'} onValueChange={v => { setTyped(null); setSetting(v === 'shares'); if (v === 'turns' && shares) void patchWorkflow(w.id, { settings: { email: { shares: null } } }) }} className="gap-2.5" aria-labelledby={id}>
        <div className="flex items-start gap-2.5"><RadioGroupItem id={`${id}t`} value="turns" className="mt-0.5" /><label htmlFor={`${id}t`} className="leading-snug">Take turns<span className="block text-[13px] text-pretty text-muted-foreground">The next free one takes the next person. A full or paused one is passed over.</span></label></div>
        <div className="flex items-start gap-2.5"><RadioGroupItem id={`${id}s`} value="shares" className="mt-0.5" /><label htmlFor={`${id}s`} className="leading-snug">Set shares<span className="block text-[13px] text-pretty text-muted-foreground">Exactly these shares. When one is full or paused, its people wait for it.</span></label></div>
      </RadioGroup>
      {fixed && (
        <form className="ml-6.5 max-w-md space-y-2" onSubmit={e => { e.preventDefault(); if (sum === 100 && changed) void save() }}>
          {boxes.map(m => (
            <div key={m.id} className="flex items-center gap-3"><label htmlFor={`${id}${m.id}`} className="min-w-0 flex-1 truncate">{m.email}</label>
              <span className="relative"><Input id={`${id}${m.id}`} type="number" inputMode="numeric" min={0} max={100} className="h-8 w-20 pr-7 text-right tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" value={value(m)} onFocus={e => e.currentTarget.select()} onChange={e => setTyped({ ...typed, [m.id]: e.target.value })} /><span aria-hidden className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-[13px] text-muted-foreground">%</span></span>
            </div>
          ))}
          <div className="flex h-8 items-center justify-between gap-3">
            <p aria-live="polite" className={cn('text-[13px] tabular-nums', sum === 100 ? 'text-muted-foreground' : 'text-warning')}>{sum === 100 ? 'Adds up to 100' : `Adds up to ${sum}. ${sum < 100 ? `${100 - sum} to go` : `${sum - 100} too many`}`}</p>
            {changed && <div className="flex gap-2">{shares && <Button type="button" size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setTyped(null)}>Undo</Button>}<Button size="sm" variant="outline" disabled={sum !== 100}>Save the split</Button></div>}
          </div>
        </form>
      )}
      {reached.length > 1 && <p className="text-[13px] text-pretty text-muted-foreground tabular-nums">So far: {reached.map(m => `${m.email.split('@')[0]}@ ${people(m.contacted)}`).join(', ')}.</p>}
    </section>
  )
}

/** Mailboxes that were taken out and still have people they wrote to. They finish those and get nobody new. */
function Leaving({ workflow: w, chosen, all }: { workflow: WorkflowSummary; chosen: string[]; all: MailboxView[] }) {
  const { data: stats } = useStats(w.id, ALL_TIME, ''), out = (stats?.email?.mailboxes ?? []).filter(m => m.contacted && chosen.length && !chosen.includes(m.mailboxId))
  const { data: left } = useQuery({ queryKey: ['workflows', 'people', w.id, 'leaving', out.map(m => m.mailboxId).join()], enabled: out.length > 0, queryFn: async () => { const by = Map.groupBy(await everyone(w.id, { show: 'active,paused' }), p => p.mailboxId); return out.map(m => ({ ...m, n: by.get(m.mailboxId)?.length ?? 0 })).filter(m => m.n) } })
  const move = (id: string, email: string) => api.post<{ people: number }>(`/workflows/${w.id}/mailboxes/${id}/let-go`).then(r => toast(`${people(r.people)} go on from the other mailboxes`, { description: `They had emails from ${email} before.` }), showError)
  if (!out.length || !left?.length) return null
  return <ul className="space-y-1.5">{left.map(m => <li key={m.mailboxId} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-[13px]"><span className="min-w-0 flex-1 text-pretty">{all.some(x => x.id === m.mailboxId) ? `${m.email} finishes the ${people(m.n)} it wrote to and gets nobody new.` : `${m.email} is gone, and ${people(m.n)} it wrote to ${m.n === 1 ? 'waits' : 'wait'}.`}</span><Button size="xs" variant="outline" onClick={() => void move(m.mailboxId, m.email)}>Move them to the others</Button></li>)}</ul>
}
