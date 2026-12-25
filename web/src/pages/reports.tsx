import { ChartNoAxesColumn } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { EmptyState, Page } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { DashboardTabs } from '@/features/dashboards/dashboard-tabs'
import { DashboardView } from '@/features/dashboards/dashboard-view'
import { useDashboards } from '@/features/dashboards/data'
import { NewDashboard } from '@/features/dashboards/new-dashboard'
import { Overview } from '@/features/reports/overview'
import { useReportRange } from '@/features/reports/range'
import { RangePicker } from '@/features/reports/range-picker'
import { useSearchParams } from '@/hooks/use-search-params'

/** All reporting: the overview, and the pages you or AI made. They share this frame, so going from one to the next only swaps what is inside. */
export default function ReportsPage() {
  const { id = null } = useParams()
  const [params, setParams] = useSearchParams(), { data: dashboards, isPending } = useDashboards()
  const dashboard = dashboards?.find(d => d.id === id), range = useReportRange(dashboard?.range, !!id)
  const making = params.get('new') === '1', setMaking = (on: boolean) => setParams(p => { if (on) p.set('new', '1'); else p.delete('new'); return p }, { replace: true })
  const dates = new URLSearchParams([...params].filter(([k]) => ['range', 'from', 'to'].includes(k)))
  return (
    <Page title="Reports" flush actions={<RangePicker range={range} allTime={!!id} onPick={r => { if (r.includes('..')) { const [from, to] = r.split('..'); range.setCustom(from, to) } else range.choose(r) }} />}>
      <div data-report-page className="flex h-full min-h-0 flex-col">
        <DashboardTabs dashboards={dashboards ?? []} active={id} search={dates.size ? `?${dates}` : ''} onNew={() => setMaking(true)} />
        <div key={id} data-report-scroll className="min-h-0 flex-1 overflow-auto p-4 md:p-6">
          {!id ? <Overview range={range} /> : dashboard ? <DashboardView dashboard={dashboard} all={dashboards!} range={range} />
            : isPending ? <DashboardSkeleton /> : <EmptyState icon={ChartNoAxesColumn} title="This dashboard is gone" description="It was deleted, or the link is out of date."><Button asChild variant="outline"><Link to="/reports">Go to the overview</Link></Button></EmptyState>}
        </div>
      </div>
      <NewDashboard open={making} onClose={() => setMaking(false)} taken={dashboards?.map(d => d.name) ?? []} />
    </Page>
  )
}
const DashboardSkeleton = () => <div className="mx-auto max-w-7xl space-y-5"><Skeleton className="h-12 w-72" /><div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-28" />)}</div><div className="grid gap-4 lg:grid-cols-[2fr_1fr]"><Skeleton className="h-76" /><Skeleton className="h-76" /></div></div>
