import { Ellipsis, Power, Settings2, Trash2 } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import type { AgentView } from '@shared/ai'
import { useConfirm } from '@/components/app/confirm'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useNeed } from '@/features/needs/use-need'
import { agentWrites } from '@/features/workflows/data'
import { api } from '@/lib/api'
import { ago } from '@/lib/format'
import { putBack, queryClient } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { AgentNow, lookColor, moodOf } from './agent-face'
import { useFlip } from './agent-switch'
import { jobText, lastWords, stateOf } from './agent-text'

const STATES = {
  working: { label: 'Working now', title: 'It is busy right now', look: 'text-success' },
  on: { label: 'On', title: 'It works by itself', look: 'text-success' },
  off: { label: 'Off', title: 'It does nothing until you turn it on', look: 'text-muted-foreground' },
  rest: { label: 'Resting', title: 'It has used up its month, so it starts again next month', look: 'text-muted-foreground' },
  waits: { label: 'Waiting for AI', title: 'It starts once an AI is connected', look: 'text-warning' },
  manual: { label: 'When you ask', title: 'It works when you start it', look: 'text-muted-foreground' },
}
export function StateWord({ agent, className }: { agent: AgentView; className?: string }) {
  const { missing } = useNeed('ai'), state = stateOf(agent), { label, title, look } = STATES[agent.working ? 'working' : state === 'on' && missing ? 'waits' : state ?? 'manual']
  return <span title={title} className={cn('shrink-0 text-[13px] font-medium', look, className)}>{label}</span>
}
/** What there is to count: messages for an agent that writes to people, else how often it worked. */
const countsReplies = (a: AgentView) => agentWrites(a) || a.last30.replies > 0

/** One line for the last 30 days. The numbers are next to it, so it has none of its own. */
function Spark({ agent: a, className }: { agent: AgentView; className?: string }) {
  const replies = countsReplies(a), days = replies ? a.last30.repliesByDay : a.last30.runsByDay, top = Math.max(4, ...days) * 1.1
  return (
    <svg role="img" aria-label={`${replies ? 'Replies' : 'Runs'} per day over the last 30 days, ${days.reduce((n, d) => n + d, 0)} in all`} viewBox="0 0 100 40" preserveAspectRatio="none" className={cn('block w-full', className)}>
      <line x1="0" x2="100" y1="39" y2="39" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" className="stroke-foreground/15" />
      {days.some(Boolean) && <polyline points={days.map((n, i) => `${(i / (days.length - 1)) * 100},${39 - (n / top) * 38}`).join(' ')} fill="none" strokeWidth="1.75" strokeLinejoin="round" vectorEffect="non-scaling-stroke" style={{ stroke: moodOf(a) === 'asleep' ? 'color-mix(in oklab, var(--muted-foreground) 60%, var(--card))' : lookColor(a.look.color) }} />}
    </svg>
  )
}
function Counts({ agent: { last30: n, ...a } }: { agent: AgentView }) {
  const bold = (x: number) => <span className="font-semibold text-foreground tabular-nums">{x.toLocaleString()}</span>
  return countsReplies({ ...a, last30: n }) ? (n.replies ? <>{bold(n.replies)} {n.replies === 1 ? 'reply' : 'replies'} to {bold(n.conversations)} {n.conversations === 1 ? 'person' : 'people'}</> : 'No replies yet') : n.runs ? <>Worked {bold(n.runs)} {n.runs === 1 ? 'time' : 'times'}</> : 'Has not worked yet'
}

export const useDeleteAgent = () => {
  const confirm = useConfirm()
  return async (agent: AgentView): Promise<boolean> => {
    if (!await confirm({ title: `Delete ${agent.name}?`, description: 'What it did, what only it knew and anything still waiting for review go too. This cannot be undone.', action: 'Delete', destructive: true })) return false
    queryClient.setQueryData<AgentView[]>(['agents', 'list'], list => list?.filter(a => a.id !== agent.id))
    api.del(`/ai/agents/${agent.id}`).then(() => toast(`${agent.name} is deleted`), putBack('agents'))
    return true
  }
}
function CardMenu({ agent }: { agent: AgentView }) {
  const flip = useFlip(), remove = useDeleteAgent(), navigate = useNavigate()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-xs" aria-label={`More for ${agent.name}`} className="relative z-10 text-muted-foreground"><Ellipsis /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {agent.trigger.type !== 'manual' && <DropdownMenuItem onSelect={() => void flip(agent, !agent.enabled)}><Power />{agent.enabled ? 'Turn off' : 'Turn on'}</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => void navigate(`/agents/${agent.id}?tab=setup`)}><Settings2 />Change its setup</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => void remove(agent)}><Trash2 />Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
const ForReview = ({ agent, className }: { agent: AgentView; className?: string }) => agent.pendingApprovals > 0 && <Link to="/review" className={cn('relative z-10 inline-flex h-6 shrink-0 items-center rounded-md bg-brand-soft px-2 text-[13px] font-medium text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring', className)}>{agent.pendingApprovals} for review</Link>
/** The whole card opens the agent. What has its own click lies above it. */
const OPENS = 'truncate font-semibold outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50'

/** The robot and what it has to say about the last thing it did. */
export function AgentCard({ agent: a }: { agent: AgentView }) {
  const { missing } = useNeed('ai'), said = lastWords(a, missing), job = jobText(a)
  return (
    <li className="@container relative flex min-w-0 flex-col rounded-xl border bg-card p-4 transition-colors hover:border-foreground/25">
      <div className="flex min-h-23 items-center gap-4">
        <AgentNow agent={a} className="size-20" />
        <div className="relative min-w-0 flex-1 rounded-lg bg-muted px-3 py-2 before:absolute before:top-1/2 before:-left-1.5 before:-translate-y-1/2 before:border-y-6 before:border-r-6 before:border-y-transparent before:border-r-muted">
          <p title={said.note && said.text} className={cn('line-clamp-3 text-[13px] text-pretty [overflow-wrap:anywhere]', !a.latest && !a.working && 'text-muted-foreground')}>{said.text}</p>
          {said.note && <p className="mt-0.5 truncate text-xs text-muted-foreground">{said.note}</p>}
        </div>
      </div>
      <div className="mt-3 flex min-w-0 items-center gap-2"><h2 className="flex min-w-0 flex-1" title={a.name}><Link to={`/agents/${a.id}`} className={cn(OPENS, 'text-[15px]')}>{a.name}</Link></h2><StateWord agent={a} /><CardMenu agent={a} /></div>
      <p title={job} className="mt-0.5 line-clamp-2 min-h-10 text-[13px] text-pretty text-muted-foreground">{job}</p>
      <div className="mt-3 flex h-8 items-center justify-between gap-3">
        <p title="In the last 30 days" className="min-w-0 truncate text-[13px] text-muted-foreground"><Counts agent={a} /></p>
        <div className={cn('min-w-8 flex-1', a.pendingApprovals > 0 && '@max-[17rem]:hidden')}><Spark agent={a} className="h-8" /></div>
        <ForReview agent={a} />
      </div>
    </li>
  )
}
export function AgentRow({ agent: a }: { agent: AgentView }) {
  const job = jobText(a)
  return (
    <li className="relative flex items-center gap-3 px-3 py-2.5 first:rounded-t-lg last:rounded-b-lg hover:bg-muted/40">
      <AgentNow agent={a} className="size-11" />
      <div className="min-w-0 flex-1"><p className="flex min-w-0" title={a.name}><Link to={`/agents/${a.id}`} className={OPENS}>{a.name}</Link></p><p title={job} className="truncate text-[13px] text-muted-foreground">{job}</p></div>
      <ForReview agent={a} className="@max-lg:hidden" />
      <div className="w-28 shrink-0 @max-3xl:hidden"><Spark agent={a} className="h-8" /></div>
      <p className="w-36 shrink-0 text-right text-[13px] text-muted-foreground @max-3xl:hidden"><span className="block"><Counts agent={a} /></span>{a.latest && ago(a.latest.at)}</p>
      <span className="flex w-24 shrink-0 justify-end @max-lg:w-auto"><StateWord agent={a} /></span>
      <CardMenu agent={a} />
    </li>
  )
}
export const CARDS = 'grid gap-4 @lg:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4'
