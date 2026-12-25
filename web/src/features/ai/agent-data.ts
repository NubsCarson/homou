import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { AgentReport, AgentView } from '@shared/ai'
import { api, qs } from '@/lib/api'
import { putBack, queryClient } from '@/lib/queries'

export const useAgentReport = (id: string, days: number) => useQuery({ queryKey: ['agents', 'report', id, days], queryFn: () => api.get<AgentReport>(`/ai/agents/${id}/report${qs({ days })}`), placeholderData: prev => prev })
/** Lets an agent look at the people who came while no AI was connected, or takes them off its list. */
export function catchUp(agentId: string, look: boolean) {
  queryClient.setQueriesData<AgentView[] | AgentView>({ queryKey: ['agents'], predicate: q => ['list', 'one'].includes(String(q.queryKey[1])) }, old => (Array.isArray(old) ? old.map(a => (a.id === agentId ? { ...a, missed: [] } : a)) : old?.id === agentId ? { ...old, missed: [] } : old))
  api.post(`/ai/agents/${agentId}/missed`, { look }).then(() => toast(look ? 'It looks at them now, one after the other' : 'It leaves them to you'), putBack('agents'))
}
/** Takes something an agent left for you off the list, with a way back. */
export function markDone(agentId: string, runId: string) {
  queryClient.setQueriesData<AgentReport>({ queryKey: ['agents', 'report', agentId] }, r => r && { ...r, needsYou: r.needsYou.filter(h => h.runId !== runId) })
  const save = (done: boolean) => api.post(`/ai/runs/${runId}/done`, { done })
  save(true).then(() => toast('Marked as done', { action: { label: 'Undo', onClick: () => void save(false).catch(putBack('agents')) } }), putBack('agents'))
}
