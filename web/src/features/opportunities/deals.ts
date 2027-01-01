import { useQuery } from '@tanstack/react-query'
import { useMemo, useRef, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import type { ConditionGroup, OpportunityView, PipelineView } from '@shared/types'
import { deleteNow } from '@/features/deleted/data'
import { optimistic } from '@/features/tasks/optimistic'
import { api, qs } from '@/lib/api'
import { money, moneyShort } from '@/lib/format'
import { known, useAccount } from '@/lib/queries'

export type Status = OpportunityView['status']
export type StageView = PipelineView['stages'][number]
export const STATUSES: { value: Status; label: string; className: string }[] = [
  { value: 'open', label: 'Open', className: 'text-brand' },
  { value: 'won', label: 'Won', className: 'text-success' },
  { value: 'lost', label: 'Lost', className: 'text-destructive' },
  { value: 'abandoned', label: 'Abandoned', className: 'text-muted-foreground' },
]
export const statusOf = (value: Status) => STATUSES.find(s => s.value === value)!

const deals = optimistic<OpportunityView>('opportunities')
export const { patch: patchDeal } = deals
export const deleteDeal = (o: OpportunityView) => deleteNow([o.id], o.name, () => api.del(`/opportunities/${o.id}`))

export function useDeals(q: { pipelineId?: string; projectId?: string; segmentId?: string; status?: Status; filters?: ConditionGroup; who?: string }) {
  const query = useQuery({ queryKey: ['opportunities', 'list', q], queryFn: () => api.post<OpportunityView[]>('/opportunities/query', q), enabled: !!q.pipelineId, placeholderData: (prev, before) => ((before?.queryKey[2] as typeof q)?.pipelineId === q.pipelineId ? prev : undefined) })
  // An edit can take a deal out of the list before the server says so, for example marking it won.
  const rows = deals.useRows(query.data)
  // While the answer to a new question is on its way, the last one stays as it was.
  const asked = useRef(q)
  if (!query.isPlaceholderData) asked.current = q
  const { status, pipelineId } = asked.current
  return { ...query, rows: useMemo(() => rows?.filter(o => (!status || o.status === status) && o.pipelineId === pipelineId), [rows, status, pipelineId]) }
}
export function useDealsFor(links: { contactId?: string; companyId?: string }) {
  const query = useQuery({ queryKey: ['opportunities', 'for', links], queryFn: () => api.get<OpportunityView[]>(`/opportunities${qs(links)}`) })
  return { ...query, rows: deals.useRows(query.data) }
}
export function useDeal(id: string | null) {
  const query = useQuery({ queryKey: ['opportunities', 'one', id], queryFn: () => api.get<OpportunityView>(`/opportunities/${id}`), enabled: !!id, placeholderData: () => known<OpportunityView>('opportunities', id) })
  return { ...query, deal: deals.useRow(query.data) }
}

export function useMoney() {
  const currency = useAccount().data?.currency ?? 'USD'
  return useMemo(() => ({ full: (cents: number) => money(cents, currency), short: (cents: number) => (cents >= 10_000_000 ? moneyShort(cents, currency) : money(cents, currency)) }), [currency])
}

export const daysInStage = (o: OpportunityView) => Math.floor((Date.now() - o.stageChangedAt) / 86_400_000)
export const isStale = (o: OpportunityView, stage: StageView | undefined) => o.status === 'open' && !!stage?.staleDays && daysInStage(o) >= stage.staleDays

/** The deal that is about to be marked lost. One dialog for the whole CRM asks why, because a toast can still ask for it when the sheet is long closed. */
let losing: OpportunityView | null = null
const waiting = new Set<() => void>()
export const askLost = (o: OpportunityView | null) => { losing = o; for (const l of waiting) l() }
export const useLosing = () => useSyncExternalStore(l => { waiting.add(l); return () => { waiting.delete(l) } }, () => losing)
/** Every way to change a deal's status by hand. Lost asks why first. */
export const pickStatus = (o: OpportunityView, status: Status) => { if (status === 'lost') askLost(o); else if (status !== o.status) setDealStatus(o, status) }

/** Moves a deal to another stage or another spot, with Undo when the stage changed. `pipeline` is another one it goes to. */
export function moveDeal(o: OpportunityView, stage: StageView, position?: number, pipeline?: PipelineView) {
  const moved = stage.id !== o.stageId
  const place = { stageId: stage.id, ...(position === undefined ? {} : { position }) }
  void patchDeal(o.id, place, { ...place, ...(pipeline ? { pipelineId: pipeline.id, pipelineName: pipeline.name } : {}), stageName: stage.name, stageColor: stage.color, ...(moved ? { stageChangedAt: Date.now() } : {}) }).then(saved => {
    if (!saved || !moved) return
    const undo = { label: 'Undo', onClick: () => void patchDeal(o.id, { stageId: o.stageId, position: o.position }, { stageId: o.stageId, position: o.position, pipelineId: o.pipelineId, pipelineName: o.pipelineName, stageName: o.stageName, stageColor: o.stageColor, stageChangedAt: o.stageChangedAt }) }
    // A stage only says how likely a deal is. Home and Reports count it as won or lost by its status, so a stage where it is decided offers that too.
    const over = o.status !== 'open' ? null : stage.probability === 100 ? 'won' : stage.probability === 0 && stage.position > 0 ? 'lost' : null
    // Gone when the few seconds are over in which automations have not heard of it yet.
    toast(`Moved to ${pipeline ? `${pipeline.name}, ` : ''}${stage.name}`, over ? { description: 'It still counts as open.', duration: 6_000, cancel: undo, action: { label: `Mark ${over}`, onClick: () => pickStatus(o, over) } } : { action: undo })
  })
}
export function setDealStatus(o: OpportunityView, status: Status, lostReason: string | null = null) {
  void patchDeal(o.id, { status, lostReason }).then(saved => {
    if (saved) toast(`${o.name}: ${statusOf(status).label.toLowerCase()}`, { action: { label: 'Undo', onClick: () => void patchDeal(o.id, { status: o.status, lostReason: o.lostReason }) } })
  })
}
