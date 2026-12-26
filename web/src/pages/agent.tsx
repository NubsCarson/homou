import { Bot, Ellipsis, FlaskConical, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import type { AgentView } from '@shared/ai'
import { EmptyState, Page } from '@/components/app/page'
import { TabBar, TabButton } from '@/components/app/tab-bar'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { useDeleteAgent } from '@/features/ai/agent-card'
import { AgentHead } from '@/features/ai/agent-head'
import { AgentModelProblem } from '@/features/ai/agent-model'
import { AgentOverview } from '@/features/ai/agent-overview'
import { AgentSetup } from '@/features/ai/agent-setup'
import { AgentSwitch, useSaveAgent } from '@/features/ai/agent-switch'
import { AgentTry } from '@/features/ai/agent-try'
import { useAgent } from '@/features/ai/data'
import { RunSheet } from '@/features/ai/run-view'
import { useSearchParams } from '@/hooks/use-search-params'
import { useWide } from '@/hooks/use-wide'

export default function AgentPage() {
  const { id = '' } = useParams()
  const { data: agent, error, refetch } = useAgent(id)
  const [params, setParams] = useSearchParams()
  const setup = params.get('tab') === 'setup', days = [7, 90].find(d => d === Number(params.get('days'))) ?? 30
  const go = (patch: Record<string, string | null>) => setParams(old => { const next = new URLSearchParams(old); for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k); return next }, { replace: true })
  const save = useSaveAgent(), frame = useRef<HTMLDivElement>(null)
  // Beside the setup when there is room, so a change can be tried right away. Else behind the button at the top.
  const beside = useWide(frame, 1120) && setup, [trying, setTrying] = useState(false)
  const back = { to: '/agents', label: 'AI Agents' }, gone = (error as { code?: string } | null)?.code === 'not_found'
  if (error && (gone || !agent)) return <Page title="" back={back}><EmptyState icon={Bot} title={gone ? 'This agent no longer exists' : 'This agent did not load'} description={gone ? undefined : error.message}>{gone ? <Button variant="outline" asChild><Link to="/agents">See your agents</Link></Button> : <Button variant="outline" onClick={() => void refetch()}>Try again</Button>}</EmptyState></Page>
  return (
    <Page flush title={agent?.name ?? ''} back={back} actions={agent && <Actions agent={agent} onTry={beside ? null : () => setTrying(true)} />}>
      <div ref={frame} className="@container h-full overflow-y-auto">
        {agent && <AgentHead agent={agent} onLook={look => void save(id, { look })} />}
        {agent && !setup && <AgentModelProblem agent={agent} className="mx-4 mb-4 md:mx-6" />}
        <TabBar className="sticky top-0 z-20 bg-background">
          <TabButton active={!setup} onClick={() => go({ tab: null })}>Overview</TabButton>
          <TabButton active={setup} onClick={() => go({ tab: 'setup' })}>Setup</TabButton>
        </TabBar>
        {!agent ? <div className="space-y-6 p-6"><Skeleton className="h-9 w-1/3" /><Skeleton className="h-40" /><Skeleton className="h-60" /></div>
          : !setup ? <AgentOverview key={agent.id} agent={agent} days={days} onDays={d => go({ days: d === 30 ? null : String(d) })} onRun={run => go({ run })} /> : (
            <div className={beside ? 'grid grid-cols-[minmax(0,1fr)_23rem] @[100rem]:grid-cols-[2fr_1fr]' : undefined}>
              <AgentSetup key={agent.id} agent={agent} onChange={patch => save(id, patch)} section={params.get('section')} onSection={section => { go({ section, source: null, page: null }); frame.current?.scrollTo({ top: 0 }) }} />
              {beside && <aside aria-label="Try it" className="sticky top-10 h-[calc(100svh-6rem)] self-start overflow-y-auto border-l p-5"><AgentTry key={agent.id} agent={agent} /></aside>}
            </div>
          )}
      </div>
      {agent && (
        <Sheet open={trying && !beside} onOpenChange={setTrying}>
          <SheetContent className="w-full gap-0 sm:max-w-md"><SheetHeader className="sr-only"><SheetTitle>Try {agent.name}</SheetTitle><SheetDescription>Runs it on someone you choose, without sending anything.</SheetDescription></SheetHeader><div className="overflow-y-auto p-5"><AgentTry key={agent.id} agent={agent} /></div></SheetContent>
        </Sheet>
      )}
      <RunSheet id={params.get('run')} onClose={() => go({ run: null })} />
    </Page>
  )
}

function Actions({ agent, onTry }: { agent: AgentView; onTry: (() => void) | null }) {
  const remove = useDeleteAgent(), navigate = useNavigate()
  return (
    <>
      {agent.pendingApprovals > 0 && <Button size="sm" variant="ghost" className="text-brand max-sm:hidden" asChild><Link to="/review">{agent.pendingApprovals} for review</Link></Button>}
      {agent.trigger.type !== 'manual' && <span className="flex items-center gap-2 text-[13px] text-muted-foreground"><span className="max-sm:hidden">{agent.enabled ? 'On' : 'Off'}</span><AgentSwitch agent={agent} /></span>}
      {onTry && <Button size="sm" variant="outline" onClick={onTry}><FlaskConical />Try it</Button>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="More actions"><Ellipsis /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end"><DropdownMenuItem variant="destructive" onSelect={() => void remove(agent).then(yes => { if (yes) void navigate('/agents', { replace: true }) })}><Trash2 />Delete agent</DropdownMenuItem></DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
