import { Building2, Ellipsis, Trash2 } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router'
import type { CompanyView } from '@shared/types'
import { EmptyState, Page } from '@/components/app/page'
import { TabBar, TabButton } from '@/components/app/tab-bar'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { CompanyDetails } from '@/features/companies/company-details'
import { CompanySections } from '@/features/companies/company-sections'
import { deleteCompany, useCompany } from '@/features/companies/data'
import { CompanyPeople } from '@/features/companies/people'
import { ActivityList } from '@/features/contacts/activity-list'
import { PanelSkeleton } from '@/features/contacts/contact-panel'
import { WasDeleted, wasDeleted } from '@/features/deleted/was-deleted'
import { useAssignKey, useGoneWords, useMay } from '@/features/records/assign'
import { useSearchParams } from '@/hooks/use-search-params'
import { cn } from '@/lib/utils'

type Tab = 'people' | 'activity' | 'details' | 'related'
const TABS: [Tab, string, string][] = [['people', 'People', ''], ['activity', 'Activity', ''], ['details', 'Details', '@3xl:hidden'], ['related', 'Related', '@5xl:hidden']]
const BACK = { to: '/companies', label: 'Companies' }

export default function CompanyPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { data: c, error, refetch } = useCompany(id), gone = useGoneWords()('company'), may = useMay()
  useAssignKey(() => `company:${id}`)
  if (error) return <Page title="" back={BACK}>{wasDeleted(error) ? <WasDeleted id={id} what="company"><Button asChild variant="ghost"><Link to="/companies">Back to companies</Link></Button></WasDeleted> : (error as { code?: string }).code === 'not_found' ? <EmptyState icon={Building2} title={gone.title} description={gone.description}><Button asChild variant="outline"><Link to="/companies">Back to companies</Link></Button></EmptyState> : <EmptyState icon={Building2} title="Could not load this company" description={error.message}><Button variant="outline" onClick={() => void refetch()}>Try again</Button></EmptyState>}</Page>
  return (
    <Page flush title={c?.name ?? ''} back={BACK} actions={c && may('delete') && (
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="More actions"><Ellipsis /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end"><DropdownMenuItem variant="destructive" onSelect={() => void deleteCompany(c).then(ok => { if (ok) navigate('/companies', { replace: true }) })}><Trash2 />Delete company</DropdownMenuItem></DropdownMenuContent>
      </DropdownMenu>
    )}>{c ? <Body key={c.id} company={c} /> : <PanelSkeleton className="max-w-80" />}</Page>
  )
}

function Body({ company: c }: { company: CompanyView }) {
  const [params, setParams] = useSearchParams()
  const tab = TABS.find(([t]) => t === params.get('tab'))?.[0] ?? 'people'
  const setTab = (t: Tab) => setParams(old => { const next = new URLSearchParams(old); if (t === 'people') next.delete('tab'); else next.set('tab', t); return next }, { replace: true })
  const beside = tab === 'details' ? 'hidden @3xl:block' : tab === 'related' ? 'hidden @5xl:block' : 'block'
  return (
    <div className="@container h-full">
      <div className="grid h-full grid-cols-1 grid-rows-[auto_minmax(0,1fr)] @3xl:grid-cols-[19rem_minmax(0,1fr)] @5xl:grid-cols-[19rem_minmax(0,1fr)_18.5rem]">
        <TabBar className="col-start-1 row-start-1 @3xl:col-start-2">
          {TABS.map(([t, label, hide]) => <TabButton key={t} active={t === tab} onClick={() => setTab(t)} className={hide}>{label}</TabButton>)}
        </TabBar>
        <aside aria-label="Details" className={cn('@container col-start-1 row-start-2 overflow-y-auto p-4 @3xl:row-span-2 @3xl:row-start-1 @3xl:block @3xl:border-r', tab === 'details' ? 'block' : 'hidden')}><CompanyDetails company={c} /></aside>
        <section className={cn('col-start-1 row-start-2 min-w-0 overflow-y-auto p-5 @3xl:col-start-2', beside)}>{tab === 'activity' ? <ActivityList companyId={c.id} /> : <CompanyPeople company={c} />}</section>
        <aside aria-label="Related" className={cn('col-start-1 row-start-2 overflow-y-auto @3xl:col-start-2 @5xl:col-start-3 @5xl:row-span-2 @5xl:row-start-1 @5xl:block @5xl:border-l', tab === 'related' ? 'block' : 'hidden')}>
          <CompanySections companyId={c.id} />
        </aside>
      </div>
    </div>
  )
}
