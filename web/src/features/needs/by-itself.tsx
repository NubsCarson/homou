import { Link } from 'react-router'
import { eachStep } from '@shared/workflows'
import { useAgents, useWorkflows } from '@/features/workflows/data'
import { cn } from '@/lib/utils'
import { useNeed } from './use-need'

const MOST = 4
/** What writes to people without asking. Connecting turns its practice into the real thing, so it is named before that. Nothing when nothing does. */
export function ByItself({ by, className }: { by: 'texts' | 'email'; className?: string }) {
  const { data: workflows = [] } = useWorkflows(), { data: agents = [] } = useAgents(), need = useNeed(by), tool = by === 'texts' ? 'send_sms' : 'send_email'
  const sends = (w: (typeof workflows)[number]) => { let found = false; eachStep(w.draft.steps, s => { if (!s.disabled && s.type === tool) found = true }); return found }
  const on = [
    ...workflows.filter(w => w.status === 'published' && !w.practice && !w.finishedAt && sends(w)).map(w => ({ to: `/workflows/${w.id}`, name: w.name })),
    ...agents.filter(a => a.enabled && a.trigger.type !== 'manual' && a.tools.some(t => t.name === tool && t.mode === 'auto')).map(a => ({ to: `/agents/${a.id}`, name: a.name })),
  ]
  if (!on.length || !need.state) return null
  const names = <>{on.slice(0, MOST).map((o, i) => <span key={o.to}>{i > 0 && ', '}<Link to={o.to} className="text-foreground underline-offset-4 hover:underline">{o.name}</Link></span>)}{on.length > MOST && ` and ${on.length - MOST} more`}</>
  return <p className={cn('text-[13px] text-pretty text-muted-foreground', className)}>{need.missing ? <>Already on: {names}. Once {need.name} is connected, what {on.length > 1 ? 'they write' : 'it writes'} by {on.length > 1 ? 'themselves' : 'itself'} goes to real people, so turn off what is not ready.</> : <>By {on.length > 1 ? 'themselves' : 'itself'}, {on.length > 1 ? 'these write' : 'this writes'} to people from here: {names}.</>}</p>
}
