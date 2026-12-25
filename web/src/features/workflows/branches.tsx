import { ArrowDown, ArrowUp, ChevronRight, Plus, TriangleAlert, X } from 'lucide-react'
import { toast } from 'sonner'
import type { WorkflowBranch, WorkflowStep } from '@shared/types'
import { branchId, byResult, resultsOf, stepDef } from '@shared/workflows'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useBuilder } from './context'
import { filterText } from './describe'
import { stepName, updateStep } from './graph'
import { Conditions, ResultSelect } from './inputs'

const MAX = 20
const evenly = (branches: WorkflowBranch[]) => { const each = Math.floor(100 / branches.length); return branches.map((b, i) => ({ ...b, percent: i ? each : 100 - each * (branches.length - 1) })) }

/** The paths out of a step: add, rename, reorder, remove, and say who goes where. */
export function BranchEditor({ step }: { step: WorkflowStep }) {
  const b = useBuilder(), kind = stepDef(step.type)!.branching!, all = step.branches ?? []
  if (kind === 'fixed') return null
  const percent = kind === 'percent', paths = percent ? all : all.slice(0, -1), rest = percent ? null : all.at(-1)!
  const total = all.reduce((n, x) => n + (x.percent ?? 0), 0)
  const save = (next: WorkflowBranch[], key?: string) => b.draft.edit(g => updateStep(g, step.id, s => ({ ...s, branches: rest ? [...next, s.branches!.at(-1)!] : next })), key && `${step.id}.${key}`)
  const patch = (id: string, change: Partial<WorkflowBranch>, key: string) => save(paths.map(p => (p.id === id ? { ...p, ...change } : p)), `${id}.${key}`)
  const add = () => {
    const made: WorkflowBranch = { id: branchId(), name: percent ? `Path ${String.fromCharCode(65 + paths.length)}` : `Path ${paths.length + 1}`, steps: [], ...(kind === 'results' ? { filters: byResult([]) } : kind === 'filters' ? { filters: { match: 'all', conditions: [] } } : kind === 'described' ? { description: '' } : {}) }
    save(percent ? evenly([...paths, made]) : [...paths, made])
    if (!percent) b.select(step.id, made.id)
  }
  const remove = (path: WorkflowBranch) => {
    const before = step
    const next = paths.filter(p => p.id !== path.id)
    save(percent ? evenly(next) : next)
    if (path.steps.length) toast(`Removed "${path.name}" and the ${plural(path.steps.length, 'step')} in it`, { action: { label: 'Undo', onClick: () => b.draft.edit(g => updateStep(g, step.id, () => before)) } })
  }
  const move = (i: number, by: number) => save(paths.with(i, paths[i + by]).with(i + by, paths[i]))
  const opened = b.branch && paths.some(p => p.id === b.branch) ? b.branch : paths.length === 1 ? paths[0].id : null

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between"><Label>Paths</Label>{percent && total !== 100 ? <button type="button" className="text-xs text-warning underline-offset-4 hover:underline" onClick={() => save(evenly(paths))}>Adds up to {total}%. Split evenly</button> : kind === 'filters' && paths.length > 1 && <span className="text-xs text-muted-foreground">Checked from the top, first match wins</span>}</div>
      <div className="divide-y rounded-lg border">
        {paths.map((p, i) => {
          const open = opened === p.id, about = kind === 'results' ? resultsOf(p).map(id => b.names.of('call_result', id) ?? 'A removed result').join(', ') : kind === 'filters' ? filterText(p.filters, b.names) : p.description
          const toggle = () => b.select(step.id, open ? null : p.id)
          const buttons = (
            <span className="flex shrink-0">
              {open && !percent && paths.length > 1 && <><Button variant="ghost" size="icon-xs" aria-label={`Move ${p.name} up`} disabled={!i} className="text-muted-foreground" onClick={() => move(i, -1)}><ArrowUp /></Button><Button variant="ghost" size="icon-xs" aria-label={`Move ${p.name} down`} disabled={i === paths.length - 1} className="text-muted-foreground" onClick={() => move(i, 1)}><ArrowDown /></Button></>}
              {paths.length > (percent ? 2 : 1) && <Button variant="ghost" size="icon-xs" aria-label={`Remove ${p.name}`} className="text-muted-foreground" onClick={() => remove(p)}><X /></Button>}
            </span>
          )
          if (percent) return (
            <div key={p.id} className="flex items-center gap-1.5 p-1.5">
              <Input aria-label="Path name" className="h-8 min-w-0 flex-1" value={p.name} onChange={e => patch(p.id, { name: e.target.value }, 'name')} />
              <Input aria-label={`Percent for ${p.name}`} type="number" min={0} max={100} className="h-8 w-16" value={p.percent ?? ''} onChange={e => patch(p.id, { percent: Math.max(0, Math.min(100, Math.round(Number(e.target.value)))) }, 'percent')} /><span className="text-[13px] text-muted-foreground">%</span>
              {buttons}
            </div>
          )
          return (
            <div key={p.id}>
              <div className="flex items-center gap-1 p-1.5">
                <button type="button" aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} ${p.name}`} onClick={toggle} className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"><ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} /></button>
                {open ? <Input aria-label="Path name" className="h-7 min-w-0 flex-1" value={p.name} onChange={e => patch(p.id, { name: e.target.value }, 'name')} />
                  : <button type="button" onClick={toggle} className="min-w-0 flex-1 rounded-md px-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="block truncate text-[13px] font-medium">{p.name}</span>{about ? <span className="block truncate text-xs text-muted-foreground">{about}</span> : <span className="flex items-center gap-1 text-xs text-warning"><TriangleAlert className="size-3" />Say who goes here</span>}</button>}
                {buttons}
              </div>
              {open && (
                <div className="px-2 pb-2.5">
                  {kind === 'results' ? <ResultSelect aria-label={`Results for ${p.name}`} value={resultsOf(p)} onChange={ids => patch(p.id, { filters: byResult(ids) }, 'filters')} /> : kind === 'filters' ? <Conditions value={p.filters} at={{ stepId: step.id }} onChange={v => patch(p.id, { filters: v as WorkflowBranch['filters'] }, 'filters')} />
                    : <Textarea aria-label={`When to pick ${p.name}`} rows={2} placeholder="Pick this when they ask about price or want to book" value={p.description ?? ''} onChange={e => patch(p.id, { description: e.target.value }, 'description')} />}
                  {!about && <p className="mt-1 text-xs text-warning">Say who goes here</p>}
                </div>
              )}
            </div>
          )
        })}
        {rest && <div className="px-3 py-2"><p className="text-[13px] font-medium">{rest.name}</p><p className="text-xs text-muted-foreground">{kind === 'results' ? 'Every other result, and when nobody was called in time. After "No answer" it waits for the next try, unless a path is for that' : kind === 'filters' ? 'Everyone who fits none of the paths above' : 'When none of the paths above clearly fits'}</p></div>}
      </div>
      {all.length < MAX && <Button variant="outline" size="sm" className="text-muted-foreground" onClick={add}><Plus />Add a path<span className="sr-only"> to {stepName(step)}</span></Button>}
    </div>
  )
}
