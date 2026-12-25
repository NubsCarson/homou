import { Zap } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { EmptyState, Page } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Builder } from '@/features/workflows/builder'
import { useWorkflow } from '@/features/workflows/data'

const BACK = { to: '/workflows', label: 'Automations' }
export default function AutomationPage() {
  const { id = '' } = useParams()
  const { data, error, refetch } = useWorkflow(id)
  // It can be deleted in another tab while it is open here.
  const gone = (error as { code?: string } | null)?.code === 'not_found'
  if (data && !gone) return <Builder key={id} workflow={data} />
  if (!error) return <Page title={<Skeleton className="h-5 w-40" />} back={BACK} flush><div className="flex flex-col items-center gap-7 pt-16">{[0, 1, 2].map(i => <Skeleton key={i} className="h-14 w-60 rounded-xl" />)}</div></Page>
  return <Page title="Automation" back={BACK}><EmptyState icon={Zap} title={gone ? 'This automation is gone' : 'This automation did not load'} description={gone ? 'It was deleted, or the link is out of date.' : error.message}>{gone ? <Button variant="outline" asChild><Link to="/workflows">All automations</Link></Button> : <Button variant="outline" onClick={() => void refetch()}>Try again</Button>}</EmptyState></Page>
}
