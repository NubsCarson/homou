import { KanbanSquare, Plus } from 'lucide-react'
import type { OpportunityView } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCompany } from '@/features/companies/data'
import { useMay } from '@/features/records/assign'
import { useSheet } from '@/features/records/sheets'
import { cn } from '@/lib/utils'
import { statusOf, useDealsFor, useMoney } from './deals'

/** The opportunities of one contact or company. Opens the same sheet as the board. */
export function OpportunityList({ contactId, companyId }: { contactId?: string; companyId?: string }) {
  const { rows, isPending } = useDealsFor({ contactId, companyId: contactId ? undefined : companyId })
  const { data: company } = useCompany(contactId ? null : companyId ?? null)
  const { open, add } = useSheet()
  const money = useMoney(), may = useMay()
  const sorted = rows?.toSorted((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || b.createdAt - a.createdAt)
  const row = (o: OpportunityView) => (
    <li key={o.id}>
      <button type="button" onClick={() => open('deal', o.id, sorted!.map(r => r.id))} className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <span className="size-2 shrink-0 rounded-full" style={{ background: o.stageColor }} />
        <span className="min-w-0 flex-1"><span className={cn('block truncate', o.status !== 'open' && 'text-muted-foreground')}>{o.name}</span><span className="block truncate text-xs text-muted-foreground">{o.status === 'open' ? o.stageName : <span className={statusOf(o.status).className}>{statusOf(o.status).label}</span>}{companyId && !contactId && o.contactName && ` · ${o.contactName}`}</span></span>
        {o.valueCents > 0 && <span className="text-[13px] tabular-nums">{money.full(o.valueCents)}</span>}
      </button>
    </li>
  )
  return (
    <div>
      {isPending ? <div className="space-y-2"><Skeleton className="h-10" /><Skeleton className="h-10" /></div> : sorted?.length ? <ul className="-mx-2">{sorted.map(row)}</ul> : (
        <p className="flex items-center gap-2 py-1 text-[13px] text-muted-foreground"><KanbanSquare className="size-4" />No opportunities yet</p>
      )}
      {may('write') && <Button variant="ghost" size="sm" className="mt-1 -ml-2 text-muted-foreground" onClick={() => add('deal', contactId ? { contactId } : { companyId, companyName: company?.name })}><Plus />Add opportunity</Button>}
    </div>
  )
}
