import { useQuery } from '@tanstack/react-query'
import { ChartNoAxesColumn, Download } from 'lucide-react'
import Papa from 'papaparse'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { TEAMMATES } from '@shared/dashboard-templates'
import type { ConditionGroup, PipelineView } from '@shared/types'
import type { OverviewReport } from '@shared/views'
import { EmptyState } from '@/components/app/page'
import { usePeople } from '@/components/app/person'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { usePreview } from '@/features/dashboards/data'
import { saveWidget } from '@/features/dashboards/sheets'
import { WidgetBody } from '@/features/dashboards/widget-body'
import { useMay } from '@/features/records/assign'
import { api, qs } from '@/lib/api'
import { money, moneyShort, plural } from '@/lib/format'
import { useAccount, useMe, usePipelines } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { PracticeNote, RankedBars, ReportCard, Stat, Stats, TimeBars, type Change, type Column, type Sheet } from './parts'
import { addDay, buckets, perBucket, rangeText, startOfDayIn, type ReportRange as Range } from './range'

type Totals = OverviewReport['totals']
const ALL = 'all'

/** Sales, contacts, conversations and automation at a glance. The same for everyone, so there is always something to look at. */
export function Overview({ range, who }: { range: Range; /** Only what counts for this teammate. */ who?: string }) {
  const { pipelineId } = range, me = useMe()
  const { data: pipelines } = usePipelines()
  const { data, error, isPlaceholderData, refetch } = useQuery({
    queryKey: ['reports', 'overview', { range: range.range, today: range.today, pipelineId, who }], enabled: range.ready, placeholderData: old => old,
    queryFn: () => api.get<OverviewReport>(`/reports/overview${qs({ range: range.range, pipelineId, who })}`),
  })
  return (
    <div className={cn('space-y-6 transition-opacity', isPlaceholderData && 'opacity-60')} aria-busy={isPlaceholderData}>
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        <p className="mr-auto text-[13px] text-muted-foreground">{range.ready ? `${rangeText(range)}${me && me.sees !== 'all' ? '. Only people you see are counted' : ''}` : <Skeleton className="h-4 w-72" />}</p>
        {(pipelines?.length ?? 0) > 1 && (
          <Select value={pipelineId ?? ALL} onValueChange={v => range.setPipeline(v === ALL ? null : v)}>
            <SelectTrigger size="sm" aria-label="Pipeline" title="Only changes the sales numbers" className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All pipelines</SelectItem>{pipelines?.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
        {data && me?.rights.export && <ExportMenu data={data} range={range} pipelines={pipelines ?? []} />}
      </div>
      {error && !data ? <EmptyState icon={ChartNoAxesColumn} title="The report could not be loaded" description={error.message}><Button variant="outline" onClick={() => refetch()}>Try again</Button></EmptyState>
        : !data || !pipelines ? <ReportSkeleton /> : <Report data={data} range={range} pipelines={pipelines} who={who} />}
    </div>
  )
}

// ---- How numbers read ----

const percent = (n: number) => `${Math.round(n * 100)}%`
function waitText(minutes: number) {
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min`
  const hours = minutes / 60
  return hours < 36 ? `${hours < 10 ? Math.round(hours * 10) / 10 : Math.round(hours)} ${hours === 1 ? 'hour' : 'hours'}` : plural(Math.round(hours / 24), 'day')
}
const daysText = (n: number) => (n < 1 ? 'Under a day' : `${n < 10 ? Math.round(n * 10) / 10 : Math.round(n)} ${Math.round(n * 10) === 10 ? 'day' : 'days'}`)
/** How much more or less than before, in percent, or "6x" once percents get silly. Nothing to say when there was nothing before. */
function growth(now: number, before: number): Change {
  if (now === before || !before) return null
  return { text: now >= before * 4 ? `${Math.round(now / before)}x` : percent(Math.abs(now - before) / before), up: now > before, better: now > before }
}
function gap(now: number | null, before: number | null, text: (n: number) => string, lessIsBetter = false): Change {
  if (now == null || before == null || text(Math.abs(now - before)) === text(0) || now === before) return null
  return { text: text(Math.abs(now - before)), up: now > before, better: now > before !== lessIsBetter }
}

// ---- Links to the records behind a number ----

type Rules = ConditionGroup['conditions']
const filtered = (path: string, conditions: Rules, more: Record<string, string> = {}) => `${path}${qs({ ...more, filters: JSON.stringify({ match: 'all', conditions } satisfies ConditionGroup) })}`
function useLinks({ from, to, timezone, pipelineId }: Range, pipelines: PipelineView[], who?: string) {
  // No list can show "mine and nobody's" together with these conditions, so then there is nothing to open.
  const whose = (field: string): Rules => (!who ? [] : [who === 'none' ? { field, op: 'is_empty' } : { field, op: 'includes_any', value: [who] }]), listed = (path: string, conditions: Rules, more?: Record<string, string>) => (who === 'both' ? undefined : filtered(path, conditions, more))
  const inside = (field: string): Rules => [{ field, op: 'after', value: startOfDayIn(from, timezone) - 1 }, { field, op: 'before', value: startOfDayIn(addDay(to, 1), timezone) }]
  // The deals screen shows one pipeline at a time, so a number that covers several has nothing to open.
  const pipeline = pipelineId ?? (pipelines.length === 1 ? pipelines[0].id : undefined)
  return {
    contacts: (source?: string) => listed('/contacts', [...inside('contact.created_at'), ...whose('contact.assigned_id'), ...(source === undefined ? [] : [source === NO_SOURCE ? { field: 'contact.source', op: 'is_empty' as const } : { field: 'contact.source', op: 'is' as const, value: source }])]),
    closed: (status: 'won' | 'lost', reason?: string) => (pipeline ? listed('/opportunities', [...inside('opportunity.closed_at'), ...whose('opportunity.assigned_id'), ...(reason === undefined ? [] : [reason === NO_REASON ? { field: 'opportunity.lost_reason', op: 'is_empty' as const } : { field: 'opportunity.lost_reason', op: 'is' as const, value: reason }])], { status, pipeline }) : undefined),
    open: !pipeline ? undefined : who ? listed('/opportunities', whose('opportunity.assigned_id'), { pipeline }) : `/opportunities${qs({ pipeline })}`,
    stage: (stageId: string) => { const p = pipelines.find(x => x.stages.some(s => s.id === stageId)); return p && listed('/opportunities', [{ field: 'opportunity.stage_id', op: 'is', value: stageId }, ...whose('opportunity.assigned_id')], { pipeline: p.id }) },
  }
}
const NO_SOURCE = 'No source', NO_REASON = 'No reason given'

// ---- The same numbers as tables, for the screen and for spreadsheets ----

type Links = ReturnType<typeof useLinks>
const plain = (label: string, key: string): Column => ({ label, value: r => r[key] })
const cash = (label: string, key: string, currency: string): Column => ({ label, value: r => r[key] / 100, text: r => money(r[key], currency) })
/** Per bar on screen, per day in a spreadsheet. */
const overTime = (name: string, rows: any[], columns: Column[]): Sheet => ({ name, rows, columns: [{ label: 'When', value: r => r.title ?? r.day }, ...columns] })
const TEXTS = [plain('Received', 'smsIn'), plain('Sent', 'smsOut')], EMAILS = [plain('Received', 'emailIn'), plain('Sent', 'emailOut')], CALLS = [plain('Answered', 'answered'), plain('Missed', 'missed')]
const sourceSheet = (data: OverviewReport, currency: string, links?: Links): Sheet => ({ name: 'Where contacts come from', rows: data.sources, columns: [{ label: 'Source', value: r => r.source, link: r => (r.contacts ? links?.contacts(r.source) : undefined) }, plain('New contacts', 'contacts'), plain('Opportunities won', 'won'), cash('Won value', 'wonValueCents', currency)] })
const lostSheet = (data: OverviewReport, links?: Links): Sheet => ({ name: 'Why opportunities were lost', rows: data.lostReasons, columns: [{ label: 'Reason', value: r => r.reason, link: r => links?.closed('lost', r.reason) }, plain('Opportunities', 'count')] })
const stageSheet = (rows: OverviewReport['funnel'], currency: string, links?: Links, pipelineOf?: (stageId: string) => string): Sheet => ({
  name: 'Pipeline stages', rows, columns: [...(pipelineOf ? [{ label: 'Pipeline', value: (r: any) => pipelineOf(r.stageId) }] : []), { label: 'Stage', value: r => r.name, link: r => links?.stage(r.stageId) }, plain('New opportunities that got here', 'reached'), plain('Open here now', 'count'), cash('Value now', 'valueCents', currency)],
})
function summarySheet({ totals: t, previous: p, appointments: a, tasks, automations, messagesByDay, callsByDay }: OverviewReport, currency: string): Sheet {
  const sum = <T,>(rows: T[], pick: (r: T) => number) => rows.reduce((n, r) => n + pick(r), 0)
  const line = (what: string, now: number | null, before: number | null = null) => ({ what, now, before })
  const dollars = (n: number) => n / 100, pct = (n: number | null) => n == null ? null : Math.round(n * 1000) / 10, tenth = (n: number | null) => n == null ? null : Math.round(n * 10) / 10
  return {
    name: 'Summary', columns: [{ label: 'What', value: r => r.what }, plain('This period', 'now'), plain('Period before', 'before')],
    rows: [
      line(`Won value (${currency})`, dollars(t.wonValueCents), dollars(p.wonValueCents)), line('Opportunities won', t.wonDeals, p.wonDeals), line('Opportunities lost', t.lostDeals, p.lostDeals), line('Win rate (%)', pct(t.winRate), pct(p.winRate)), line('Average days to win', tenth(t.avgDaysToWin), tenth(p.avgDaysToWin)),
      line('New opportunities', t.newDeals, p.newDeals), line(`Open pipeline at the end (${currency})`, dollars(t.openValueCents), dollars(p.openValueCents)), line(`Forecast (${currency})`, dollars(t.forecastCents)), line('New contacts', t.newContacts, p.newContacts), line('Usual reply time (minutes)', tenth(t.replyMinutes), tenth(p.replyMinutes)),
      line('Texts received', sum(messagesByDay, d => d.smsIn)), line('Texts sent', sum(messagesByDay, d => d.smsOut)), line('Emails received', sum(messagesByDay, d => d.emailIn)), line('Emails sent', sum(messagesByDay, d => d.emailOut)), line('Calls answered', sum(callsByDay, d => d.answered)), line('Calls missed', sum(callsByDay, d => d.missed)),
      line('Appointments', a.booked), line('Appointments: showed up', a.showed), line('Appointments: no-show', a.noShow), line('Appointments: cancelled', a.cancelled), line('Tasks done', tasks.done),
      line('Automation runs', automations.workflowRuns), line('Messages sent by automations and AI', automations.messagesSent), line('AI runs', automations.aiRuns), line('AI cost (USD)', Math.round(automations.aiCostUsd * 100) / 100),
    ],
  }
}

function ExportMenu({ data, range, pipelines }: { data: OverviewReport; range: Range; pipelines: PipelineView[] }) {
  const currency = useAccount().data?.currency ?? 'USD'
  const byDay = data.contactsByDay.map((d, i) => ({ ...d, ...data.wonByDay[i], ...data.messagesByDay[i], ...data.callsByDay[i] }))
  const pipelineOf = (stageId: string) => pipelines.find(p => p.stages.some(s => s.id === stageId))?.name ?? ''
  const sheets: Sheet[] = [
    summarySheet(data, currency),
    { ...overTime('Day by day', byDay, [plain('New contacts', 'count'), cash('Won value', 'valueCents', currency), plain('Texts received', 'smsIn'), plain('Texts sent', 'smsOut'), plain('Emails received', 'emailIn'), plain('Emails sent', 'emailOut'), plain('Calls answered', 'answered'), plain('Calls missed', 'missed')]) },
    stageSheet(data.funnel, currency, undefined, pipelineOf), sourceSheet(data, currency), lostSheet(data),
  ]
  const save = (s: Sheet) => {
    // The mark at the start makes Excel read accents correctly.
    const csv = Papa.unparse({ fields: s.columns.map(c => c.label), data: s.rows.map(r => s.columns.map(c => c.value(r) ?? '')) }, { escapeFormulae: true })
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv' }))
    Object.assign(document.createElement('a'), { href: url, download: `${s.name.toLowerCase().replaceAll(' ', '-')}-${range.from}-to-${range.to}.csv` }).click()
    URL.revokeObjectURL(url)
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="outline" size="sm"><Download />Export</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">{sheets.map(s => <DropdownMenuItem key={s.name} disabled={!s.rows.length} onSelect={() => save(s)}>{s.name}</DropdownMenuItem>)}</DropdownMenuContent>
    </DropdownMenu>
  )
}

// ---- The page ----

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="space-y-4"><div className="flex items-center justify-between"><h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>{action}</div>{children}</section>
}
/** Who did what and won what. Not while only one of them is looked at: then the whole page is about that one. */
function Teammates({ range, currency }: { range: Range; currency: string }) {
  const { data } = usePreview({ type: 'table', query: TEAMMATES }, range.range), may = useMay()
  return (
    <Section title="Teammates" action={data && may('export') && <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="Save as a spreadsheet" title="Save as a spreadsheet" onClick={() => saveWidget('Teammates', data, currency, rangeText(range, false))}><Download /></Button>}>
      <div className={cn('rounded-lg border px-4 py-2', !data && 'h-32')}><WidgetBody widget={{ type: 'table', title: 'Teammates', query: TEAMMATES }} data={data} currency={currency} /></div>
    </Section>
  )
}
const nothing = (t: Totals) => !t.newContacts && !t.newDeals && !t.wonDeals && !t.lostDeals && !t.openValueCents
function Report({ data, range, pipelines, who }: { data: OverviewReport; range: Range; pipelines: PipelineView[]; who?: string }) {
  const { data: account } = useAccount()
  const links = useLinks(range, pipelines, who)
  const currency = account?.currency ?? 'USD'
  const { totals: t, previous: p, appointments: a, automations: auto } = data, may = useMay(), { team } = usePeople()
  const bars = buckets(range.from, range.to)
  const messages = perBucket(bars, data.messagesByDay, ['smsIn', 'smsOut', 'emailIn', 'emailOut'])
  const calls = perBucket(bars, data.callsByDay, ['answered', 'missed'])
  const contacts = perBucket(bars, data.contactsByDay, ['count'])
  const won = perBucket(bars, data.wonByDay, ['valueCents'])
  const sum = <K extends string>(rows: Record<K, number>[], ...keys: K[]) => rows.reduce((n, r) => n + keys.reduce((m, k) => m + r[k], 0), 0)
  const texts = sum(messages, 'smsIn', 'smsOut'), emails = sum(messages, 'emailIn', 'emailOut'), answered = sum(calls, 'answered'), missed = sum(calls, 'missed')
  if (nothing(t) && nothing(p) && !texts && !emails && !answered && !missed && !a.booked)
    return <EmptyState icon={ChartNoAxesColumn} title="Nothing to report for these dates" description="Reports fill up by themselves as you add contacts, talk to people and move opportunities along. Try a longer range, or start with a few contacts."><Button asChild variant="outline"><Link to="/contacts">Go to contacts</Link></Button></EmptyState>

  const kept = a.showed + a.noShow
  const received = { key: 'In', label: 'Received', color: 'var(--chart-1)' }, sent = { key: 'Out', label: 'Sent', color: 'var(--chart-2)' }
  const pair = (kind: 'sms' | 'email') => [{ ...received, key: `${kind}In` }, { ...sent, key: `${kind}Out` }]
  const sources = data.sources.filter(s => s.contacts)
  const groups = pipelines.map(pipe => ({ pipe, stages: data.funnel.filter(f => pipe.stages.some(s => s.id === f.stageId)) })).filter(g => g.stages.some(s => s.reached || s.count))
  return (
    <div className="space-y-10">
      <Section title="Sales">
        <Stats className="grid-cols-2 @xl:grid-cols-5">
          <Stat label="Won" value={moneyShort(t.wonValueCents, currency)} note={plural(t.wonDeals, 'opportunity', 'opportunities')} change={growth(t.wonValueCents, p.wonValueCents)} to={links.closed('won')} explain="The value of opportunities marked won in these dates." />
          <Stat label="Win rate" value={t.winRate == null ? '–' : percent(t.winRate)} note={t.winRate == null ? 'No opportunities closed' : `${t.wonDeals} won, ${t.lostDeals} lost`} change={gap(t.winRate, p.winRate, n => `${Math.round(n * 100)} pts`)} explain="Of the opportunities that were won or lost in these dates, the share you won. Abandoned opportunities are left out." />
          <Stat label="Time to win" value={t.avgDaysToWin == null ? '–' : daysText(t.avgDaysToWin)} note={t.avgDaysToWin == null ? 'No opportunities won' : 'on average'} change={gap(t.avgDaysToWin, p.avgDaysToWin, n => `${Math.round(n)}d`, true)} explain="The average time from adding an opportunity to marking it won, for opportunities won in these dates." />
          <Stat label="Open pipeline" value={moneyShort(t.openValueCents, currency)} change={growth(t.openValueCents, p.openValueCents)} to={links.open} explain="The value of every opportunity that was still open on the last day." />
          <Stat label="Forecast" value={moneyShort(t.forecastCents, currency)} note="likely to be won" explain="Each open opportunity counts for its value times the chance of winning set on its stage. A $1,000 opportunity in a 40% stage adds $400." />
        </Stats>
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <ReportCard title="Won over time" explain="The value of opportunities marked won, by the day they were marked." empty={!t.wonValueCents && 'No opportunities with a value were won in these dates.'} sheet={overTime('Won over time', won, [cash('Won value', 'valueCents', currency)])}>
            <TimeBars label="Won value over time" data={won} series={[{ key: 'valueCents', label: 'Won', color: 'var(--chart-1)' }]} format={n => money(n, currency)} axis={n => moneyShort(n, currency)} />
          </ReportCard>
          <ReportCard title="Why opportunities were lost" explain="The reason picked when an opportunity was marked lost in these dates." empty={!data.lostReasons.length && 'No opportunities were lost in these dates.'} sheet={lostSheet(data, links)}>
            <RankedBars label="Reasons opportunities were lost" unit="Opportunities" rows={data.lostReasons.slice(0, 7).map(r => ({ name: r.reason, value: r.count, text: String(r.count), to: links.closed('lost', r.reason) }))} />
          </ReportCard>
        </div>
        <div className={cn('grid gap-4', groups.length > 1 && 'lg:grid-cols-2 lg:[&>:last-child:nth-child(odd)]:col-span-2')}>
          {(groups.length ? groups : [{ pipe: null, stages: [] }]).map(({ pipe, stages }) => {
            const byNow = stages.every(s => !s.reached)
            // The share is only known when the report covers a single pipeline, because the total does too.
            const share = (n: number) => (groups.length === 1 && t.newDeals ? ` (${percent(n / t.newDeals)})` : '')
            return (
              <ReportCard key={pipe?.id ?? 'none'} title={pipe ? (byNow ? `${pipe.name}: open opportunities by stage` : `${pipe.name}: how far new opportunities got`) : 'How far new opportunities got'} empty={!pipe && 'No opportunities yet.'} sheet={stageSheet(stages, currency, links)}
                explain={byNow ? 'Open opportunities in each stage right now. No opportunities were added in these dates, so there is no path to follow.' : 'Opportunities added in these dates, counted in every stage they have been in so far. Percentages are the share of all new opportunities, shown when you pick one pipeline.'}>
                <RankedBars label={`Stages of ${pipe?.name}`} unit="Opportunities" rows={stages.map(s => ({
                  name: s.name, value: byNow ? s.count : s.reached, text: byNow ? `${s.count}` : `${s.reached}${share(s.reached)}`, to: links.stage(s.stageId),
                  tip: [...(byNow ? [] : [['New opportunities that got here', String(s.reached)] as [string, string]]), ['Open here now', String(s.count)], ['Value now', money(s.valueCents, currency)]],
                }))} />
              </ReportCard>
            )
          })}
        </div>
      </Section>

      {team.length > 0 && !who && <Teammates range={range} currency={currency} />}

      <Section title="Contacts">
        <div className="grid gap-4 lg:grid-cols-2">
          <ReportCard title="New contacts" explain="People added in these dates, by you, an import, a sync or an automation." total={t.newContacts.toLocaleString()} change={growth(t.newContacts, p.newContacts)} link={links.contacts() ? { to: links.contacts()!, label: 'See them' } : undefined} empty={!t.newContacts && 'No contacts were added in these dates.'} sheet={overTime('New contacts', contacts, [plain('New contacts', 'count')])}>
            <TimeBars label="New contacts over time" data={contacts} series={[{ key: 'count', label: 'New contacts', color: 'var(--chart-1)' }]} />
          </ReportCard>
          <ReportCard title="Where they come from" explain="The source saved on each new contact. Won opportunities count toward the opportunity's own source, or its contact's when it has none." empty={!data.sources.length && 'Set a source on your contacts to see which ones bring in people and money.'} sheet={sourceSheet(data, currency, links)}>
            {sources.length ? <RankedBars label="New contacts by source" unit="New contacts" rows={sources.slice(0, 8).map(s => ({ name: s.source, value: s.contacts, text: `${s.contacts}${s.wonValueCents ? `, ${moneyShort(s.wonValueCents, currency)} won` : ''}`, to: links.contacts(s.source), tip: [['New contacts', String(s.contacts)], ['Opportunities won', String(s.won)], ['Won value', money(s.wonValueCents, currency)]] }))} />
              : <p className="text-[13px] text-muted-foreground">No new contacts, but older ones brought in {plural(data.sources.reduce((n, s) => n + s.won, 0), 'won opportunity', 'won opportunities')}. See them as a table.</p>}
          </ReportCard>
        </div>
      </Section>

      <Section title="Conversations and appointments">
        <Stats className="grid-cols-2 @xl:grid-cols-4">
          <Stat label="Usual reply time" value={t.replyMinutes == null ? '–' : waitText(t.replyMinutes)} note={t.replyMinutes == null ? 'No replies yet' : undefined} change={gap(t.replyMinutes, p.replyMinutes, waitText, true)} to="/conversations?view=needs_reply" explain="From someone's first unanswered text or email to your reply. Half of your replies were faster than this. Automatic replies do not count." />
          <Stat label="Calls answered" value={answered + missed ? percent(answered / (answered + missed)) : '–'} note={answered + missed ? `${missed} missed` : 'No calls'} explain="Calls where you talked to someone, in either direction, as a share of those plus incoming calls you missed." />
          <Stat label="Show rate" value={kept ? percent(a.showed / kept) : '–'} note={kept ? `${a.showed} of ${kept} showed up` : 'None marked yet'} to="/calendar" explain="Of the appointments you marked as showed or no-show, the share where they showed up." />
          <Stat label="Tasks done" value={data.tasks.done.toLocaleString()} note={data.tasks.overdue ? `${data.tasks.overdue} overdue now` : undefined} to="/tasks" explain="Tasks ticked off in these dates." />
        </Stats>
        <div className="grid gap-4 lg:grid-cols-2">
          <ReportCard title="Texts" explain="Texts received and sent, including automatic ones. Failed and scheduled ones are left out." total={texts.toLocaleString()} empty={!texts && 'No texts in these dates.'} sheet={overTime('Texts', messages, TEXTS)}><TimeBars label="Texts over time" data={messages} series={pair('sms')} /></ReportCard>
          <ReportCard title="Emails" explain="Emails received and sent, including automatic ones. Failed and scheduled ones are left out." total={emails.toLocaleString()} empty={!emails && 'No emails in these dates.'} sheet={overTime('Emails', messages, EMAILS)}><TimeBars label="Emails over time" data={messages} series={pair('email')} /></ReportCard>
          <ReportCard title="Calls" explain="Answered: calls where you talked, in either direction. Missed: incoming calls you did not pick up, including ones that went to voicemail. Your own calls that nobody answered are left out." total={(answered + missed).toLocaleString()} empty={!(answered + missed) && 'No calls in these dates.'} sheet={overTime('Calls', calls, CALLS)}>
            <TimeBars label="Calls over time" data={calls} series={[{ key: 'answered', label: 'Answered', color: 'var(--chart-1)' }, { key: 'missed', label: 'Missed', color: 'var(--chart-2)' }]} />
          </ReportCard>
          <AppointmentsCard {...a} />
        </div>
      </Section>

      <Section title="Automation and AI">
        <Stats className="grid-cols-2 @xl:grid-cols-4">
          <Stat label="Automation runs" value={auto.workflowRuns.toLocaleString()} to={may('automations') ? '/workflows' : undefined} explain="Times an automation started for someone. Tests and practice are left out." />
          <Stat label="Sent for you" value={auto.messagesSent.toLocaleString()} note="texts and emails" explain="Texts and emails sent by automations and AI agents rather than by you." />
          <Stat label="AI runs" value={auto.aiRuns.toLocaleString()} to={may('automations') ? '/agents' : undefined} explain="Every time AI wrote, answered or worked something out for you." />
          <Stat label="AI cost" value={auto.aiCostUsd.toLocaleString('en-US', { style: 'currency', currency: 'USD' })} explain="What those runs cost on your API key. What runs on a plan you already pay for is not counted." />
        </Stats>
      </Section>
      <PracticeNote />
    </div>
  )
}

function AppointmentsCard({ booked, showed, noShow, cancelled }: OverviewReport['appointments']) {
  const rows = [{ name: 'Showed up', value: showed }, { name: 'No-show', value: noShow }, { name: 'Cancelled', value: cancelled }, { name: 'Not marked yet', value: booked - showed - noShow - cancelled }]
  return (
    <ReportCard title="Appointments" explain="Appointments that take place in these dates, by how they turned out. Mark them as showed or no-show on Home or in the calendar." total={booked.toLocaleString()} link={{ to: '/calendar', label: 'Calendar' }} empty={!booked && 'No appointments in these dates.'} sheet={{ name: 'Appointments', rows, columns: [plain('How it went', 'name'), plain('Appointments', 'value')] }}>
      <RankedBars label="Appointments by outcome" unit="Appointments" rows={rows.map(r => ({ ...r, text: String(r.value) }))} />
    </ReportCard>
  )
}

function ReportSkeleton() {
  return <div className="space-y-4"><Skeleton className="h-6 w-24" /><Skeleton className="h-24" /><div className="grid gap-4 lg:grid-cols-[2fr_1fr]"><Skeleton className="h-60" /><Skeleton className="h-60" /></div><Skeleton className="h-56" /></div>
}
