import { ChevronRight, Square } from 'lucide-react'
import { useState } from 'react'
import type { AiRunView } from '@shared/ai'
import { needText } from '@shared/needs'
import { ContactLink } from '@/components/app/contact'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { answeredBy, useModels } from '@/features/models/data'
import { api, showError } from '@/lib/api'
import { dateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { hasDetails } from './action-view'
import { ApprovalCard } from './approval-card'
import { usd, useApproval, useRun } from './data'
import { Markdown } from './markdown'
import { allSkipped, Skipped, Step, Working } from './steps'

export const isTest = (r: AiRunView) => !!r.title?.startsWith('Test: ')
export function runState(r: AiRunView): { label: string; color: string } {
  if (r.status === 'running') return { label: 'Working', color: 'bg-brand animate-pulse' }
  if (r.status === 'needs_approval') return { label: 'Waiting for your yes', color: 'bg-warning' }
  if (r.status === 'skipped') return { label: 'Did not run', color: 'bg-muted-foreground/40' }
  if (r.status === 'failed') return r.error === 'Stopped' ? { label: 'Stopped by you', color: 'bg-muted-foreground/40' } : { label: 'Failed', color: 'bg-destructive' }
  return { label: 'Done', color: 'bg-success' }
}
/** What went wrong. One that found no AI says so, and not what to do about it: by now there may be one. */
export const troubleOf = (r: AiRunView) => (r.status === 'skipped' && r.error === needText('ai') ? 'No AI was connected then' : r.error)
export const StateDot = ({ run, className }: { run: AiRunView; className?: string }) => <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', runState(run).color, className)} />
/** On a plan of your own nothing is billed, so it says what the use would have cost. */
export const cost = (r: AiRunView) => (r.costUsd ? usd(r.costUsd) : r.valueUsd ? `In your plan, worth ${usd(r.valueUsd)}` : r.inputTokens ? 'In your plan' : '')

/** Everything one run did, in order, while it happens and afterwards. */
export function RunSteps({ run }: { run: AiRunView }) {
  return (
    <div className="space-y-2">
      {run.steps.map((s, i) => s.type === 'text' ? <Markdown key={i} text={s.text} className="py-0.5 text-muted-foreground" />
        : s.status === 'waiting' && s.approvalId ? <Pending key={s.approvalId} id={s.approvalId} /> : <Step key={i} step={s} open={hasDetails(s.name) && s.status !== 'failed'} />)}
      {run.status === 'running' && <Working text={run.steps.length ? 'Working' : 'Reading what is there'} />}
      {run.output && run.status !== 'running' && <div className="mt-3 rounded-lg bg-muted/60 px-3.5 py-3"><Markdown text={run.output} /></div>}
      {run.status !== 'running' && allSkipped(run.steps) && <Skipped />}
      {run.error && <p role="alert" className={cn('text-pretty', run.status === 'failed' && run.error !== 'Stopped' ? 'text-destructive' : 'text-muted-foreground')}>{run.error === 'Stopped' ? 'You stopped this run.' : troubleOf(run)}</p>}
    </div>
  )
}
function Pending({ id }: { id: string }) {
  const { data } = useApproval(id)
  return data ? <ApprovalCard approval={data} className="my-2" /> : <Skeleton className="h-28" />
}
export const StopRun = ({ id }: { id: string }) => <Button size="sm" variant="outline" onClick={() => api.post(`/ai/runs/${id}/stop`).catch(showError)}><Square className="size-3 fill-current" />Stop</Button>

export function RunSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  // Keeps the last one on screen while the sheet slides away.
  const [shown, setShown] = useState(id)
  if (id && id !== shown) setShown(id)
  const { data: run, error } = useRun(shown), { data: view } = useModels()
  const facts: [string, string][] = run ? ([['Model', answeredBy(view, run.model)], ['Took', run.finishedAt && run.status !== 'skipped' ? took(run.finishedAt - run.createdAt) : ''], ['Tokens read', run.inputTokens ? run.inputTokens.toLocaleString() : ''], ['Tokens written', run.outputTokens ? run.outputTokens.toLocaleString() : ''], ['Cost', cost(run)]] as [string, string][]).filter(([, v]) => v) : []
  return (
    <Sheet open={!!id} onOpenChange={o => { if (!o) onClose() }}>
      <SheetContent className="w-full gap-0 sm:max-w-lg">
        <SheetHeader className="border-b pr-12">
          <SheetTitle className="truncate">{run ? run.contactName ?? (run.title?.replace(/^Test: /, '') || run.agentName) : 'Run'}</SheetTitle>
          <SheetDescription asChild><div className="flex flex-wrap items-center gap-x-2">{run && <><StateDot run={run} /><span>{isTest(run) ? `Test, ${runState(run).label.toLowerCase()}` : runState(run).label}</span><span>·</span><span>{dateTime(run.createdAt)}</span></>}</div></SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          {error ? <p className="text-muted-foreground">{error.message}</p> : !run ? <div className="space-y-3"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-24" /><Skeleton className="h-6 w-1/2" /></div> : (
            <>
              {isTest(run) && <p className="rounded-md bg-muted px-3 py-2 text-[13px] text-muted-foreground">This was a test. Nothing was sent or changed.</p>}
              <RunSteps run={run} />
              {run.status === 'running' && <StopRun id={run.id} />}
              <Collapsible>
                <CollapsibleTrigger className="group flex items-center gap-1 rounded-md text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"><ChevronRight className="size-3.5 transition-transform group-data-[state=open]:rotate-90" />Why it started, tokens and cost</CollapsibleTrigger>
                <CollapsibleContent className="space-y-3 pt-3 text-[13px]">
                  {run.prompt && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{REASONS[run.prompt] ?? run.prompt}</p>}
                  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">{run.contactId && <><dt className="text-muted-foreground">Contact</dt><dd><ContactLink id={run.contactId} name={run.contactName} /></dd></>}{facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="tabular-nums">{v}</dd></div>)}</dl>
                </CollapsibleContent>
              </Collapsible>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
/** The reasons are written for Claude, so the ones that say "you" are turned around. */
const REASONS: Record<string, string> = { 'The owner started you by hand.': 'You started it by hand.', 'An automation started you.': 'An automation started it.', 'A workflow started you.': 'An automation started it.', 'It is time for your regular run.': 'It was time for its regular run.' }
const took = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} sec` : `${Math.round(ms / 60_000)} min`)
