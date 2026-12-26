import { Copy, Ellipsis, Plus, Power, Search, Trash2, UserPlus, Zap } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { FIRST_ID } from '@shared/team'
import type { WorkflowStep } from '@shared/types'
import type { WorkflowSummary } from '@shared/views'
import { eachStep, stepDef } from '@shared/workflows'
import { useConfirm } from '@/components/app/confirm'
import { EmptyState, Page } from '@/components/app/page'
import { PersonAvatar } from '@/components/app/person'
import { SearchInput } from '@/components/app/search-input'
import { TabBar, TabButton } from '@/components/app/tab-bar'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { MailboxesTab } from '@/features/mailboxes/mailboxes-tab'
import { NeverEmail } from '@/features/mailboxes/never-email'
import { AllEmailStats } from '@/features/stats/all-email'
import { AddPeopleDialog } from '@/features/workflows/add-people'
import { copyWorkflow, deleteWorkflow, useNames, useWorkflows } from '@/features/workflows/data'
import { percent } from '@/features/workflows/email-text'
import { iconOf, stepIcon } from '@/features/workflows/icons'
import { CampaignBadge } from '@/features/workflows/parts'
import { isList, lineOf, stateOf } from '@/features/workflows/state'
import { useSwitch } from '@/features/workflows/turn-on'
import { useNow } from '@/hooks/use-now'
import { useSearchParams } from '@/hooks/use-search-params'
import { showError } from '@/lib/api'
import { useMailboxes, useTeam } from '@/lib/queries'
import { cn } from '@/lib/utils'

const TABS = [{ value: '', label: 'Automations' }, { value: 'email-stats', label: 'Email stats' }, { value: 'mailboxes', label: 'Mailboxes' }, { value: 'never-email', label: 'Never email' }]
export default function AutomationsPage() {
  const [params] = useSearchParams(), navigate = useNavigate(), tab = TABS.find(t => t.value === params.get('tab'))?.value ?? '', { data: all, error } = useWorkflows(), { data: mailboxes } = useMailboxes()
  if (params.get('new') === '1') return <Navigate to="/workflows/new" replace />
  return (
    <Page title="Automations" count={all?.length || undefined} flush actions={!tab && (all ? all.length > 0 : !error) && <Button size="sm" asChild><Link to="/workflows/new"><Plus /><span className="@max-[25rem]:sr-only">New automation</span></Link></Button>}>
      <div className="flex h-full flex-col">
        <TabBar aria-label="Automations">{TABS.map(t => <TabButton key={t.value} active={tab === t.value} count={t.value === 'mailboxes' ? mailboxes?.length : undefined} onClick={() => navigate(t.value ? `/workflows?tab=${t.value}` : '/workflows')}>{t.label}</TabButton>)}</TabBar>
        <div className="@container min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
          {!tab ? <List /> : tab === 'email-stats' ? <AllEmailStats /> : tab === 'never-email' ? <NeverEmail /> : <MailboxesTab />}
        </div>
      </div>
    </Page>
  )
}

const COLUMNS = 'grid grid-cols-[2rem_minmax(0,1fr)_2rem] items-center gap-x-4 px-4 @2xl:grid-cols-[2rem_minmax(0,1fr)_6rem_4.5rem_4.5rem_1.75rem] @4xl:grid-cols-[2rem_minmax(0,1fr)_9rem_6rem_4.5rem_4.5rem_1.75rem] @7xl:grid-cols-[2rem_4fr_2fr_repeat(3,1fr)_1.75rem]'
const SHOW = [{ value: '', label: 'All', fits: () => true }, { value: 'campaigns', label: 'Email campaigns', fits: (w: WorkflowSummary) => w.campaign }, { value: 'other', label: 'Everything else', fits: (w: WorkflowSummary) => !w.campaign }]
/** Whoever made it. A face only when that is somebody else. */
const maker = (w: WorkflowSummary) => w.memberId ?? FIRST_ID
const rate = (r: number | null) => (r == null ? '-' : percent(r, 1))
function List() {
  useNow()
  const [params, setParams] = useSearchParams(), [search, setText] = useState(params.get('q') ?? ''), show = SHOW.find(s => s.value === params.get('show')) ?? SHOW[0]
  const set = (patch: Record<string, string>) => setParams(prev => { const p = new URLSearchParams(prev); for (const [k, v] of Object.entries(patch)) if (v) p.set(k, v); else p.delete(k); return p }, { replace: true })
  const setSearch = (text: string) => { setText(text); set({ q: text }) }
  const { data, error, refetch } = useWorkflows(), names = useNames(), navigate = useNavigate(), confirm = useConfirm(), power = useSwitch()
  const [adding, setAdding] = useState<{ id: string; open: boolean } | null>(null), team = useTeam()

  // Switching one on or off changes it, and must not make it jump to the top while you look at it.
  const order = useRef<string[]>([])
  const all = useMemo(() => { if (!data) return undefined; const fresh = data.filter(w => !order.current.includes(w.id)).map(w => w.id); order.current = [...fresh, ...order.current]; return data.toSorted((a, b) => order.current.indexOf(a.id) - order.current.indexOf(b.id)) }, [data])
  const needle = search.trim().toLowerCase(), found = all?.filter(w => !needle || `${w.name} ${w.description ?? ''} ${lineOf(w, names).who}`.toLowerCase().includes(needle)), rows = found?.filter(show.fits)
  const toggle = (w: WorkflowSummary) => { const state = stateOf(w); if (state === 'on') power.pause(w); else if (state === 'paused') power.carryOn(w); else power.start(w) }
  const duplicate = (w: WorkflowSummary) => copyWorkflow(w.id).then(made => toast.success(`Made "${made.name}"`, { action: { label: 'Open', onClick: () => navigate(`/workflows/${made.id}`) } }), showError)
  const remove = async (w: WorkflowSummary) => { if (await confirm({ title: `Delete "${w.name}"?`, description: `${w.people.going ? 'The people in it are taken out, and its' : 'Its'} history goes too. This cannot be undone.`, action: 'Delete', destructive: true })) await deleteWorkflow(w.id) }

  if (error && !all) return <EmptyState icon={Zap} title="The automations did not load" description={error.message}><Button variant="outline" onClick={() => void refetch()}>Try again</Button></EmptyState>
  if (all && !all.length) return <EmptyState icon={Zap} title="Let the CRM do the follow-up" description="Email a list of people a little each day, or text new leads the moment they come in." className="py-20"><Button asChild><Link to="/workflows/new"><Plus />New automation</Link></Button></EmptyState>
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <SearchInput placeholder="Search" value={search} onChange={setSearch} />
        <div role="group" aria-label="Which automations" className="flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none]">
          {SHOW.map(s => <button key={s.value} type="button" aria-pressed={s === show} onClick={() => set({ show: s.value })} className={cn('h-7.5 shrink-0 rounded-md px-2.5 text-[13px] whitespace-nowrap text-muted-foreground tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring', s === show && 'bg-accent font-medium text-foreground')}>{s.label} {found?.filter(s.fits).length ?? '\u2007'}</button>)}
        </div>
      </div>
      {rows && !rows.length ? <EmptyState icon={Search} title={needle ? `Nothing matches "${search}"` : show.value === 'campaigns' ? 'No email campaigns yet' : 'Nothing else yet'} description={needle ? undefined : show.value === 'campaigns' ? 'An automation that emails a list of people shows up here.' : 'Automations that start by themselves show up here.'}>{needle ? <Button variant="outline" onClick={() => setSearch('')}>Clear search</Button> : <Button variant="outline" onClick={() => set({ show: '' })}>Show all</Button>}</EmptyState> : (
        <>
          <div aria-hidden className={cn(COLUMNS, 'pb-2 text-xs text-muted-foreground @max-2xl:hidden')}><span>On</span><span>Name</span><span className="@max-4xl:hidden">Steps</span><span className="text-right">People</span><span className="text-right">Opened</span><span className="text-right">Answered</span><span /></div>
          {!rows ? <Skeleton className="h-80 rounded-xl" /> : <ul className="divide-y overflow-hidden rounded-xl border">
            {rows.map(w => {
              const state = stateOf(w), to = `/workflows/${w.id}`, { people: p } = w, reached = (p.total - p.waiting).toLocaleString(), who = isList(w) && p.total ? `${reached} of ${p.total.toLocaleString()}` : p.total.toLocaleString(), line = lineOf(w, names)
              return (
                <li key={w.id} className={cn(COLUMNS, 'relative py-2.5 hover:bg-muted/40')}>
                  <Switch className="relative z-10" aria-label={`${w.name} is ${state === 'on' ? 'on' : state === 'paused' ? 'paused' : 'off'}`} checked={state === 'on'} disabled={power.busy === w.id} onCheckedChange={() => toggle(w)} />
                  <div className="min-w-0">
                    <p className="flex min-w-0 items-center gap-2"><Link to={to} className="truncate font-medium outline-none after:absolute after:inset-0 focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset">{w.name}</Link>{team.length > 0 && maker(w) !== team[0].id && <PersonAvatar id={maker(w)} alone />}{w.campaign && <span className="flex @max-md:hidden"><CampaignBadge /></span>}{w.hasUnpublishedChanges && state === 'on' && <span className="shrink-0 text-xs text-muted-foreground @max-md:hidden">Changes not live yet</span>}</p>
                    <p title={[line.who, line.now].filter(Boolean).join(' · ')} className="truncate text-[13px] text-muted-foreground">{line.who}{line.now && <> · <span className={cn(line.stuck && 'text-warning')}>{line.now}</span></>}</p>
                    {(p.total > 0 || w.failedRuns > 0) && <p className="text-[13px] text-muted-foreground tabular-nums @2xl:hidden">{[p.total > 0 && `${who} ${p.total === 1 ? 'person' : 'people'}`, w.answered != null && `${rate(w.answered)} answered`, w.failedRuns > 0 && `${w.failedRuns.toLocaleString()} failed`].filter(Boolean).join(', ')}</p>}
                  </div>
                  <Steps steps={w.draft.steps} />
                  <span className="text-right tabular-nums @max-2xl:hidden"><Link to={`${to}?tab=people`} aria-label={`${who} ${p.total === 1 ? 'person' : 'people'}`} className={cn('relative rounded outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring', !p.total && 'text-muted-foreground')}>{who}</Link>{w.failedRuns > 0 && <Link to={`${to}?tab=people&show=failed`} className="relative block text-xs text-destructive outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{w.failedRuns.toLocaleString()} failed</Link>}</span>
                  <span className={cn('text-right tabular-nums @max-2xl:hidden', w.opened == null && 'text-muted-foreground')}>{rate(w.opened)}</span>
                  <span className={cn('text-right tabular-nums @max-2xl:hidden', w.answered == null && 'text-muted-foreground')}>{rate(w.answered)}</span>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-xs" aria-label={`More for ${w.name}`} className="relative z-10 justify-self-end text-muted-foreground [&_svg]:size-4!"><Ellipsis /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setAdding({ id: w.id, open: true })}><UserPlus />Add people</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void duplicate(w)}><Copy />Duplicate</DropdownMenuItem>
                      {(state === 'on' || state === 'paused') && <DropdownMenuItem onSelect={() => power.turnOff(w)}><Power />Turn off</DropdownMenuItem>}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => void remove(w)}><Trash2 />Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              )
            })}
          </ul>}
        </>
      )}
      {adding && <AddPeopleDialog workflowId={adding.id} open={adding.open} onOpenChange={open => setAdding({ ...adding, open })} />}
      {power.dialog}
    </div>
  )
}
/** What it does at a glance: the first six steps. Waits are fainter. */
function Steps({ steps }: { steps: WorkflowStep[] }) {
  const all: WorkflowStep[] = []
  eachStep(steps, s => { if (!s.disabled) all.push(s) })
  return <span className="flex items-center gap-2 @max-4xl:hidden" role="img" aria-label={all.map(s => stepDef(s.type)?.label ?? s.type).join(', ') || 'No steps yet'}>{all.slice(0, 6).map(s => { const Icon = iconOf(stepIcon(s)); return <Icon key={s.id} aria-hidden className={cn('size-4 shrink-0', s.type === 'wait' ? 'text-muted-foreground/60' : 'text-foreground/70')} /> })}{all.length > 6 && <span className="text-xs text-muted-foreground">+{all.length - 6}</span>}</span>
}
