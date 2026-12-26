import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import type { AgentLook, AgentView } from '@shared/ai'
import type { Agent } from '@shared/types'
import { useConfirm } from '@/components/app/confirm'
import { Switch } from '@/components/ui/switch'
import { useSleepNote } from '@/features/needs/sleep'
import { useGo, useNeed } from '@/features/needs/use-need'
import { agentWrites, useNames, useWorkflows, writesToPeople } from '@/features/workflows/data'
import { api, showError } from '@/lib/api'
import { powers, startsText, toolNames } from './agent-text'
import { useTools } from './data'

export type AgentPatch = Partial<Pick<Agent, 'name' | 'description' | 'instructions' | 'model' | 'tools' | 'trigger' | 'maxSteps' | 'monthlyCapUsd' | 'enabled' | 'tone' | 'length' | 'shares' | 'scope' | 'handTo'>> & { look?: AgentLook }
/** Saves part of an agent, on screen first. */
export function useSaveAgent() {
  const qc = useQueryClient()
  return async (id: string, patch: AgentPatch) => {
    qc.setQueryData<AgentView>(['agents', 'one', id], a => a && { ...a, ...patch })
    qc.setQueryData<AgentView[]>(['agents', 'list'], list => list?.map(a => (a.id === id ? { ...a, ...patch } : a)))
    try { await api.patch(`/ai/agents/${id}`, patch); return true } catch (err) { showError(err); void qc.invalidateQueries({ queryKey: ['agents'] }); return false }
  }
}

/** Turns an agent on or off. Turning it on first says when it will run and what it may do without asking. */
export function useFlip() {
  const confirm = useConfirm(), save = useSaveAgent(), navigate = useNavigate()
  const ai = useNeed('agents'), texts = useNeed('texts'), email = useNeed('email'), go = useGo(), sleep = useSleepNote()
  const { data: tools } = useTools(), names = useNames(), { data: workflows } = useWorkflows()
  return async (agent: AgentView, on: boolean) => {
    if (!on) { if (await save(agent.id, { enabled: false })) toast(`${agent.name} is off`, { action: { label: 'Undo', onClick: () => void save(agent.id, { enabled: true }) } }); return }
    if (!agent.instructions.trim()) return void toast('Say what it should do first', { action: { label: 'Open', onClick: () => void navigate(`/agents/${agent.id}?tab=setup`) } })
    const { alone, asks } = powers(agent, tools ?? []), reach = alone.filter(t => t.risk === 'outbound'), rest = alone.filter(t => t.risk !== 'outbound')
    const { trigger } = agent, line = 'mt-3 block'
    const twice = trigger.type === 'event' && agentWrites(agent) ? workflows?.find(w => w.status === 'published' && w.draft.triggers.some(t => t.type === trigger.event || (t.type === 'automation_event' && `campaign_${t.config.what}` === trigger.event)) && writesToPeople(w.draft)) : null
    const cannot = [[texts, 'send_sms'], [email, 'send_email']] as const, off = cannot.flatMap(([need, tool]) => (need.missing && [...alone, ...asks].some(t => t.name === tool) ? [need.title] : []))
    const ok = await confirm({
      title: `Turn on ${agent.name}?`, action: 'Turn on',
      description: (
        <>
          <span className="block">From now on it works by itself: {startsText(agent, names).replace(/^./, c => c.toLowerCase())}.</span>
          {reach.length > 0 && <span className={`${line} font-medium text-warning`}>It reaches people without asking you: {toolNames(reach)}.</span>}
          {rest.length > 0 && <span className={line}>Does by itself: {toolNames(rest)}.</span>}
          {asks.length > 0 && <span className={line}>Asks you first: {toolNames(asks)}. Those wait under For review.</span>}
          {twice && <span className={`${line} text-warning`}>The automation "{twice.name}" starts then too and also writes to people. With both on, they may hear from you twice.</span>}
          {off.length > 0 && <span className={line}>{off.join('. ')}. Until then nobody really gets what it writes.</span>}
          {agent.waits && <span className={`${line} text-warning`}>{agent.why ?? `It needs ${ai.name}, and none is connected yet.`} It waits until then.</span>}
        </>
      ),
    })
    if (!ok || !await save(agent.id, { enabled: true })) return
    if (agent.waits) toast(`${agent.name} is on, and waits for AI`, { duration: 10_000, ...(!agent.why && { action: { label: ai.action, onClick: () => go('agents') } }) })
    else toast.success(`${agent.name} is on`, { description: sleep('automation') })
  }
}
export function AgentSwitch({ agent, size }: { agent: AgentView; size?: 'sm' }) {
  const flip = useFlip()
  return agent.trigger.type === 'manual' ? null : <Switch size={size} checked={agent.enabled} aria-label={`${agent.name} is ${agent.enabled ? 'on' : 'off'}`} onCheckedChange={v => void flip(agent, v)} />
}
