import type { WorkflowStep } from '@shared/types'
import { cn } from '@/lib/utils'
import { AddButton, AddTrigger, BranchPill, PeopleCard, StepCard, TriggerCard } from './cards'
import { useBuilder } from './context'
import { endsHere, type Spot } from './graph'

/** The same steps as one simple list, a line each, with the paths indented. Phones always get this one. */
export function Outline({ people }: { people: boolean }) {
  const { graph } = useBuilder(), none = !graph.triggers.length
  return (
    <div className="h-full overflow-y-auto bg-muted/30 px-4 pt-6 pb-24">
      <div className="mx-auto max-w-xl">
        <div className="space-y-1.5">{(people || none) && <div className="h-10"><PeopleCard /></div>}{graph.triggers.map(t => <div key={t.id} className="h-10"><TriggerCard trigger={t} /></div>)}</div>
        <div className="mt-1 flex justify-center"><AddTrigger none={none} inList /></div>
        {graph.steps.length ? <List steps={graph.steps} parent={null} branch={null} /> : <div className="mt-3 h-11"><AddButton id="add" first spot={{ parent: null, branch: null, index: 0 }} /></div>}
      </div>
    </div>
  )
}
function List({ steps, parent, branch }: { steps: WorkflowStep[] } & Pick<Spot, 'parent' | 'branch'>) {
  const add = (index: number, quiet: boolean) => <div className={cn('flex items-center', quiet ? 'h-3 pointer-coarse:h-8' : 'h-8')}><AddButton id={`${parent}:${branch}:${index}`} quiet={quiet} spot={{ parent, branch, index }} className="relative z-10" /></div>
  return (
    <div>
      {steps.map((s, i) => (
        <div key={s.id}>
          {add(i, true)}
          <div className="h-10"><StepCard step={s} /></div>
          {s.branches?.map(b => <div key={b.id} className="mt-2 ml-5 border-l pl-4"><div className="h-6"><BranchPill step={s} branch={b} /></div><List steps={b.steps} parent={s.id} branch={b.id} /></div>)}
        </div>
      ))}
      {!endsHere(steps) && add(steps.length, !!parent && steps.length > 0)}
    </div>
  )
}
