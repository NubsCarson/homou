import { ArrowLeft, ArrowRight, CalendarCheck2, ChartNoAxesColumn, Copy, Download, Ellipsis, Plus, Printer, Sparkles, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { arrayMove } from '@dnd-kit/sortable'
import { rangeLabel, type Dashboard, type Widget } from '@shared/metrics'
import { EmptyState } from '@/components/app/page'
import { useShell } from '@/components/app/shell'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { PracticeNote } from '@/features/reports/parts'
import { rangeText, type ReportRange } from '@/features/reports/range'
import { showError } from '@/lib/api'
import { useAccount } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { duplicateDashboard, newId, orderDashboards, removeDashboard, removeWidget, saveDashboard, seedData, useDashboardData } from './data'
import { savePage, saveWidget } from './sheets'
import { EditableText } from './widget-card'
import { WidgetGrid } from './widget-grid'
import { blankWidget, WidgetSheet } from './widget-sheet'

/** On paper only the page itself: everything around it is gone, tables show all of their rows, and charts are scaled to the sheet. */
const FRAME = 'html, body, #root, [data-slot=sidebar-wrapper], [data-frame], [data-slot=sidebar-inset], [data-slot=sidebar-inset] > div, [data-slot=sidebar-inset] > div > div, [data-report-page], [data-report-scroll]'
const PAPER = `@media print {
  @page { margin: 12mm }
  ${FRAME} { display: block !important; height: auto !important; max-height: none !important; overflow: visible !important }
  [data-slot=sidebar], [data-slot=sidebar-inset] header, [aria-label="Ask AI"], [data-sonner-toaster] { display: none !important }
  [data-report-scroll] { padding: 0 1px !important }
  [data-widget-grid] { grid-auto-rows: minmax(48px, auto) !important }
  [data-widget] [data-numbers] { height: auto !important; overflow: visible !important }
  [data-numbers] :is(td, th, thead, tfoot) { position: static !important; background: none !important }
  [data-widget] .recharts-responsive-container > div, [data-widget] .recharts-wrapper, [data-widget] svg.recharts-surface { width: 100% !important; height: 100% !important }
  * { print-color-adjust: exact }
}`

/** One page of your own: its name, its dates and everything on it. */
export function DashboardView({ dashboard: d, all, range }: { dashboard: Dashboard; all: Dashboard[]; range: ReportRange }) {
  const navigate = useNavigate(), { openAssistant } = useShell(), currency = useAccount().data?.currency ?? 'USD'
  const { data, error, isPlaceholderData, refetch } = useDashboardData(d.id, range.range, range.ready)
  // What the sheet is about: a widget on the page by its id, or a new one that is not there yet.
  const [editing, setEditing] = useState<string | null>(null), [fresh, setFresh] = useState<Widget | null>(null)
  // Paper is white, whatever the screen is.
  useEffect(() => {
    const page = document.documentElement
    let was = false
    const before = () => { was = page.classList.contains('dark'); page.classList.remove('dark') }, after = () => { if (was) page.classList.add('dark') }
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after) }
  }, [])
  const change = (widgets: Widget[]) => void saveDashboard(d.id, { widgets }), dates = range.all ? 'all time' : `${range.from} to ${range.to}`, at = all.indexOf(d)
  const move = (by: 1 | -1) => orderDashboards(arrayMove(all.map(x => x.id), at, at + by))
  const actionsFor = (w: Widget) => ({
    onEdit: () => { setFresh(null); setEditing(w.id) }, onRename: (title: string) => change(d.widgets.map(x => (x.id === w.id ? { ...x, title } : x))), onDelete: () => { if (editing === w.id) setEditing(null); removeWidget(d, w) },
    onDuplicate: () => { const copy = { ...w, id: newId() }; if (data?.[w.id]) seedData(d.id, range.range, copy.id, data[w.id]); change(d.widgets.toSpliced(d.widgets.indexOf(w) + 1, 0, copy)) }, onSave: () => { if (data?.[w.id]) saveWidget(w.title || 'Report', data[w.id], currency, dates) },
  })
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <style>{PAPER}</style>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-[1_1_18rem]">
          <h2 className="flex text-lg leading-7 font-semibold tracking-tight"><EditableText label="Name" value={d.name} onSave={name => { if (name) void saveDashboard(d.id, { name }) }} inputClassName="w-72 max-w-full" /></h2>
          <p className="text-[13px] text-pretty text-muted-foreground">{d.description ? `${d.description.replace(/\.$/, '')}. ` : ''}{rangeText(range)}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2 print:hidden">
          <Button variant="outline" size="sm" onClick={() => openAssistant()}><Sparkles className="text-brand" />Ask AI to change this</Button>
          <Button variant="outline" size="sm" onClick={() => { setEditing(null); setFresh(blankWidget()) }}><Plus />Add</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="More for this page"><Ellipsis /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={e => e.preventDefault()}>
              {range.range !== d.range && <><DropdownMenuItem onSelect={() => { void saveDashboard(d.id, { range: range.range }); range.reset() }}><CalendarCheck2 />Always open with {rangeLabel(range.range).replace(/^./, c => c.toLowerCase())}</DropdownMenuItem><DropdownMenuSeparator /></>}
              <DropdownMenuItem disabled={!data} onSelect={() => savePage(d.name, d.widgets, data!, currency, dates)}><Download />Save as a spreadsheet</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setTimeout(() => window.print(), 200)}><Printer />Print</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void duplicateDashboard(d.id).then(x => navigate(`/reports/${x.id}`), showError)}><Copy />Duplicate</DropdownMenuItem>
              {at > 0 && <DropdownMenuItem onSelect={() => move(-1)}><ArrowLeft />Move left</DropdownMenuItem>}
              {at < all.length - 1 && <DropdownMenuItem onSelect={() => move(1)}><ArrowRight />Move right</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => { void navigate('/reports'); void removeDashboard(d, id => navigate(`/reports/${id}`)) }}><Trash2 />Delete this page</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {error && !data ? <EmptyState icon={ChartNoAxesColumn} title="The numbers could not be loaded" description={error.message}><Button variant="outline" onClick={() => refetch()}>Try again</Button></EmptyState>
        : !d.widgets.length ? <EmptyState icon={ChartNoAxesColumn} title="Nothing on this page yet" description="Tell Ask AI what you want to see, or add a number, chart or table yourself." className="py-20"><div className="flex gap-2"><Button size="sm" onClick={() => openAssistant()}><Sparkles />Ask AI</Button><Button variant="outline" size="sm" onClick={() => setFresh(blankWidget())}><Plus />Add</Button></div></EmptyState>
        : <div className={cn('transition-opacity duration-200', isPlaceholderData && 'opacity-60')} aria-busy={isPlaceholderData}><WidgetGrid widgets={d.widgets} data={data} currency={currency} onChange={change} actionsFor={actionsFor} /></div>}
      {!!d.widgets.length && !!data && <PracticeNote />}
      <WidgetSheet widget={fresh ?? d.widgets.find(w => w.id === editing) ?? null} isNew={!!fresh} range={range} currency={currency} onClose={() => { setFresh(null); setEditing(null) }}
        onSave={(w, shown) => {
          if (shown) seedData(d.id, range.range, w.id, shown)
          if (!fresh) return change(d.widgets.map(x => (x.id === w.id ? { ...x, ...w, w: w.w === x.w ? x.w : w.w, sideways: w.sideways, stacked: w.stacked } : x)))
          change([...d.widgets, w])
          setFresh(null)
          setTimeout(() => document.querySelector(`[data-widget="${w.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 50)
        }} />
    </div>
  )
}
