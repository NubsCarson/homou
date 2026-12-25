import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FlaskConical, Play } from 'lucide-react'
import { useState } from 'react'
import type { AgentView, AiRunView } from '@shared/ai'
import { useConfirm } from '@/components/app/confirm'
import { ContactPicker } from '@/components/app/contact'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { api } from '@/lib/api'
import { useContactSearch } from '@/lib/queries'
import { useNames } from '@/features/workflows/data'
import { powers, startsText, toolNames } from './agent-text'
import { useAiConnected, useRun, useTools } from './data'
import { AiNotice, asProblem, NOT_CONNECTED } from './notice'
import { RunSteps, StateDot, StopRun, isTest, runState } from './run-view'

/** Runs the agent on someone you choose. A test looks things up for real, and only says what it would do. */
export function AgentTry({ agent }: { agent: AgentView }) {
  const qc = useQueryClient(), confirm = useConfirm()
  const connected = useAiConnected()
  const { data: tools } = useTools(), names = useNames()
  const { data: people } = useContactSearch('')
  const [chosen, setChosen] = useState<string | null>()
  const [task, setTask] = useState('')
  const [runId, setRunId] = useState<string | null>(null)
  const needsPerson = agent.trigger.type === 'event', answers = agent.trigger.type === 'event' && agent.trigger.event === 'customer_replied'
  // Someone is already picked, so trying it out is one click.
  const contactId = chosen === undefined ? (needsPerson ? people?.rows[0]?.id ?? null : null) : chosen
  const { data: run } = useRun(runId)
  const start = useMutation({
    onError: () => {},
    mutationFn: async (test: boolean) => {
      if (connected === false) throw Object.assign(new Error(''), NOT_CONNECTED)
      // Without the event that normally starts it, an agent for missed appointments finds nothing to do.
      const said = [test && needsPerson && `This is a try-out. "${startsText(agent, names)}" is what normally starts you. Act as if that just happened to this contact, even though the CRM does not show it. ${!answers ? '' : task.trim() ? `They just wrote: "${task.trim()}" ` : 'Take their last message as one that nobody has answered yet. '}Nothing is really sent or changed now, so use your tools exactly as you would then.`, !(test && answers) && task.trim()].filter(Boolean).join('\n')
      return api.post<AiRunView>(`/ai/agents/${agent.id}/run`, { contactId, test, ...(said ? { task: said } : {}) })
    },
    onSuccess: r => { qc.setQueryData(['ai-runs', 'one', r.id], (old: AiRunView | undefined) => old ?? r); setRunId(r.id) },
  })
  const real = async () => {
    const reach = powers(agent, tools ?? []).alone.filter(t => t.risk === 'outbound')
    if (!reach.length || await confirm({ title: 'Run it for real?', action: 'Run it', description: `It may ${toolNames(reach)} without asking you first.` })) start.mutate(false)
  }
  const working = run?.status === 'running'
  const blocked = start.isPending || working || !agent.instructions.trim() || (needsPerson && !contactId)
  return (
    <div className="space-y-4">
      <div><h2 className="font-semibold">Try it</h2><p className="text-[13px] text-pretty text-muted-foreground">{answers ? 'A test acts as if this person just wrote what you type below, or their last message, and shows every step it would take.' : needsPerson ? 'A test acts as if it just happened to this person, and shows every step it would take.' : 'A test shows every step it would take.'} Nothing is sent or changed.</p></div>
      <div className="space-y-2">
        <ContactPicker value={contactId} onChange={id => setChosen(id)} allowCreate={false} placeholder={needsPerson ? 'Choose a contact' : 'Nobody in particular'} />
        <Input aria-label={answers ? 'What they write' : 'Something specific for this run'} placeholder={answers ? 'What do they ask? (optional)' : 'Anything specific this time? (optional)'} value={task} onChange={e => setTask(e.target.value)} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={blocked} onClick={() => start.mutate(true)}>{start.isPending ? <Spinner /> : <FlaskConical />}Test</Button>
        <Button size="sm" variant="ghost" disabled={blocked} onClick={() => void real()}><Play />Run for real</Button>
      </div>
      {!agent.instructions.trim() && <p className="text-[13px] text-muted-foreground">Say what it should do first.</p>}
      {start.isError && <AiNotice problem={asProblem(start.error)} use="run agents" onRetry={() => start.mutate(start.variables ?? true)} className="rounded-lg border p-3" />}
      {runId && (run ? (
        <section aria-label="What it did" className="space-y-3 border-t pt-4">
          <div className="flex items-center gap-2 text-[13px] text-muted-foreground"><StateDot run={run} />{isTest(run) ? `Test${run.contactName ? ` on ${run.contactName}` : ''}` : `Run${run.contactName ? ` for ${run.contactName}` : ''}`}, {runState(run).label.toLowerCase()}{working && <span className="ml-auto"><StopRun id={run.id} /></span>}</div>
          <RunSteps run={run} />
        </section>
      ) : <Skeleton className="h-24" />)}
    </div>
  )
}
