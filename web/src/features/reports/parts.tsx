import { ArrowDown, ArrowUp, ChartNoAxesColumn, Info, Table2 } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Link, useNavigate } from 'react-router'
import { Bar, BarChart, CartesianGrid, LabelList, Rectangle, XAxis, YAxis } from 'recharts'
import { ValueAxis } from '@/components/app/value-axis'
import { Button } from '@/components/ui/button'
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIsOwner } from '@/features/settings/sections'
import { useAccount } from '@/lib/queries'
import { cn } from '@/lib/utils'

/** One set of numbers, shown as a table on screen and saved as a spreadsheet. `value` is the raw number, `text` how it reads. */
export type Column = { label: string; value: (row: any) => string | number | null; text?: (row: any) => string; link?: (row: any) => string | undefined }
export type Sheet = { name: string; columns: Column[]; rows: any[] }
const textOf = (c: Column, row: any) => { const v = c.value(row); return c.text ? c.text(row) : v == null ? '' : typeof v === 'number' ? v.toLocaleString() : v }

/** A small "what does this count?" button. Opens on hover, focus or tap. */
export function Explain({ children, about }: { children: ReactNode; about: string }) {
  const [open, setOpen] = useState(false)
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild><button type="button" aria-label={`What "${about}" counts`} onClick={e => { e.preventDefault(); setOpen(true) }} className="relative grid size-4 shrink-0 place-items-center rounded text-muted-foreground/60 outline-none after:absolute after:-inset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"><Info className="size-3.5" /></button></TooltipTrigger>
      <TooltipContent className="max-w-64 text-pretty">{children}</TooltipContent>
    </Tooltip>
  )
}

/** Change since the period before. `text` says it in words, `better` picks the color. */
export type Change = { text: string; up: boolean; better: boolean } | null
export function Delta({ change }: { change: Change }) {
  if (!change) return null
  const Icon = change.up ? ArrowUp : ArrowDown
  return <span className="inline-flex items-center gap-0.5 text-[13px] text-muted-foreground tabular-nums"><Icon aria-label={change.up ? 'Up' : 'Down'} className={cn('size-3.5', change.better ? 'text-success' : 'text-destructive')} />{change.text}</span>
}

export function Stat({ label, value, note, explain, change = null, to }: { label: string; value: string; note?: string; explain: string; change?: Change; to?: string }) {
  return (
    <div className="min-w-0 bg-background px-4 py-3 @xl:px-2.5 @3xl:px-4">
      <p className="flex items-center gap-1 @3xl:gap-1.5 text-[13px] text-muted-foreground"><span className="truncate">{label}</span><Explain about={label}>{explain}</Explain></p>
      <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2"><span className="truncate text-xl font-semibold tracking-tight">{to ? <Link to={to} className="rounded underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{value}</Link> : value}</span><Delta change={change} /></p>
      {note && <p className="truncate text-[13px] text-muted-foreground">{note}</p>}
    </div>
  )
}
/** Numbers side by side, split by hairlines. How many fit goes by its own width, because Ask AI can take part of the window. */
export const Stats = ({ children, className }: { children: ReactNode; className?: string }) => <div className="@container"><div className={cn('grid gap-px overflow-hidden rounded-lg border bg-border [&>:last-child:nth-child(odd)]:col-span-2 @xl:[&>:last-child:nth-child(odd)]:col-span-1', className)}>{children}</div></div>

export function ReportCard({ title, explain, total, change = null, link, sheet, empty, children, className }: { title: string; explain: string; total?: string; change?: Change; link?: { to: string; label: string }; sheet: Sheet; empty?: string | false; children: ReactNode; className?: string }) {
  const [asTable, setAsTable] = useState(false)
  return (
    <section aria-label={title} className={cn('flex min-w-0 flex-col rounded-lg border', className)}>
      <div className="flex items-start gap-2 px-4 pt-3">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-1.5 font-medium">{title}<Explain about={title}>{explain}</Explain></h3>
          {!empty && total && <p className="flex items-baseline gap-2"><span className="text-xl font-semibold tracking-tight">{total}</span><Delta change={change} /></p>}
        </div>
        {!empty && link && <Button variant="ghost" size="xs" asChild className="font-normal text-muted-foreground"><Link to={link.to}>{link.label}</Link></Button>}
        {!empty && <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-pressed={asTable} aria-label={asTable ? `Show ${title} as a chart` : `Show ${title} as a table`} title={asTable ? 'Show as a chart' : 'Show as a table'} onClick={() => setAsTable(!asTable)}>{asTable ? <ChartNoAxesColumn /> : <Table2 />}</Button>}
      </div>
      <div className="flex-1 px-4 pt-2 pb-4">{empty ? <p className="text-[13px] text-muted-foreground">{empty}</p> : asTable ? <SheetTable sheet={sheet} /> : children}</div>
    </section>
  )
}
export function SheetTable({ sheet: { columns, rows }, className }: { sheet: Sheet; className?: string }) {
  const numeric = columns.map((c, i) => i > 0 && rows.some(r => typeof c.value(r) === 'number'))
  return (
    <div className={cn('max-h-72 overflow-auto', className)}>
      <Table>
        <TableHeader className="sticky top-0 bg-background"><TableRow>{columns.map((c, i) => <TableHead key={c.label} className={cn('h-auto px-2 py-1.5 align-bottom text-xs whitespace-normal first:pl-0 last:pr-0', numeric[i] && 'text-right')}>{c.label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>
          {rows.map((r, n) => (
            <TableRow key={n}>
              {columns.map((c, i) => { const to = c.link?.(r); return <TableCell key={c.label} className={cn('px-2 py-1.5 text-[13px] first:pl-0 last:pr-0', numeric[i] && 'text-right tabular-nums')}>{to ? <Link to={to} className="underline-offset-4 hover:underline">{textOf(c, r)}</Link> : textOf(c, r)}</TableCell> })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

// ---- Charts ----

type Series = { key: string; label: string; color: string }
/** One block of a bar. Only the outer end is rounded, and stacked blocks keep a thin gap so they never run together. */
function Block({ x, y, width, height, fill, last, gap }: { x: number; y: number; width: number; height: number; fill: string; last: boolean; gap: boolean }) {
  const h = height - (gap ? 2 : 0), top = y
  if (!(h > 0) || !(width > 0)) return null
  const r = last ? Math.min(4, h, width / 2) : 0
  return <path fill={fill} d={`M${x},${top + h}V${top + r}q0,${-r} ${r},${-r}h${width - 2 * r}q${r},0 ${r},${r}V${top + h}Z`} />
}
/** Bars over time. Two series stack, with a legend above. */
export function TimeBars({ data, series, format = n => n.toLocaleString(), axis = format, label }: { data: { label: string; title: string }[]; series: Series[]; format?: (n: number) => string; axis?: (n: number) => string; label: string }) {
  const config = Object.fromEntries(series.map(s => [s.key, { label: s.label, color: s.color }])) satisfies ChartConfig
  return (
    <figure aria-label={label}>
      {series.length > 1 && <Legend series={series} />}
      <ChartContainer config={config} className="aspect-auto h-44 w-full">
        <BarChart data={data} margin={{ top: 8, right: 0, bottom: 0, left: 0 }} barCategoryGap={data.length > 20 ? 2 : '15%'}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={28} />
          <ValueAxis niceTicks="snap125" allowDecimals={false} tickFormatter={axis} />
          <ChartTooltip cursor={{ fill: 'var(--muted)', opacity: 0.6 }} isAnimationActive={false} content={<ChartTooltipContent className="shadow-md" labelFormatter={(_, payload) => payload[0]?.payload.title} formatter={(value, name) => <TipRow color={series.find(s => s.key === name)?.color} label={series.find(s => s.key === name)?.label} value={format(Number(value))} />} />} />
          {series.map((s, i) => (
            <Bar key={s.key} dataKey={s.key} name={s.key} stackId="all" maxBarSize={24} fill={s.color} isAnimationActive={false}
              shape={(p: any) => <Block x={p.x} y={p.y} width={p.width} height={p.height} fill={s.color} last={series.slice(i + 1).every(o => !p.payload[o.key])} gap={series.slice(0, i).some(o => p.payload[o.key])} />} />
          ))}
        </BarChart>
      </ChartContainer>
    </figure>
  )
}
const TipRow = ({ color, label, value }: { color?: string; label?: string; value: string }) => (
  <span className="flex w-full items-center gap-2"><span className="size-2 shrink-0 rounded-[2px]" style={{ background: color }} /><span className="text-muted-foreground">{label}</span><span className="ml-auto pl-3 font-medium text-foreground tabular-nums">{value}</span></span>
)
function Legend({ series }: { series: Series[] }) {
  return <ul className="mb-1 flex gap-4 text-xs text-muted-foreground">{series.map(s => <li key={s.key} className="flex items-center gap-1.5"><span className="size-2 rounded-[2px]" style={{ background: s.color }} />{s.label}</li>)}</ul>
}

export type Ranked = { name: string; value: number; text: string; tip?: [label: string, value: string][]; to?: string }
const ROW = 32
/** How many letters of a name fit on the left when it may take a bit under half of the width. */
export const lettersIn = (width: number) => Math.max(14, Math.floor((width * 0.46 - 12) / 6.4))
/** The width of something on screen, and its height, as they are now. */
export function useSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 420, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current!, look = () => setSize(old => (old.width === el.clientWidth && old.height === el.clientHeight ? old : { width: el.clientWidth, height: el.clientHeight })), observer = new ResizeObserver(look)
    look()
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return size
}
/** Sideways bars, one per name, with the number at the end. A bar with a link opens what is behind it. A zero keeps its label but draws no bar. `room`: how high it may be. Rows move closer together before something is cut off. */
export function RankedBars({ rows, label, unit, room }: { rows: Ranked[]; label: string; unit: string; room?: number }) {
  const navigate = useNavigate(), box = useRef<HTMLElement>(null), { width } = useSize(box)
  const longest = Math.min(lettersIn(width), Math.max(...rows.map(r => r.name.length))), row = room ? Math.min(ROW, Math.max(24, Math.floor(room / rows.length))) : ROW
  return (
    <figure ref={box} aria-label={label}>
      <ChartContainer config={{ value: { label: unit, color: 'var(--chart-1)' } }} className="aspect-auto w-full" style={{ height: rows.length * row }}>
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 10 + Math.max(...rows.map(r => r.text.length)) * 7.2, bottom: 0, left: 0 }} barCategoryGap={0}>
          <XAxis type="number" hide domain={[0, 'dataMax']} />
          <YAxis type="category" dataKey="name" width={longest * 6.4 + 12} tickLine={false} axisLine={false} interval={0} tick={<Name max={longest} />} />
          <ChartTooltip cursor={{ fill: 'var(--muted)', opacity: 0.6 }} isAnimationActive={false} content={({ active, payload }) => {
            const row = active && (payload?.[0]?.payload as Ranked | undefined)
            return row ? <div className="grid min-w-36 gap-1 rounded-lg border bg-background px-2.5 py-1.5 text-xs shadow-md"><p className="font-medium">{row.name}</p>{(row.tip ?? [[unit, row.text]]).map(([k, v]) => <p key={k} className="flex gap-4 text-muted-foreground">{k}<span className="ml-auto font-medium text-foreground tabular-nums">{v}</span></p>)}</div> : null
          }} />
          <Bar dataKey="value" fill="var(--chart-1)" barSize={row < 28 ? 14 : 16} minPointSize={2} shape={(p: any) => (p.payload.value ? <Rectangle {...p} radius={[0, 4, 4, 0]} /> : <g />)} isAnimationActive={false} onClick={(_, i) => { const to = rows[i]?.to; if (to) void navigate(to) }} className={rows.some(r => r.to) ? 'cursor-pointer' : undefined}>
            <LabelList dataKey="text" content={({ x, y, width, height, value }) => <text x={Number(x) + Number(width) + 6} y={Number(y) + Number(height) / 2} dy="0.35em" fontSize={12} className="pointer-events-none fill-foreground">{value}</text>} />
          </Bar>
        </BarChart>
      </ChartContainer>
    </figure>
  )
}
function Name({ y = 0, payload, max }: { y?: number; payload?: { value: string }; max: number }) {
  const name = payload?.value ?? ''
  return <text x={0} y={y} dy="0.35em" fontSize={12} className="fill-muted-foreground"><title>{name}</title>{shortName(name, max)}</text>
}
/** In "Law firms: Email 2" the end says which one it is, so there the start gives way. */
export function shortName(name: string, max: number) {
  if (name.length <= max) return name
  const at = name.indexOf(': '), end = at < 0 ? '' : name.slice(at), room = max - end.length - 1
  return room > 5 ? `${name.slice(0, room).trimEnd()}…${end}` : `${name.slice(0, max - 1).trimEnd()}…`
}
/** Below a report whose numbers are not all real. */
export function PracticeNote() {
  const { data: account } = useAccount(), owner = useIsOwner()
  const what = [account?.sampleLoaded && 'Sample data', account?.practiceMode && 'practice messages'].filter(Boolean).join(' and ').replace(/^p/, 'P')
  return what && <p className="text-[13px] text-muted-foreground">{what} count in these numbers.{owner && <> <Link to="/settings/data" className="text-foreground underline-offset-4 hover:underline print:hidden">Change</Link></>}</p>
}
