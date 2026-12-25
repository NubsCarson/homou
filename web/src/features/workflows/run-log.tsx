import { Check, CircleStop, Clock, RotateCcw, SkipForward, TriangleAlert, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { WorkflowLog } from '@shared/types'
import type { WorkflowRunView } from '@shared/views'
import { ContactLink } from '@/components/app/contact'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { api, showError } from '@/lib/api'
import { dateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useBuilder } from './context'
import { useRun } from './data'
import { titleOf } from './describe'
import { stepDef } from '@shared/workflows'
import { iconOf } from './icons'

const LOOK = { done: { icon: Check, className: 'text-success' }, waiting: { icon: Clock, className: 'text-brand' }, skipped: { icon: SkipForward, className: 'text-muted-foreground' }, failed: { icon: X, className: 'text-destructive' } }
const LONG = 280, PLAYED = / \(practice, not really sent\)$/
function LogRow({ log: l, name, onStep, times }: { log: WorkflowLog; name: string; onStep?: (stepId: string) => void; times?: boolean }) {
  const [open, setOpen] = useState(false), look = LOOK[l.status], Icon = iconOf(stepDef(l.type)?.icon), said = l.detail ?? '', played = PLAYED.test(said), detail = said.replace(PLAYED, ''), long = detail.length > LONG
  return (
    <li className="relative flex gap-3 pb-4 last:pb-0 before:absolute before:top-7 before:bottom-0 before:left-3 before:w-px before:bg-border last:before:hidden">
      <span className="relative grid size-6 shrink-0 place-items-center rounded-md bg-muted"><Icon className="size-3.5 text-foreground/80" /><span className="absolute -right-1 -bottom-1 grid size-3.5 place-items-center rounded-full bg-background"><look.icon className={cn('size-3', look.className)} strokeWidth={2.75} aria-label={l.status} /></span></span>
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="flex items-baseline gap-2">{onStep ? <button type="button" onClick={() => onStep(l.stepId)} className="min-w-0 truncate rounded text-left text-[13px] font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{name}</button> : <span className="min-w-0 truncate text-[13px] font-medium">{name}</span>}{played && <span className="shrink-0 rounded-md bg-muted px-1.5 text-xs leading-5 text-muted-foreground">Practice, not sent</span>}{times && <time className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{dateTime(l.createdAt)}</time>}</div>
        <p className={cn('mt-0.5 text-[13px] wrap-anywhere whitespace-pre-wrap text-muted-foreground', l.status === 'failed' && 'text-destructive')}>{long && !open ? `${detail.slice(0, LONG).trimEnd()}... ` : detail}{long && <button type="button" className="text-brand hover:underline" onClick={() => setOpen(!open)}>{open ? ' Show less' : 'Show all'}</button>}</p>
      </div>
    </li>
  )
}
/** `nameOf`: what the step is called on its card, as long as it is still there. */
export function LogList({ logs, nameOf, onStep, times }: { logs: WorkflowLog[]; nameOf?: (stepId: string) => string | undefined; onStep?: (stepId: string) => void; times?: boolean }) {
  // "Waiting for its turn" is only news until the step was done.
  const shown = logs.filter((l, i) => l.status !== 'waiting' || !logs.slice(i + 1).some(x => x.stepId === l.stepId))
  return <ol>{shown.map(l => <LogRow key={l.id} log={l} name={nameOf?.(l.stepId) ?? l.name} onStep={onStep} times={times} />)}</ol>
}

export const isGoing = (r: Pick<WorkflowRunView, 'status'>) => r.status === 'active' || r.status === 'waiting'
/** Where someone is in an automation, in a few words. */
export function RunState({ run: r, className, whole }: { run: WorkflowRunView; className?: string; whole?: boolean }) {
  const at = r.stepName ? `"${r.stepName}"` : 'the first step'
  const [dot, text] = r.status === 'waiting' ? ['bg-brand', `At ${at}${r.resumeAt ? `, until ${dateTime(r.resumeAt).replace(/^To/, 'to')}` : ''}`] : r.status === 'active' ? ['bg-brand animate-pulse', `Doing ${at}`]
    : r.status === 'failed' ? ['bg-destructive', `Failed at ${at}${r.reason ? `: ${r.reason}` : ''}`] : r.status === 'removed' ? ['bg-muted-foreground/40', `Stopped${r.reason ? `: ${r.reason.replace(/^./, c => c.toLowerCase())}` : ''}`] : ['bg-success', `Finished${r.reason ? `: ${r.reason.replace(/^./, c => c.toLowerCase())}` : ''}`]
  return <span className={cn('flex min-w-0 gap-2', className)}><span className={cn('mt-[0.55em] size-1.5 shrink-0 rounded-full', dot)} /><span className={cn(whole ? 'wrap-anywhere' : 'truncate', r.status === 'failed' && 'text-destructive')} title={text}>{text}</span></span>
}
export const stopRun = (id: string) => api.post(`/workflows/runs/${id}/stop`).catch(showError)
export const retryRun = (id: string) => api.post(`/workflows/runs/${id}/retry`).catch(showError)

/** Everything that happened to one person in an automation. */
export function RunSheet({ runId, onClose, onStep }: { runId: string | null; onClose: () => void; onStep?: (stepId: string) => void }) {
  // Keeps the content in place while the sheet slides out.
  const [last, setLast] = useState(runId)
  useEffect(() => { if (runId) setLast(runId) }, [runId])
  const { data: run, error } = useRun(runId ?? last), { graph, names } = useBuilder()
  return (
    <Sheet open={!!runId} onOpenChange={o => { if (!o) onClose() }}>
      <SheetContent className="w-full gap-0 sm:max-w-md" onOpenAutoFocus={e => e.preventDefault()}>
        {error ? <div className="p-5"><SheetTitle>This run is gone</SheetTitle><SheetDescription>The contact or the automation was deleted.</SheetDescription></div> : !run ? <div className="space-y-4 p-5"><SheetTitle className="sr-only">Run</SheetTitle><SheetDescription className="sr-only">Loading</SheetDescription><Skeleton className="h-6 w-1/2" /><Skeleton className="h-4 w-2/3" /><Skeleton className="h-32" /></div> : (
          <>
            <div className="shrink-0 space-y-2.5 border-b p-4 pr-12">
              <SheetTitle className="text-base">{run.contactId ? <ContactLink id={run.contactId} name={run.contactName} /> : 'Ran without a contact'}</SheetTitle>
              <SheetDescription asChild><div className="space-y-1 text-[13px]"><RunState run={run} whole /><p>In <Link to={`/workflows/${run.workflowId}`} className="underline-offset-4 hover:underline">{run.workflowName}</Link> since {dateTime(run.createdAt).replace(/^(To|Ye)/, c => c.toLowerCase())}{run.trigger.type === 'manual' ? ', added by hand' : run.trigger.label ? `, started by "${run.trigger.label}"` : ''}</p></div></SheetDescription>
              {(isGoing(run) || run.status === 'failed') && <div>{isGoing(run) ? <Button variant="outline" size="sm" onClick={() => void stopRun(run.id)}><CircleStop />Stop for them</Button> : <Button variant="outline" size="sm" onClick={() => void retryRun(run.id)}><RotateCcw />Try that step again</Button>}</div>}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">{run.logs.length ? <LogList logs={run.logs} nameOf={id => titleOf(id, graph, names)} onStep={onStep} times /> : <p className="flex items-center gap-2 text-[13px] text-muted-foreground"><TriangleAlert className="size-3.5" />Nothing has happened yet.</p>}</div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
