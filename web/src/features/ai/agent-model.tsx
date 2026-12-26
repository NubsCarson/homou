import { CircleAlert } from 'lucide-react'
import { COMPANY, type ModelId } from '@shared/models'
import type { AgentView } from '@shared/ai'
import { UseInstead } from '@/features/models/instead'
import { resolve, useModels } from '@/features/models/data'
import { dateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useMe } from '@/lib/queries'
import { useSaveAgent } from './agent-switch'
import { useOwnsAi } from './data'

/** Why this agent cannot work with the model it was given, with the click that gives it another one. It never changes by itself, because an agent writes to people. */
export function AgentModelProblem({ agent, className }: { agent: AgentView; className?: string }) {
  const { data: view } = useModels(), save = useSaveAgent(), now = resolve(view, agent.model), problem = now.state?.problem, me = useMe(), owner = useOwnsAi()
  // What works for whoever looks says nothing about an agent somebody else made. The server does, on its overview.
  if (!owner && agent.memberId !== me?.id) return null
  if (!view || !now.company || (!now.gone && !problem)) return null
  const { name } = COMPANY[now.company]
  const why = now.gone ? (now.state?.connected ? `${now.name} is not offered any more.` : `${name} is not connected any more.`) : problem!.message
  return (
    <div role="alert" className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3.5 py-2.5 text-[13px]', className)}>
      <p className="flex min-w-52 flex-1 items-start gap-2 text-pretty"><CircleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" /><span>{why} {now.gone ? `${agent.name} cannot work until you choose another model.` : problem!.until ? `${agent.name} carries on ${dateTime(problem!.until).replace(/^To/, 'to')}.` : `Until that is solved, ${agent.name} cannot work.`}</span></p>
      <UseInstead code="ai_limit" data={{ company: now.company, model: now.id }} onSwitch={(model: ModelId) => void save(agent.id, { model })} />
    </div>
  )
}
