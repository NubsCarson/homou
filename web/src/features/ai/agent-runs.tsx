import { History } from 'lucide-react'
import { useState } from 'react'
import type { AiRunView } from '@shared/ai'
import { ContactAvatar } from '@/components/app/contact'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ago } from '@/lib/format'
import { isTest, runState, StateDot, troubleOf } from './run-view'
import { withoutMarks } from './agent-text'
import { READS, stepText, type ToolStep } from './steps'

const AT_ONCE = 12
/** What it did, newest first. Each one opens to every step it took. */
export function AgentRuns({ runs, none, onOpen }: { runs: AiRunView[] | undefined; none?: string; onOpen: (id: string) => void }) {
  const [shown, setShown] = useState(AT_ONCE)
  if (!runs) return <div className="space-y-2 p-4 pt-0">{[0, 1, 2].map(i => <Skeleton key={i} className="h-12" />)}</div>
  if (!runs.length) return <p className="px-4 pb-4 text-[13px] text-pretty text-muted-foreground">{none || 'It has not run yet. Everything it does is kept here with each step it took, so you can always see what it did and why.'}</p>
  return (
    <>
      <ul className="divide-y border-t">
        {runs.slice(0, shown).map(r => (
          <li key={r.id}>
            <button type="button" onClick={() => onOpen(r.id)} className="flex w-full items-start gap-3 px-4 py-2.5 text-left outline-none hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset">
              {r.contactName ? <ContactAvatar name={r.contactName} className="mt-0.5 size-7" /> : <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-muted"><History className="size-3.5 text-muted-foreground" /></span>}
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2"><span className="truncate font-medium">{r.contactName ?? 'Nobody in particular'}</span>{isTest(r) && <span className="shrink-0 rounded bg-muted px-1.5 text-xs text-muted-foreground">Test</span>}<span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums"><StateDot run={r} />{r.status === 'done' ? ago(r.createdAt) : runState(r).label}</span></span>
                <span className="line-clamp-2 text-[13px] text-pretty text-muted-foreground">{lineOf(r)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {runs.length > shown && <div className="border-t p-2"><Button size="sm" variant="ghost" className="w-full text-muted-foreground" onClick={() => setShown(n => n + 25)}>Show more</Button></div>}
    </>
  )
}
function lineOf(r: AiRunView) {
  if (r.error && r.error !== 'Stopped') return troubleOf(r)
  if (r.output) return withoutMarks(r.output)
  const acts = r.steps.filter((s): s is ToolStep => s.type === 'tool' && !READS.test(s.name) && s.status !== 'failed')
  return acts.length ? acts.map(stepText).join('. ') : r.status === 'running' ? 'Working on it' : 'Nothing to do'
}
