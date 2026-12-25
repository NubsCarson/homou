import { useConfirm } from '@/components/app/confirm'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { AgentView } from '@shared/ai'
import { useKnowledge } from '@/features/knowledge/data'
import { cn } from '@/lib/utils'
import { agentWrites } from '@/features/workflows/data'
import type { AgentPatch } from './agent-switch'
import { SENDS, sendsAlone, setAlone } from './agent-text'

/** Asks for a clear yes before messages go out unseen, and says more when the agent can read code. */
export function useAskAlone(agent: AgentView) {
  const confirm = useConfirm(), { mine, company } = useKnowledge(agent.id)
  const code = [...mine ?? [], ...company ?? []].filter(k => k.kind === 'repo' && k.enabled)
  return () => confirm({
    title: `Let ${agent.name} send by itself?`, action: 'Let it send',
    description: (
      <>
        <span className="block">Its messages go out without your yes, to everyone it works on. It still asks before it writes to someone whose AI replies are off, and after 10 messages to the same person in a day.</span>
        {code.length > 0 && <span className="mt-3 block font-medium text-warning">It can read the code in {code.map(k => k.title).join(', ')}, so something from inside it could end up in a message that nobody checked.</span>}
      </>
    ),
  })
}

/** The one switch that decides whether an agent answers people by itself. */
export function Autopilot({ agent, onChange }: { agent: AgentView; onChange: (patch: AgentPatch) => unknown }) {
  const ask = useAskAlone(agent), alone = sendsAlone(agent), on = agentWrites(agent)
  const all = on && agent.tools.every(t => !(SENDS as readonly string[]).includes(t.name) || t.mode !== 'ask'), some = alone.length > 0
  const flip = async (yes: boolean) => { if (!yes || await ask()) onChange({ tools: setAlone(agent.tools, yes) }) }
  const allow = () => onChange({ tools: [...agent.tools.filter(t => !(SENDS as readonly string[]).includes(t.name)), ...SENDS.map(name => ({ name, mode: 'ask' as const }))] })
  return (
    <section aria-label="Replies by itself" className={cn('flex items-center gap-4 rounded-lg border px-4 py-3', all && 'border-brand/40 bg-brand-soft/40')}>
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold">{on ? 'Replies by itself' : 'It does not write to anyone'}</h2>
        <p className="text-[13px] text-pretty text-muted-foreground">{!on ? 'It works quietly in the CRM. Let it write if it should answer people.' : all ? 'On. Its texts and emails go out without your yes.' : some ? `${alone[0] === 'send_sms' ? 'Texts go out by themselves. Emails wait' : 'Emails go out by themselves. Texts wait'} for your yes.` : 'Off. Every text and email waits for your yes.'}</p>
      </div>
      {on ? <Switch aria-label="Replies by itself" checked={all} onCheckedChange={v => void flip(v)} /> : <Button size="sm" variant="outline" onClick={allow}>Let it write</Button>}
    </section>
  )
}
