import { ArrowUp, Sparkles, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import TextareaAutosize from 'react-textarea-autosize'
import { toast } from 'sonner'
import type { WorkflowDraft } from '@shared/ai'
import type { SettingsPatch, WorkflowGraph } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { AiNotice, asProblem, type AiProblem } from '@/features/ai/notice'
import { api } from '@/lib/api'
import { plural } from '@/lib/format'
import { useBuilder } from './context'
import type { Draft } from './draft'
import { compare, countSteps } from './graph'

/** What AI changed, until it is kept or undone. `before` is missing when AI wrote the whole thing. */
export type Review = { before?: WorkflowGraph; /** Puts settings back that came with it. */ undo?: () => void; fresh: Map<string, 'New' | 'Changed'>; summary: string; notes: string }
export function reviewOf(before: WorkflowGraph, { graph, notes }: Pick<WorkflowDraft, 'graph' | 'notes'>): Review {
  const { added, changed, removed } = compare(before, graph)
  const said = [added.length && `${added.length} new`, changed.length && `${changed.length} changed`, removed.length && `${plural(removed.length, 'removed', 'removed')} (${removed.join(', ')})`].filter(Boolean).join(', ')
  return { before, fresh: new Map([...added.map(id => [id, 'New'] as const), ...changed.map(id => [id, 'Changed'] as const)]), summary: said ? `${said}.` : 'Nothing needed to change.', notes }
}

/** Lives in the builder, so looking at another tab or at a test does not lose the question. */
export function useAskAi(draft: Draft, applySettings: (settings: SettingsPatch | undefined, list: boolean) => (() => void) | undefined, onReview: (review: Review) => void) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState<AiProblem | null>(null)
  /** An answer to the steps as they were, waiting for a choice because it was edited in the meantime. */
  const [late, setLate] = useState<WorkflowDraft | null>(null)
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  const apply = (made: WorkflowDraft) => {
    const before = draft.graph
    draft.edit(() => made.graph)
    if (/^New (automation|workflow)$/.test(draft.state.name)) draft.setName(made.name)
    onReview({ ...reviewOf(before, made), undo: applySettings(made.settings, made.list) })
    setText(''); setLate(null)
  }
  const ask = async () => {
    const prompt = text.trim(), before = draft.graph
    if (!prompt || busy) return
    setBusy(true); setProblem(null)
    try {
      const made = await api.post<WorkflowDraft>('/ai/workflow-draft', { prompt, ...(countSteps(before) || before.triggers.length ? { graph: before } : {}) })
      if (!here.current) toast(`"${draft.state.name}" was not changed`, { description: 'You left before AI was done. Ask again to get the change.' })
      else if (draft.graph === before) apply(made)
      else setLate(made)
    } catch (err) { setProblem(asProblem(err)) } finally { setBusy(false) }
  }
  return { text, setText, busy, problem, dismiss: () => setProblem(null), ask, late, apply, drop: () => setLate(null) }
}

/** At the bottom of the steps: say what to change, look at the result, keep it or go back. A small button until it is needed. */
export function AskAi({ ai, review, onReview }: { ai: ReturnType<typeof useAskAi>; review: Review | null; onReview: (review: Review | null) => void }) {
  const { draft, graph } = useBuilder(), { text, setText, busy, problem, dismiss, ask, late, apply, drop } = ai, [open, setOpen] = useState(false), empty = !countSteps(graph)
  const place = 'pointer-events-none absolute right-3 bottom-3 left-3 flex justify-end', box = 'pointer-events-auto w-full max-w-md rounded-xl border bg-popover shadow-md'
  if (review) return (
    <div className={`${place} justify-center!`}>
      <div role="status" className={`${box} mb-11 space-y-2 p-3`}>
        <div className="flex gap-2 text-[13px]"><Sparkles className="mt-0.5 size-3.5 shrink-0 text-brand" /><div className="max-h-32 min-w-0 flex-1 overflow-y-auto"><p className="font-medium">{review.summary}</p>{review.notes && <p className="mt-0.5 text-pretty whitespace-pre-wrap text-muted-foreground">{review.notes}</p>}</div></div>
        <div className="flex justify-end gap-2">{review.before && <Button variant="ghost" size="sm" onClick={() => { draft.edit(() => review.before!); review.undo?.(); onReview(null) }}>Undo</Button>}<Button variant="outline" size="sm" onClick={() => onReview(null)}>{review.before ? 'Keep it' : 'Got it'}</Button></div>
      </div>
    </div>
  )
  if (late) return (
    <div className={`${place} justify-center!`}>
      <div role="status" className={`${box} mb-11 space-y-2 p-3`}>
        <div className="flex gap-2 text-[13px]"><Sparkles className="mt-0.5 size-3.5 shrink-0 text-brand" /><div><p className="font-medium">You changed the steps while AI was working</p><p className="mt-0.5 text-pretty text-muted-foreground">Its version does not have what you just did.</p></div></div>
        <div className="flex justify-end gap-2"><Button variant="ghost" size="sm" onClick={() => apply(late)}>Use AI's version</Button><Button variant="outline" size="sm" onClick={drop}>Keep mine</Button></div>
      </div>
    </div>
  )
  if (!open && !empty && !text && !busy && !problem) return <div className={place}><Button variant="outline" size="sm" className="pointer-events-auto h-7 rounded-lg bg-popover px-2.5 text-xs font-normal shadow-xs dark:bg-popover dark:hover:bg-accent" onClick={() => setOpen(true)}><Sparkles className="size-3.5 text-brand" />Change it with AI</Button></div>
  return (
    <div className={`${place} justify-center!`}>
      <form className={`${box} ${empty ? 'mb-11 @min-[66rem]:mb-0' : 'mb-11'}`} onSubmit={e => { e.preventDefault(); void ask() }}>
        {problem && <div className="flex items-start gap-1 border-b p-2.5 pl-3"><AiNotice className="flex-1" problem={problem} use="change this in words" onRetry={() => void ask()} /><Button type="button" variant="ghost" size="icon-xs" aria-label="Dismiss" className="text-muted-foreground" onClick={dismiss}><X /></Button></div>}
        <div className="flex items-end gap-2 p-1.5 pl-3">
          <Sparkles className="mb-1.5 size-4 shrink-0 text-brand" />
          <TextareaAutosize autoFocus={open} aria-label="Change it with AI" placeholder={empty ? 'Say what should happen, and AI builds it' : 'What should be different?'} maxRows={5} value={text} disabled={busy} onChange={e => setText(e.target.value)} onBlur={() => setOpen(false)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask() } if (e.key === 'Escape') { e.stopPropagation(); setText(''); e.currentTarget.blur() } }} className="min-w-0 flex-1 resize-none bg-transparent py-1 text-sm outline-none placeholder:text-muted-foreground disabled:opacity-60" />
          {busy ? <span className="flex h-7 items-center gap-1.5 pr-1.5 text-xs text-muted-foreground"><Spinner />Rewriting</span> : <Button type="submit" variant="secondary" size="icon-sm" className="size-7" aria-label="Ask AI" onMouseDown={e => e.preventDefault()} disabled={!text.trim()}><ArrowUp /></Button>}
        </div>
      </form>
    </div>
  )
}
