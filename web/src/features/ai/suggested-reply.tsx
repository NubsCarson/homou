import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { Check, CircleAlert, Ellipsis, RefreshCw, RotateCw, Sparkles, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import TextareaAutosize from 'react-textarea-autosize'
import type { ReplyDraft, SuggestedAction } from '@shared/ai'
import type { AppointmentView } from '@shared/types'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { notice, useContactConversation } from '@/features/conversations/data'
import { getDraft, patchDraft } from '@/features/conversations/drafts'
import { api } from '@/lib/api'
import { useContact, usePipelines } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { shortAction } from './action-view'
import { SUGGEST_MODES, useAiConnected, useMayAsk, useSuggestMode, type SuggestMode } from './data'
import { AiNotice, asProblem, NOT_CONNECTED, type AiProblem } from './notice'
import { OtherTime } from './other-time'

type Draft = ReplyDraft & {
  /** When the message it answers came in. A later one makes the draft out of date. */
  answers: number
  told?: string
  /** It is in the message box now. Only what else it suggested is still on offer. */
  used?: boolean
  done: Record<number, { state: 'running' | 'done' | 'failed'; text?: string; /** The suggested time is no longer open. */ taken?: boolean }>
}
type State = { draft?: Draft; busy?: 'write' | 'change'; /** Which request the answer has to come from, so a cancelled one is ignored. */ job?: number; problem?: AiProblem; asked?: number }
/** Looking at a conversation for this long means it is being read, not skipped past. */
const READING_MS = 1500

/** Offers an answer above the message box while the person's last message has none. Drafts are kept while you look elsewhere. */
export function SuggestedReply({ contactId, channel, onUse }: { contactId: string; channel: 'sms' | 'email'; /** May return a way to put back what was typed there before. */ onUse: (draft: { body: string; subject?: string }) => void | (() => void) }) {
  const qc = useQueryClient()
  const key = ['ai-draft', contactId, channel]
  const { data: state = {} } = useQuery<State>({ queryKey: key, queryFn: skipToken, gcTime: Infinity, initialData: {} })
  const set = (change: (s: State) => State) => qc.setQueryData<State>(key, s => change(s ?? {}))
  const { data: contact } = useContact(contactId)
  const { data: conversation } = useContactConversation(contactId)
  const { data: pipelines } = usePipelines()
  const connected = useAiConnected(), may = useMayAsk()
  const [mode, setMode, modeLoading] = useSuggestMode()
  const [telling, setTelling] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const { draft, busy, problem } = state
  const last = conversation?.lastInboundAt ?? 0
  const theirTurn = !!conversation?.waiting
  const offered = may && theirTurn && mode !== 'off' && !!contact && contact.aiMode !== 'off' && !modeLoading

  const write = async (told?: string) => {
    if (busy) return
    if (connected === false) return set(() => ({ problem: NOT_CONNECTED }))
    setTelling(null)
    const job = Date.now()
    set(s => ({ ...s, busy: 'write', job, problem: undefined, asked: last }))
    try {
      const reply = await api.post<ReplyDraft>('/ai/reply', { contactId, channel, ...(told ? { instruction: told } : {}) })
      set(s => (s.job === job ? { asked: s.asked, draft: { ...reply, answers: last, told, done: {} } } : s))
    } catch (err) { set(s => (s.job === job ? { ...s, busy: undefined, problem: asProblem(err) } : s)) }
  }
  const change = async (how: 'shorter' | 'friendlier') => {
    if (busy || !draft) return
    const job = Date.now()
    set(s => ({ ...s, busy: 'change', job, problem: undefined }))
    try {
      const { text } = await api.post<{ text: string }>('/ai/rewrite', { text: draft.body, how })
      set(s => (s.job === job && s.draft ? { ...s, busy: undefined, draft: { ...s.draft, body: text } } : s))
    } catch (err) { set(s => (s.job === job ? { ...s, busy: undefined, problem: asProblem(err) } : s)) }
  }
  const run = async (action: SuggestedAction, i: number) => {
    const mark = (value: Draft['done'][number]) => set(s => (s.draft ? { ...s, draft: { ...s.draft, done: { ...s.draft.done, [i]: value } } } : s))
    mark({ state: 'running' })
    try { const { result } = await api.post<{ result: string }>('/ai/action', { tool: action.tool, args: action.args, contactId }); mark({ state: 'done', text: result.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') }) }
    catch (err) { const { code, message } = asProblem(err); mark({ state: 'failed', text: message, taken: code === 'slot_taken' }) }
  }
  /** They picked another time by hand, so that is what the chip now says. */
  const rebooked = (i: number, a: AppointmentView) => set(s => (s.draft ? { ...s, draft: { ...s.draft, actions: s.draft.actions.map((x, n) => (n === i ? { ...x, args: { ...x.args, startAt: format(a.startAt, "yyyy-MM-dd'T'HH:mm") } } : x)), done: { ...s.draft.done, [i]: { state: 'done' } } } } : s))
  const latest = useRef(write)
  latest.current = write
  const wanted = offered && mode === 'auto' && connected === true && !draft && !busy && !problem && state.asked !== last
  useEffect(() => {
    if (!wanted) return
    const t = setTimeout(() => void latest.current(), READING_MS)
    return () => clearTimeout(t)
  }, [wanted, contactId, channel])
  // Once you have answered, the draft has done its job. What else it suggested stays until you put it away or look at someone else.
  const leftover = !!draft?.used && !theirTurn
  useEffect(() => { if (conversation && !theirTurn && (state.draft || state.problem) && !state.busy && !leftover) qc.setQueryData(['ai-draft', contactId, channel], {}) }, [conversation, theirTurn, state, qc, contactId, channel, leftover])
  useEffect(() => { if (leftover) return () => { qc.setQueryData(['ai-draft', contactId, channel], {}) } }, [leftover, qc, contactId, channel])

  if (!contact || (!offered && !leftover)) return null
  const old = !!draft && last > draft.answers
  const chips = draft && !old && draft.actions.length > 0 && (
    <div className="space-y-1.5">
      {/* One line that scrolls on a phone, where height is short. */}
      <div className="flex gap-1.5 max-sm:-mx-3 max-sm:overflow-x-auto max-sm:px-3 max-sm:py-0.5 sm:flex-wrap [scrollbar-width:none]">{draft.actions.map((a, i) => (draft.done[i]?.taken ? <OtherTime key={i} args={a.args} contactId={contactId} onBooked={booked => rebooked(i, booked)} /> : <Chip key={i} label={shortAction(a, pipelines)} full={a.label} state={draft.done[i]} onRun={() => void run(a, i)} />))}</div>
      {draft.actions.map((a, i) => { const d = draft.done[i]; return d?.state === 'failed' && <p key={i} role="alert" className="text-xs text-pretty text-destructive">{d.taken ? `${shortAction(a, pipelines).replace(/^Book /, '')} is not open any more.` : d.text}</p> })}
    </div>
  )
  const use = () => {
    if (!draft) return
    const before = getDraft(contactId), typed = before.text.trim() || before.html
    const back = onUse({ body: draft.body, subject: draft.subject }) ?? (typed && getDraft(contactId) !== before ? () => patchDraft(contactId, { text: before.text, html: before.html, subject: before.subject }) : null)
    if (back) notice('Replaced what you had typed', { action: { label: 'Undo', onClick: () => { back(); set(() => ({ asked: state.asked, draft })) } } })
    if (draft.actions.some((_, i) => draft.done[i]?.state !== 'done')) set(s => ({ asked: s.asked, draft: { ...draft, used: true } })); else close()
  }
  const close = () => { setTelling(null); set(s => ({ asked: s.asked })) }
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon-xs" aria-label="When to suggest replies" className="text-muted-foreground"><Ellipsis /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Suggested replies</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={mode} onValueChange={m => setMode(m as SuggestMode)}>{SUGGEST_MODES.map(m => <DropdownMenuRadioItem key={m.value} value={m.value} className="items-start"><span>{m.label}<span className="block text-xs text-pretty text-muted-foreground">{m.value === 'off' ? 'Bring it back in Settings, under Connections.' : m.hint}</span></span></DropdownMenuRadioItem>)}</DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  const tell = telling !== null && (
    <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); if (telling.trim()) void write(telling.trim()) }}>
      <input autoFocus aria-label="Tell it what to say" placeholder="For example: yes, but not before March" value={telling} onChange={e => setTelling(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setTelling(null) } }} className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-[13px] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30" />
      <Button type="submit" size="sm" variant="outline" disabled={!telling.trim()}>Write it</Button>
      <Button type="button" size="icon-xs" variant="ghost" aria-label="Cancel" onClick={() => setTelling(null)}><X /></Button>
    </form>
  )
  if (draft?.used && !old && busy !== 'write') return (
    <div className="flex items-start gap-2 [[data-composer]_&]:border-t [[data-composer]_&]:px-3 [[data-composer]_&]:pt-2 md:[[data-composer]_&]:px-4">
      <Sparkles aria-label="Also suggested" className="mt-1.5 size-3.5 shrink-0 text-brand" /><div className="min-w-0 flex-1">{chips}</div>
      <Button type="button" variant="ghost" size="icon-xs" aria-label="Put away" className="mt-0.5 text-muted-foreground" onClick={close}><X /></Button>
    </div>
  )
  if (!draft && busy !== 'write') return (
    <div className="[[data-composer]_&]:border-t [[data-composer]_&]:px-3 [[data-composer]_&]:pt-2 md:[[data-composer]_&]:px-4">
      {problem ? <div className="flex items-center gap-1 rounded-lg border px-3 py-1.5"><AiNotice problem={problem} use="get replies written for you" onRetry={() => void write()} className="min-w-0 flex-1" /><Button type="button" size="icon-xs" variant="ghost" aria-label="Close" className="text-muted-foreground" onClick={close}><X /></Button></div>
        : tell || (
          <div className="flex items-center gap-1">
            <Button type="button" variant="ghost" size="xs" className="-ml-1.5 h-7" onClick={() => void write()}><Sparkles className="text-brand" />Suggest a reply</Button>
            <Button type="button" variant="ghost" size="xs" className="h-7 font-normal text-muted-foreground" onClick={() => (connected === false ? void write() : setTelling(''))}>Tell it what to say</Button>
            <span className="ml-auto">{menu}</span>
          </div>
        )}
    </div>
  )
  return (
    <div className="[[data-composer]_&]:border-t [[data-composer]_&]:px-3 [[data-composer]_&]:pt-2 md:[[data-composer]_&]:px-4">
      <section data-suggested aria-label="Suggested reply" className="rounded-xl border border-brand/25 bg-brand-soft/40 p-3">
        <div className="mb-1.5 flex h-5 items-center gap-1.5 text-xs text-muted-foreground">
          <Sparkles className="size-3.5 text-brand" />
          <span role="status" className="mr-auto truncate">{busy === 'write' ? `Writing a reply to ${contact.firstName || contact.name}` : old ? <span className="text-warning">{contact.firstName || contact.name} wrote again, so this is out of date</span> : 'Suggested reply'}</span>
          {draft && !old && busy !== 'write' && <Button type="button" variant="ghost" size="icon-xs" aria-label="Try again" title="Try again" disabled={!!busy} onClick={() => void write(draft.told)}><RotateCw /></Button>}
          {menu}<Button type="button" variant="ghost" size="icon-xs" aria-label={busy === 'write' ? 'Cancel' : 'Put away'} className="-mr-1" onClick={close}><X /></Button>
        </div>
        {busy === 'write' || !draft ? <div aria-hidden className="space-y-2 py-1"><div className="h-3 w-11/12 animate-pulse rounded bg-foreground/10" /><div className="h-3 w-2/3 animate-pulse rounded bg-foreground/10" /></div> : (
          <>
            {draft.subject && <p className="mb-1 font-medium">{draft.subject}</p>}
            <TextareaAutosize ref={box} aria-label="Suggested reply" maxRows={12} readOnly={busy === 'change'} value={draft.body} onChange={e => { const body = e.target.value; set(s => (s.draft ? { ...s, draft: { ...s.draft, body } } : s)) }} className={cn('-mx-1.5 block w-[calc(100%+0.75rem)] max-h-24 resize-none rounded-md bg-transparent px-1.5 py-1 leading-relaxed outline-none md:max-h-[17svh] hover:bg-background/60 focus:bg-background', busy === 'change' && 'animate-pulse', old && 'text-muted-foreground')} />
            {draft.notes && !old && <p className="mt-1 flex items-start gap-1.5 text-[13px] text-pretty text-muted-foreground"><CircleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />{draft.notes}</p>}
            {problem && <AiNotice problem={problem} className="mt-2" />}
            {chips && <div className="mt-2.5">{chips}</div>}
            <div className="mt-2.5">
              {tell || (
                <div className="-ml-0.5 flex flex-wrap items-center gap-1">
                  {old ? <Button type="button" size="xs" variant="outline" className="h-7" onClick={() => void write()}><RefreshCw />Write a new one</Button> : <Button type="button" size="xs" variant="outline" className="h-7 px-3" disabled={!!busy} onClick={use}>Use</Button>}
                  {!old && (
                    <>
                      <Button type="button" size="xs" variant="ghost" className="h-7 max-sm:hidden" onClick={() => { const el = box.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length) }}>Edit</Button>
                      <Button type="button" size="xs" variant="ghost" className="h-7" disabled={!!busy} onClick={() => void change('shorter')}>Shorter</Button>
                      <Button type="button" size="xs" variant="ghost" className="h-7" disabled={!!busy} onClick={() => void change('friendlier')}>Friendlier</Button>
                    </>
                  )}
                  <Button type="button" size="xs" variant="ghost" className="h-7 text-muted-foreground" disabled={!!busy} onClick={() => setTelling('')}>Tell it what to say</Button>
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  )
}

/** One click does it. It then says done, or why not, and can be tried again. */
function Chip({ label, full, state, onRun }: { label: string; full: string; state: Draft['done'][number] | undefined; onRun: () => void }) {
  const failed = state?.state === 'failed', done = state?.state === 'done'
  return (
    <Button type="button" size="xs" variant="outline" className={cn('h-7 max-w-full rounded-full px-2.5 font-normal disabled:opacity-100', failed && 'border-destructive/40 text-destructive')} disabled={done || state?.state === 'running'} title={state?.text ?? full} onClick={onRun}>
      {state?.state === 'running' ? <Spinner /> : done ? <Check className="text-success" /> : failed ? <CircleAlert /> : null}<span className="truncate">{label}</span>{done && <span className="text-muted-foreground">Done</span>}{failed && <span>Try again</span>}
    </Button>
  )
}
