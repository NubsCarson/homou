import { Building2, Check, ChevronsUpDown } from 'lucide-react'
import type { KnowledgeView } from '@shared/ai'
import { Button } from '@/components/ui/button'
import { Command, CommandGroup, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { AgentFace } from '@/features/ai/agent-face'
import { useAgents } from '@/features/ai/data'
import { cn } from '@/lib/utils'
import { patchSource, useCodeWarning } from './data'

export function usersText(agentIds: string[] | null, agents: { id: string; name: string }[] | undefined) {
  if (!agentIds) return 'Every agent'
  const names = agentIds.flatMap(id => agents?.find(a => a.id === id)?.name ?? [])
  return names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(' and ')
}
/** Who may use a source: the whole company, or the agents you choose. */
export function WhoUses({ source: k }: { source: KnowledgeView }) {
  const { data: agents } = useAgents(), sure = useCodeWarning()
  const save = async (agentIds: string[] | null) => {
    const more = agentIds ? agentIds.filter(id => !k.agentIds?.includes(id)) : null
    if (k.kind === 'repo' && k.agentIds && (more === null || more.length) && !await sure(more, k.title)) return
    void patchSource(k.id, { agentIds })
  }
  return (
    <div className="flex items-center gap-3">
      <span className="shrink-0 text-muted-foreground">Used by</span>
      <Popover>
        <PopoverTrigger asChild><Button variant="outline" size="sm" className="min-w-0 font-normal" aria-label="Who uses this"><span className="truncate">{usersText(k.agentIds, agents)}</span><ChevronsUpDown className="opacity-50" /></Button></PopoverTrigger>
        <PopoverContent className="w-72 p-0" align="start">
          <Command><CommandList>
            <CommandGroup><CommandItem value="everyone" onSelect={() => { if (k.agentIds) void save(null) }}><Building2 /><span className="flex-1">Every agent, Ask AI and replies</span><Check className={cn(k.agentIds && 'opacity-0')} /></CommandItem></CommandGroup>
            <CommandSeparator />
            <CommandGroup heading="Only these agents">
              {agents?.map(a => { const on = !!k.agentIds?.includes(a.id); return (
                <CommandItem key={a.id} value={a.id} disabled={on && k.agentIds?.length === 1} onSelect={() => void save(on ? k.agentIds!.filter(id => id !== a.id) : [...k.agentIds ?? [], a.id])}><AgentFace look={a.look} className="size-6" /><span className="min-w-0 flex-1 truncate">{a.name}</span><Check className={cn(!on && 'opacity-0')} /></CommandItem>
              ) })}
              {!agents?.length && <p className="px-2 py-1.5 text-[13px] text-muted-foreground">You have no agents yet.</p>}
            </CommandGroup>
          </CommandList></Command>
        </PopoverContent>
      </Popover>
    </div>
  )
}
