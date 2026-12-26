import { ArrowDown, ArrowUp } from 'lucide-react'
import { Component, type ReactNode } from 'react'
import { Link } from 'react-router'
import { change, formatValue, type DataColumn, type Widget, type WidgetData } from '@shared/metrics'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Markdown } from '@/features/ai/markdown'
import { NeedsLine } from '@/features/needs/line'
import { useNeed } from '@/features/needs/use-need'
import { cn } from '@/lib/utils'
import { Chart, linkOf, Trend } from './charts'
import { TeamTable } from './team-table'

const LINK = 'rounded underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring'
/** Up or down since the period before. Green is good news, which for lost deals means fewer. */
function Change({ now, before, column: c, className }: { now: number | null; before: number | null | undefined; column: DataColumn; className?: string }) {
  const d = change(now, before, c.format)
  if (!d) return null
  const Icon = d.up ? ArrowUp : ArrowDown, good = c.better && (c.better === 'up') === d.up
  return <span className={cn('inline-flex shrink-0 items-center gap-0.5 text-[13px] text-muted-foreground tabular-nums', className)}><Icon aria-label={d.up ? 'Up' : 'Down'} className={cn('size-3.5', c.better && (good ? 'text-success' : 'text-destructive'))} />{d.text}</span>
}

function NumberTile({ data, currency, uncounted }: { data: WidgetData; currency: string; /** Only about opens and clicks, so a zero can mean that nobody can count them yet. */ uncounted: boolean }) {
  const c = data.columns[0], value = formatValue(c.total, c.format, currency, true), exact = formatValue(c.total, c.format, currency)
  return (
    <div className="@container flex h-full min-h-0 flex-col">
      {/* In a narrow tile the change since before makes way, never the number itself. */}
      <p className="flex h-8 min-w-0 shrink-0 flex-wrap items-baseline gap-x-2 overflow-hidden">
        <span title={exact === value ? undefined : exact} className="max-w-full truncate text-xl leading-8 font-semibold tracking-tight @[10rem]:text-2xl @[10rem]:leading-8">{c.link ? <Link to={c.link} className={LINK}>{value}</Link> : value}</span>
        {c.before !== undefined && <span title={`${formatValue(c.before, c.format, currency)} in the period before`}><Change now={c.total} before={c.before} column={c} /></span>}
      </p>
      {data.trend?.some(v => v) ? <div className="min-h-0 flex-1"><Trend values={data.trend} /></div> : uncounted && !c.total ? <NeedsLine name="opens_clicks" className="text-xs" /> : data.now && <p className="truncate text-xs text-muted-foreground">Right now</p>}
    </div>
  )
}

/** The same numbers as a table, also behind every chart. The first column stays put while the rest scrolls. */
export function DataTable({ data, currency, className }: { data: WidgetData; currency: string; className?: string }) {
  const { columns } = data, rows = data.group ? data.rows : columns.map(c => ({ key: c.key, label: c.label, title: undefined, values: [c.total], before: c.before === undefined ? undefined : [c.before], link: c.link, links: undefined, other: false }))
  const heads = data.group ? columns : [{ ...columns[0], label: 'Now' }], total = !!data.group && rows.length > 1
  // With little room the names give way, so the last numbers are not out of sight.
  const cell = 'px-2 py-1.5 text-[13px] last:pr-0', name = 'sticky left-0 z-[1] max-w-56 truncate bg-card pl-0 group-hover/row:bg-muted @max-xl:w-full @max-xl:max-w-0 @max-xl:min-w-28'
  return (
    <div data-numbers className={cn('@container min-h-0 overflow-auto [&>[data-slot=table-container]]:overflow-visible', className)}>
      <Table>
        <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--border)] [&_tr]:border-0"><TableRow className="hover:bg-transparent"><TableHead className="sticky left-0 h-auto bg-card px-2 py-1.5 pl-0 align-bottom text-xs">{data.group ?? 'What'}</TableHead>{heads.map(c => <TableHead key={c.key} className="h-auto px-2 py-1.5 text-right align-bottom text-xs whitespace-normal last:pr-0">{c.label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>
          {rows.map((r, n) => {
            const to = r.links ? undefined : r.link, label = (data.time && r.title) || r.label
            return (
              <TableRow key={n} className="group/row hover:bg-muted">
                <TableCell className={cn(cell, name, r.other && 'text-muted-foreground')} title={r.other ? r.title : label}>{to ? <Link to={to} className={LINK}>{label}</Link> : label}{r.other && ` (${r.title})`}</TableCell>
                {r.values.map((v, i) => { const c = data.group ? columns[i] : columns[n], link = r.links && v ? linkOf(r, i) : undefined; return <TableCell key={i} className={cn(cell, 'text-right whitespace-nowrap tabular-nums', !v && 'text-muted-foreground')}>{r.before && <Change now={v} before={r.before[i]} column={c} className="mr-2 text-xs" />}{link ? <Link to={link} className={LINK}>{formatValue(v, c.format, currency)}</Link> : formatValue(v, c.format, currency)}</TableCell> })}
              </TableRow>
            )
          })}
        </TableBody>
        {total && <TableFooter className="sticky bottom-0 z-10 bg-card shadow-[0_-1px_0_var(--border)] [&>tr]:border-0"><TableRow className="hover:bg-transparent"><TableCell className={cn(cell, name, 'font-medium group-hover/row:bg-card')}>All together</TableCell>{columns.map(c => <TableCell key={c.key} className={cn(cell, 'text-right font-medium whitespace-nowrap tabular-nums')}>{c.before !== undefined && <Change now={c.total} before={c.before} column={c} className="mr-2 text-xs font-normal" />}{formatValue(c.total, c.format, currency)}</TableCell>)}</TableRow></TableFooter>}
      </Table>
    </div>
  )
}

const quiet = (text: ReactNode) => <p className="grid h-full place-items-center px-2 text-center text-[13px] text-pretty text-muted-foreground">{text}</p>
const nothing = (d: WidgetData) => (d.group ? !d.rows.some(r => r.values.some(v => v)) && !d.columns.some(c => c.total) : !d.columns.some(c => c.total))
const NOTHING = 'Nothing here for these dates.'
const NoOpens = () => (useNeed('opens_clicks').missing ? <NeedsLine name="opens_clicks" full /> : NOTHING)
/** What a widget shows. It keeps its size whatever comes in, so the page never jumps. */
export function WidgetBody({ widget: w, data, currency, asTable }: { widget: Pick<Widget, 'type' | 'title' | 'text' | 'sideways' | 'stacked' | 'query'>; data: WidgetData | undefined; currency: string; asTable?: boolean }) {
  const uncounted = w.query?.source === 'emails' && w.query.measures.every(m => /^(open|click)/.test(m.metric ?? ''))
  if (w.type === 'text') return w.text ? <Markdown text={w.text} className="text-foreground/90" /> : null
  if (!data) return w.type === 'number' ? <Skeleton className="mt-1 h-7 w-24" /> : <Skeleton className="size-full" />
  if (data.error) return quiet(data.error)
  if (w.type === 'number') return <NumberTile data={data} currency={currency} uncounted={uncounted} />
  if (nothing(data)) return quiet(uncounted ? <NoOpens /> : NOTHING)
  if (data.people && (asTable || w.type === 'table')) return <TeamTable data={data} query={w.query} currency={currency} className="h-full" />
  if (asTable || w.type === 'table') return <DataTable data={data} currency={currency} className="h-full" />
  return <Safe key={w.type}><Chart widget={w} data={data} currency={currency} /></Safe>
}
/** One chart that cannot be drawn must not take the page with it. */
class Safe extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError = () => ({ failed: true })
  render() { return this.state.failed ? quiet('This chart could not be drawn. Its numbers are still there as a table.') : this.props.children }
}
