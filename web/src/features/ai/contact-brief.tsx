import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, CircleAlert, RefreshCw, Sparkles, X } from 'lucide-react'
import type { SuggestedAction } from '@shared/ai'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useContactConversation } from '@/features/conversations/data'
import { api } from '@/lib/api'
import { ago, plural } from '@/lib/format'
import { useContact } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { Details } from './action-view'
import { useAiConnected, useMayAsk } from './data'
import { AiNotice, asProblem, NOT_CONNECTED } from './notice'
import { OtherTime } from './other-time'

type Written = { text: string; updatedAt: number; stale: boolean } | null

/** Who this is, where things stand and what is next, in a few lines. Written when asked and then kept. */
export const ContactBrief = (p: { contactId: string }) => useMayAsk() && <Brief {...p} />
function Brief({ contactId }: { contactId: string }) {
  const qc = useQueryClient()
  const connected = useAiConnected()
  const { data: contact } = useContact(contactId)
  // Anything that happens can make it out of date, and this topic is named on every change.
  const key = ['dashboard', 'brief', contactId]
  const { data: brief } = useQuery({ queryKey: key, queryFn: () => api.get<Written>(`/ai/brief/${contactId}`) })
  const write = useMutation({
    mutationKey: key, onError: () => {},
    mutationFn: () => (connected === false ? Promise.reject(Object.assign(new Error(''), NOT_CONNECTED)) : api.post<Written>(`/ai/brief/${contactId}`)),
    onSuccess: b => qc.setQueryData(key, b),
  })
  if (brief === undefined || !contact) return <div><Skeleton className="h-20" /></div>
  const name = contact.firstName || contact.name
  return (
    <section aria-label="Brief" className="space-y-2.5">
      <div className="flex h-6 items-center gap-1.5">
        <Sparkles className="size-3.5 text-brand" /><h3 className="font-medium">Brief</h3>
        {brief && <span className={cn('ml-auto truncate text-xs text-muted-foreground', brief.stale && 'text-warning')} title={brief.stale ? 'Something has happened since this was written' : undefined}>{brief.stale ? 'Out of date' : `Written ${ago(brief.updatedAt)}`}</span>}
        {brief && <Button variant="ghost" size="icon-xs" aria-label="Write it again" title="Write it again" className="-mr-1 text-muted-foreground" disabled={write.isPending} onClick={() => write.mutate()}><RefreshCw className={cn(write.isPending && 'animate-spin')} /></Button>}
      </div>
      {brief ? <p className={cn('leading-relaxed text-pretty', write.isPending && 'animate-pulse', brief.stale && 'text-muted-foreground')}>{brief.text}</p>
        : write.isPending ? <div role="status" aria-label="Writing" className="space-y-2 py-1"><Skeleton className="h-3 w-full" /><Skeleton className="h-3 w-11/12" /><Skeleton className="h-3 w-1/2" /></div>
        : !write.isError && <p className="text-[13px] text-pretty wrap-anywhere text-muted-foreground">Who {name} is, where things stand and what comes next, in a few lines.</p>}
      {write.isError && <AiNotice problem={asProblem(write.error)} use="get a brief" onRetry={() => write.mutate()} />}
      <div className="flex flex-wrap gap-1.5 empty:hidden">
        {!brief && !write.isPending && !write.isError && <Button size="sm" variant="outline" onClick={() => write.mutate()}>Write a brief</Button>}
        <Updates contactId={contactId} />
      </div>
    </section>
  )
}

type Row = SuggestedAction & { on: boolean; state?: 'running' | 'done' | 'failed'; error?: string; /** The suggested time is no longer open. */ taken?: boolean }
type Found = { rows?: Row[]; busy?: 'look' | 'apply'; problem?: ReturnType<typeof asProblem> }
/** Facts and promises from the conversation that are not in the CRM yet, each with the words behind it. */
function Updates({ contactId }: { contactId: string }) {
  const qc = useQueryClient()
  const connected = useAiConnected()
  const { data: contact } = useContact(contactId)
  const { data: conversation } = useContactConversation(contactId)
  const key = ['ai-updates', contactId]
  const { data: { rows, busy, problem } = {} } = useQuery<Found>({ queryKey: key, queryFn: skipToken, gcTime: Infinity, initialData: {} })
  const set = (change: (f: Found) => Found) => qc.setQueryData<Found>(key, f => change(f ?? {}))
  const edit = (i: number, patch: Partial<Row>) => set(f => ({ ...f, rows: f.rows?.map((r, n) => (n === i ? { ...r, ...patch } : r)) }))
  const look = async () => {
    if (connected === false) return set(() => ({ problem: NOT_CONNECTED }))
    set(() => ({ busy: 'look' }))
    try { const { actions } = await api.post<{ actions: SuggestedAction[] }>(`/ai/updates/${contactId}`); set(() => ({ rows: actions.map(a => ({ ...a, on: true })) })) }
    catch (err) { set(() => ({ problem: asProblem(err) })) }
  }
  const apply = async () => {
    set(f => ({ ...f, busy: 'apply' }))
    for (const [i, r] of (rows ?? []).entries()) {
      if (!r.on || r.state === 'done') continue
      edit(i, { state: 'running', error: undefined, taken: undefined })
      try { await api.post('/ai/action', { tool: r.tool, args: r.args, contactId }); edit(i, { state: 'done' }) }
      catch (err) { const { code, message } = asProblem(err); edit(i, { state: 'failed', error: message, taken: code === 'slot_taken' }) }
    }
    set(f => ({ ...f, busy: undefined }))
  }
  if (!conversation?.lastInboundAt) return null
  if (problem) return <AiNotice problem={problem} use="find updates in your conversations" onRetry={() => void look()} className="w-full" />
  if (!rows) return <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void look()}>{busy && <Spinner />}{busy ? 'Reading the conversation' : 'Suggest updates'}</Button>
  const left = rows.filter(r => r.on && r.state !== 'done').length, finished = rows.length > 0 && rows.every(r => r.state === 'done')
  const putAway = <Button variant="ghost" size="icon-xs" aria-label="Put away" className="-mr-1 ml-auto text-muted-foreground" onClick={() => set(() => ({}))}><X /></Button>
  if (!rows.length) return <p role="status" className="flex w-full items-center gap-2 text-[13px] text-muted-foreground"><Check className="size-3.5 shrink-0 text-success" />Nothing new to save from the conversation.{putAway}</p>
  return (
    <div className="w-full rounded-lg border">
      <div className="flex items-center border-b py-1.5 pr-2 pl-3 text-[13px] font-medium">{finished ? 'All saved' : 'From the conversation'}{putAway}</div>
      <ul className="divide-y">
        {rows.map((r, i) => (
          <li key={i} className="flex gap-2.5 px-3 py-2.5 text-[13px]">
            {r.state === 'done' ? <Check aria-label="Saved" className="mt-0.5 size-4 shrink-0 text-success" /> : r.state === 'running' ? <Spinner className="mt-0.5 size-4 shrink-0" /> : <Checkbox id={`update-${i}`} className="mt-0.5" checked={r.on} disabled={!!busy} onCheckedChange={v => edit(i, { on: v === true })} />}
            <label htmlFor={`update-${i}`} className="min-w-0 flex-1 space-y-1">
              {r.tool === 'update_contact' ? <Details tool={r.tool} args={r.args} before={r.state === 'done' ? undefined : contact} /> : <span className="block [overflow-wrap:anywhere]">{r.label.replace(` for ${contact?.name}`, '').replace(` to ${contact?.name}:`, ':')}</span>}
              {r.quote && <q className="block text-pretty text-muted-foreground">{r.quote}</q>}
              {r.error && <span role="alert" className="flex items-start gap-1.5 text-destructive"><CircleAlert className="mt-0.5 size-3.5 shrink-0" />{r.taken ? 'This time is not open any more.' : r.error}</span>}
              {r.taken && <OtherTime args={r.args} contactId={contactId} onBooked={() => edit(i, { state: 'done', error: undefined, taken: undefined })} />}
            </label>
          </li>
        ))}
      </ul>
      {!finished && <div className="border-t p-2"><Button size="sm" variant="outline" className="w-full" disabled={!left || !!busy} onClick={() => void apply()}>{busy === 'apply' && <Spinner />}{left ? `Save ${plural(left, 'change')}` : 'Pick what to save'}</Button></div>}
    </div>
  )
}
