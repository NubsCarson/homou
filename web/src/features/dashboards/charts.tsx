import { useId, useRef, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { Area, Bar, BarChart, CartesianGrid, ComposedChart, LabelList, Line, Pie, PieChart, Rectangle, Sector, XAxis, YAxis } from 'recharts'
import { formatValue, timeSteps, type DataColumn, type DataRow, type Format, type Tone, type Widget, type WidgetData } from '@shared/metrics'
import { ValueAxis } from '@/components/app/value-axis'
import { ChartContainer, ChartTooltip } from '@/components/ui/chart'
import { lettersIn, RankedBars, shortName, useSize } from '@/features/reports/parts'
import { cn } from '@/lib/utils'

const PALETTE = [1, 2, 3, 4, 5].map(n => `var(--chart-${n})`), REST = 'color-mix(in oklab, var(--muted-foreground) 45%, transparent)'
const TONES: Record<Tone, string> = { good: 'var(--success)', bad: 'var(--destructive)', off: REST }
/** Next to green and red, only the colours that cannot be taken for them. */
const CALM = [PALETTE[0], PALETTE[2], PALETTE[3]]
/** What went well is green and what went wrong is red. Otherwise a choice keeps its colour whatever else is shown, and two that would get the same one take the next that is free. "Other" is always grey. */
function colors(items: { slot?: number; tone?: Tone; key: string | null }[]) {
  const out: string[] = items.map(x => (x.key === '~other' ? REST : '')), from = items.some(x => x.tone) ? CALM : PALETTE, free = (c: string) => !out.includes(c)
  items.forEach((x, i) => { if (x.tone && free(TONES[x.tone])) out[i] = TONES[x.tone] })
  items.forEach((x, i) => { const c = x.slot === undefined || x.tone ? '' : from[x.slot % from.length]; if (!out[i] && c && free(c)) out[i] = c })
  items.forEach((_, i) => { out[i] ||= [...from, ...PALETTE].find(free) ?? REST })
  return out
}
export const linkOf = (r: DataRow | undefined, i = 0) => (r?.links ? r.links[i] : r?.link) ?? undefined
const text = (v: number | null | undefined, format: Format, currency: string) => formatValue(v, format, currency)

type Props = { widget: Pick<Widget, 'type' | 'title' | 'sideways' | 'stacked'>; data: WidgetData; currency: string }
/** Draws one widget's numbers in whatever room it gets. */
export function Chart(props: Props) {
  const { widget: w, data } = props
  if (w.type === 'pie') return <Donut {...props} />
  // Names read best on the left of a bar that lies down, and dates along the bottom.
  if (w.type === 'funnel' || (w.type === 'bar' && (w.sideways ?? !data.time))) return <Lying {...props} />
  return <Upright {...props} />
}
/** One row per name. When there are more than fit, they scroll. */
function Lying(props: Props) {
  const box = useRef<HTMLDivElement>(null), size = useSize(box)
  return <div ref={box} className="h-full overflow-x-hidden overflow-y-auto">{props.widget.type === 'funnel' ? <Funnel {...props} room={size.height} /> : <SideBars {...props} room={size.height} width={size.width} />}</div>
}

// ---- Pieces ----

function Legend({ items, line }: { items: { label: string; color: string }[]; line?: boolean }) {
  return <ul className="mb-1.5 flex shrink-0 flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">{items.map((s, i) => <li key={i} className="flex min-w-0 items-center gap-1.5"><span className={cn('shrink-0', line ? 'h-0.5 w-3 rounded-full' : 'size-2 rounded-[2px]')} style={{ background: s.color }} /><span className="max-w-40 truncate">{s.label}</span></li>)}</ul>
}
type TipLine = { label: string; value: string; color?: string; dim?: boolean }
export const Tip = ({ title, lines }: { title: ReactNode; lines: TipLine[] }) => (
  <div className="grid max-w-72 min-w-36 gap-1 rounded-lg border bg-background px-2.5 py-1.5 text-xs shadow-md">
    <p className="font-medium">{title}</p>
    {lines.map((l, i) => <p key={i} className="flex items-center gap-2 text-muted-foreground">{l.color && <span className="h-0.5 w-2.5 shrink-0 rounded-full" style={{ background: l.color }} />}<span className="truncate">{l.label}</span><span className={cn('ml-auto pl-3 font-medium whitespace-nowrap tabular-nums', !l.dim && 'text-foreground')}>{l.value}</span></p>)}
  </div>
)
/** One block of a bar. Only its outer end is rounded, and blocks that touch keep a thin gap. */
function Block({ x, y, width, height, fill, end, gap, lying }: { x: number; y: number; width: number; height: number; fill: string; end: boolean; gap: boolean; lying?: boolean }) {
  if (lying) return <Rectangle x={x + (gap ? 2 : 0)} y={y} width={Math.max(0, width - (gap ? 2 : 0))} height={height} fill={fill} radius={end ? [0, 4, 4, 0] : 0} />
  const h = height - (gap ? 2 : 0)
  return h > 0 && width > 0 ? <Rectangle x={x} y={y} width={width} height={h} fill={fill} radius={end ? [Math.min(4, h, width / 2), Math.min(4, h, width / 2), 0, 0] : 0} /> : null
}
const flatten = (d: WidgetData) => d.rows.map((r, i) => ({ i, label: r.label, ...Object.fromEntries(r.values.map((v, n) => [`v${n}`, v])), ...(r.before ? { b0: r.before[0] } : {}) }))
const tipOf = (r: DataRow, columns: DataColumn[], colours: string[], currency: string, total: boolean): TipLine[] => [
  ...columns.map((c, i) => ({ label: c.label, value: text(r.values[i], c.format, currency), color: columns.length > 1 ? colours[i] : undefined, i })).filter(l => columns.length < 3 || r.values[l.i]),
  ...(total ? [{ label: 'Together', value: text(r.values.reduce<number>((a, b) => a + (b ?? 0), 0), columns[0].format, currency) }] : []), ...(r.before && columns.length === 1 ? [{ label: 'Period before', value: text(r.before[0], columns[0].format, currency), dim: true }] : []),
]

// ---- Over time, and other things that stand side by side ----

function Upright({ widget: w, data, currency }: Props) {
  const navigate = useNavigate(), fade = useId()
  const { columns, rows } = data, colours = colors(columns), rowsFlat = flatten(data), format = columns[0].format, bars = w.type === 'bar'
  // A share cannot be added up, and neither can opened and replied, where one is part of the other.
  const stack = columns.length > 1 && columns.every(c => c.adds) && w.type !== 'line' && (w.stacked ?? data.split), before = columns.length === 1 && rows.some(r => r.before)
  const axis = (n: number) => formatValue(n, format, currency, true), whole = format === 'number' && rows.every(r => r.values.every(v => v == null || Number.isInteger(v)))
  const time = timeSteps(Math.max(0, ...rows.map(r => { const all = r.values.map(v => v ?? 0); return stack ? all.reduce((a, b) => a + b, 0) : Math.max(...all, r.before?.[0] ?? 0) })), format)
  const open = (i: number, n: number) => { const to = linkOf(rows[i], n); if (to) void navigate(to) }, dots = rows.length <= 1
  return (
    <figure aria-label={w.title} className="flex h-full min-h-0 flex-col">
      {(columns.length > 1 || before) && <Legend line={!bars} items={[...columns.map((c, i) => ({ label: before ? 'This period' : c.label, color: colours[i] })), ...(before ? [{ label: 'Period before', color: REST }] : [])]} />}
      <ChartContainer config={{}} className="aspect-auto min-h-0 w-full flex-1">
        <ComposedChart data={rowsFlat} margin={{ top: 8, right: bars ? 0 : 8, bottom: 0, left: 0 }} barCategoryGap={rows.length > 20 ? 2 : '18%'} barGap={2} accessibilityLayer>
          {!bars && w.type === 'area' && <defs>{columns.map((_, i) => <linearGradient key={i} id={`${fade}${i}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={colours[i]} stopOpacity={stack ? 0.35 : 0.18} /><stop offset="100%" stopColor={colours[i]} stopOpacity={stack ? 0.25 : 0.02} /></linearGradient>)}</defs>}
          <CartesianGrid vertical={false} />
          <XAxis dataKey="i" type="category" tickFormatter={i => rows[i]?.label ?? ''} tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} interval="preserveStartEnd" padding={bars ? undefined : { left: 4, right: 4 }} />
          <ValueAxis niceTicks="snap125" ticks={time ?? undefined} allowDecimals={!whole} tickFormatter={axis} domain={time ? [0, time[3]] : format === 'percent' ? [0, (max: number) => (max > 0.9 ? 1 : Math.max(0.01, max * 1.15))] : undefined} />
          <ChartTooltip cursor={bars ? { fill: 'var(--muted)', opacity: 0.6 } : { stroke: 'var(--border)' }} isAnimationActive={false} content={({ active, payload }) => { const r = active && rows[(payload?.[0]?.payload as { i: number } | undefined)?.i ?? -1]; return r ? <Tip title={r.title ?? r.label} lines={tipOf(r, columns, colours, currency, stack)} /> : null }} />
          {before && (bars ? <Bar dataKey="b0" fill={REST} maxBarSize={24} isAnimationActive={false} radius={[4, 4, 0, 0]} /> : <Line dataKey="b0" stroke={REST} strokeWidth={1.5} strokeDasharray="4 4" dot={false} activeDot={false} isAnimationActive={false} type="linear" connectNulls />)}
          {columns.map((c, n) => bars ? (
            <Bar key={c.key} dataKey={`v${n}`} stackId={stack ? 'all' : undefined} maxBarSize={24} fill={colours[n]} isAnimationActive={false} onClick={(_, i) => open(i, n)} className={rows.some(r => linkOf(r, n)) ? 'cursor-pointer' : undefined}
              shape={(p: any) => <Block x={p.x} y={p.y} width={p.width} height={p.height} fill={colours[n]} end={!stack || columns.slice(n + 1).every((_, k) => !p.payload[`v${n + 1 + k}`])} gap={stack && columns.slice(0, n).some((_, k) => p.payload[`v${k}`])} />} />
          ) : w.type === 'area' ? <Area key={c.key} dataKey={`v${n}`} stackId={stack ? 'all' : undefined} type="linear" stroke={colours[n]} strokeWidth={2} fill={`url(#${fade}${n})`} fillOpacity={1} dot={dots} activeDot={{ r: 4, stroke: 'var(--background)', strokeWidth: 2 }} isAnimationActive={false} connectNulls />
            : <Line key={c.key} dataKey={`v${n}`} type="linear" stroke={colours[n]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" dot={dots} activeDot={{ r: 4, stroke: 'var(--background)', strokeWidth: 2 }} isAnimationActive={false} connectNulls />)}
        </ComposedChart>
      </ChartContainer>
    </figure>
  )
}

// ---- Bars that lie down ----

/** Several numbers without names to compare become one bar each. */
const asRows = (d: WidgetData): DataRow[] => (d.group ? d.rows : d.columns.map(c => ({ key: c.key, label: c.label, values: [c.total], link: c.link })))
function SideBars({ widget: w, data, currency, room, width }: Props & { room: number; width: number }) {
  const navigate = useNavigate()
  // Held against the period before, each name gets a second bar for it.
  const then = !!data.group && data.columns.length === 1 && data.rows.some(r => r.before), now = data.columns[0]
  const columns = then ? [{ ...now, label: 'This period' }, { ...now, key: 'before', label: 'Period before', total: now.before ?? null }] : data.columns, rows = asRows(data).map(r => (then ? { ...r, values: [r.values[0], r.before?.[0] ?? null], before: undefined, links: [linkOf(r) ?? null, null] } : r))
  if (!data.group || columns.length === 1) return (
    <RankedBars label={w.title} room={room} unit={columns[0].label} rows={rows.map(r => ({ name: r.label, value: r.values[0] ?? 0, text: text(r.values[0], columns[0].format, currency), to: linkOf(r), tip: tipOf(r, columns.slice(0, 1), [], currency, false).map(l => [l.label, l.value]) }))} />
  )
  const colours = then ? [PALETTE[0], REST] : colors(columns), stack = !then && columns.every(c => c.adds) && (w.stacked ?? data.split), format = columns[0].format
  // Rows move closer together before the last one is cut off.
  const each = Math.floor((room - 24) / rows.length), most = stack ? 32 : 14 * columns.length + 14, height = Math.min(most, Math.max(stack ? 24 : 9 * columns.length + 8, each)), thick = stack ? 16 : Math.min(12, Math.floor((height - 8) / columns.length) - 2)
  const totals = rows.map(r => r.values.reduce<number>((a, b) => a + (b ?? 0), 0)), longest = Math.min(lettersIn(width), Math.max(...rows.map(r => r.label.length)))
  return (
    <figure aria-label={w.title}>
      <Legend items={columns.map((c, i) => ({ label: c.label, color: colours[i] }))} />
      <ChartContainer config={{}} className="aspect-auto w-full" style={{ height: rows.length * height }}>
        <BarChart data={flatten({ ...data, rows })} layout="vertical" margin={{ top: 0, right: 8 + Math.max(...(stack ? totals : rows.flatMap(r => r.values)).map(t => text(t, format, currency).length)) * 6.5, bottom: 0, left: 0 }} barCategoryGap={stack ? 0 : 4} barGap={2} accessibilityLayer>
          <XAxis type="number" hide domain={[0, 'dataMax']} />
          <YAxis type="category" dataKey="i" width={longest * 6.4 + 12} tickLine={false} axisLine={false} interval={0} tick={({ y = 0, payload }: any) => { const name = rows[payload.value].label; return <text x={0} y={y} dy="0.35em" fontSize={12} className="fill-muted-foreground"><title>{name}</title>{shortName(name, longest)}</text> }} />
          <ChartTooltip cursor={{ fill: 'var(--muted)', opacity: 0.6 }} isAnimationActive={false} content={({ active, payload }) => { const r = active && rows[(payload?.[0]?.payload as { i: number } | undefined)?.i ?? -1]; return r ? <Tip title={r.title && r.other ? `${r.label} (${r.title})` : r.label} lines={tipOf(r, columns, colours, currency, stack)} /> : null }} />
          {columns.map((c, n) => (
            <Bar key={c.key} dataKey={`v${n}`} stackId={stack ? 'all' : undefined} barSize={thick} fill={colours[n]} isAnimationActive={false} onClick={(_, i) => { const to = linkOf(rows[i], n); if (to) void navigate(to) }} className={rows.some(r => linkOf(r, n)) ? 'cursor-pointer' : undefined}
              shape={(p: any) => (p.payload[`v${n}`] ? <Block lying x={p.x} y={p.y} width={p.width} height={p.height} fill={colours[n]} end={!stack || columns.slice(n + 1).every((_, k) => !p.payload[`v${n + 1 + k}`])} gap={stack && columns.slice(0, n).some((_, k) => p.payload[`v${k}`])} /> : <g />)}>
              {stack && n === columns.length - 1 && <LabelList dataKey="i" content={({ y, height: h, index, viewBox }) => { const i = index ?? 0, box = viewBox as { x?: number; width?: number } | undefined; return <text x={(box?.x ?? 0) + (box?.width ?? 0) + 6} y={Number(y) + Number(h) / 2} dy="0.35em" fontSize={12} className="pointer-events-none fill-foreground">{text(totals[i], format, currency)}</text> }} />}
              {!stack && thick >= 9 && <LabelList dataKey={`v${n}`} content={({ x, y, width: long, height: h, value }) => <text x={Number(x) + Math.max(0, Number(long)) + 5} y={Number(y) + Number(h) / 2} dy="0.35em" fontSize={11} className="pointer-events-none fill-muted-foreground tabular-nums">{text(value == null ? null : Number(value), format, currency)}</text>} />}
            </Bar>
          ))}
        </BarChart>
      </ChartContainer>
    </figure>
  )
}

// ---- Parts of a whole ----

const share = (n: number) => formatValue(n, 'percent')
function Donut({ widget: w, data, currency }: Props) {
  const navigate = useNavigate()
  const rows = data.rows.filter(r => r.values[0]), format = data.columns[0].format, sum = rows.reduce((n, r) => n + r.values[0]!, 0), colours = colors(rows)
  return (
    <figure aria-label={w.title} className="@container flex h-full min-h-0 items-center">
      <div className="flex max-h-full w-full flex-col items-center gap-4 @3xs:flex-row">
        <div className="relative size-28 shrink-0 @xs:size-36">
          <ChartContainer config={{}} className="aspect-square size-full">
            <PieChart accessibilityLayer>
              <ChartTooltip isAnimationActive={false} content={({ active, payload }) => { const r = active && rows[(payload?.[0]?.payload as { i: number } | undefined)?.i ?? -1]; return r ? <Tip title={r.label} lines={[{ label: data.columns[0].label, value: text(r.values[0], format, currency) }, { label: 'Share', value: share(r.values[0]! / sum) }]} /> : null }} />
              <Pie data={rows.map((r, i) => ({ i, value: r.values[0] }))} dataKey="value" innerRadius="68%" outerRadius="100%" startAngle={90} endAngle={-270} stroke="var(--background)" strokeWidth={rows.length > 1 ? 2 : 0} isAnimationActive={false} onClick={(_, i) => { const to = linkOf(rows[i]); if (to) void navigate(to) }} shape={(p: any) => <Sector {...p} fill={colours[p.payload.i ?? p.index]} className={linkOf(rows[p.payload.i ?? p.index]) ? 'cursor-pointer' : undefined} />} />
            </PieChart>
          </ChartContainer>
          <p className="pointer-events-none absolute inset-0 grid place-items-center text-lg font-semibold tracking-tight">{formatValue(sum, format, currency, true)}</p>
        </div>
        <ul className="max-h-full w-full min-w-0 flex-1 space-y-0.5 overflow-y-auto text-[13px]">
          {rows.map((r, i) => <li key={i} className="flex items-center gap-2"><span className="size-2 shrink-0 rounded-[2px]" style={{ background: colours[i] }} /><span title={r.label} className="min-w-0 flex-1 truncate text-muted-foreground">{r.label}</span><span className="tabular-nums">{text(r.values[0], format, currency)}</span><span className="hidden w-10 text-right text-muted-foreground tabular-nums @xs:inline">{share(r.values[0]! / sum)}</span></li>)}
        </ul>
      </div>
    </figure>
  )
}
/** From the first step to the last. Each bar is held against the first, and the tooltip says how many made it from the step before. */
function Funnel({ widget: w, data, currency, room }: Props & { room: number }) {
  const rows = asRows(data).filter(r => !r.other), first = rows[0]?.values[0] ?? 0, format = data.columns[0].format, most = Math.max(...rows.map(r => r.values[0] ?? 0))
  return (
    <RankedBars label={w.title} room={room} unit={data.columns[0].label} rows={rows.map((r, i) => {
      const n = r.values[0] ?? 0, before = i ? rows[i - 1].values[0] : null
      // Without a pipeline everyone passes through, later steps can hold more than the first, and a share would mislead.
      const fair = first > 0 && first === most
      return { name: r.label, value: n, text: `${text(n, format, currency)}${fair && i ? ` (${share(n / first)})` : ''}`, to: linkOf(r), tip: [[data.group ? data.columns[0].label : r.label, text(n, format, currency)], ...(fair && i ? [['Of the first step', share(n / first)] as [string, string]] : []), ...(fair && before ? [['Of the step before', share(n / before)] as [string, string]] : [])] }
    })} />
  )
}

/** How a number went over the range. No axis, because the number next to it says how much. */
export function Trend({ values }: { values: (number | null)[] }) {
  const id = useId()
  return (
    <ChartContainer config={{}} className="pointer-events-none aspect-auto h-full w-full" aria-hidden>
      <ComposedChart data={values.map(v => ({ v }))} margin={{ top: 3, right: 1, bottom: 1, left: 1 }}>
        <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.18} /><stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} /></linearGradient></defs>
        <YAxis hide domain={[0, 'dataMax']} />
        <Area dataKey="v" type="linear" stroke="var(--chart-1)" strokeWidth={1.5} fill={`url(#${id})`} fillOpacity={1} dot={false} isAnimationActive={false} connectNulls />
      </ComposedChart>
    </ChartContainer>
  )
}
