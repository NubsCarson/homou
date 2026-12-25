import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'
import { addDay, ALL_TIME, between, customRange, dayText, daysBetween, DEFAULT_RANGE, RANGES, resolveRange, spanText } from '@shared/metrics'
import { useNow } from '@/hooks/use-now'
import { useSearchParams } from '@/hooks/use-search-params'
import { useAccount } from '@/lib/queries'

// Days are "YYYY-MM-DD" in the account's time zone. Sums use UTC, where every day is 24 hours long.
export { addDay, daysBetween, dayText, spanText }
export const startOfDayIn = (day: string, timezone: string) => { const [y, m, d] = day.split('-').map(Number); return new TZDate(y, m - 1, d, timezone).getTime() }
/** The few most used ones, for a small menu. `RangePicker` has them all. */
export const PRESETS = ['7d', '30d', '90d', 'month', 'last_month', 'year', '12m'].map(value => RANGES.flat().find(p => p.value === value)!)

/** The chosen dates and pipeline, kept in the address. `usual` is what it shows until something is chosen. Without `allTime` that becomes a year, for what is counted day by day. */
export function useReportRange(usual = DEFAULT_RANGE, allTime = false) {
  const [params, setParams] = useSearchParams()
  const { data: account } = useAccount()
  const timezone = account?.timezone ?? 'UTC'
  const today = format(new TZDate(useNow(), timezone), 'yyyy-MM-dd')
  const days = customRange(params.get('from') ?? '', params.get('to') ?? ''), asked = resolveRange(days, today) ? days : params.get('range') ?? ''
  const range = asked === ALL_TIME ? (allTime ? asked : '12m') : resolveRange(asked, today) ? asked : usual
  const period = resolveRange(range, today), { from, to, before } = period ?? between(today, today)
  const set = (values: Record<string, string | null>) => setParams(old => { const next = new URLSearchParams(old); for (const [k, v] of Object.entries(values)) if (v) next.set(k, v); else next.delete(k); return next }, { replace: true })
  return {
    from, to, before, today, timezone, ready: !!account, pipelineId: params.get('pipeline') ?? undefined,
    /** As the server takes it: a preset, two days, or "all". */
    range, usual, all: range === ALL_TIME, value: range.includes('..') ? 'custom' : range,
    choose: (value: string) => set(value === 'custom' ? { range: null, from, to } : { range: value === usual ? null : value, from: null, to: null }),
    setCustom: (a: string, b: string) => set({ range: null, from: a <= b ? a : b, to: a <= b ? b : a }),
    /** Takes the dates out of the address, so the page shows its usual ones. */
    reset: () => set({ range: null, from: null, to: null }),
    setPipeline: (id: string | null) => set({ pipeline: id }),
  }
}
export type ReportRange = ReturnType<typeof useReportRange>
/** "Nov 25 to Dec 24, compared with Oct 26 to Nov 24" */
export const rangeText = (r: ReportRange, compared = true) => (r.all ? 'All time' : `${spanText(r.from, r.to)}${compared ? `, compared with ${spanText(r.before.from, r.before.to)}` : ''}`)

export type Bucket = { label: string; title: string; from: string; to: string }
/** Bars for days, weeks or months, whichever stays readable. Weeks are counted back from the last day, so only the first can be short. */
export function buckets(from: string, to: string): Bucket[] {
  const length = daysBetween(from, to), out: Bucket[] = []
  if (length <= 31) for (let d = from; d <= to; d = addDay(d, 1)) out.push({ label: dayText(d), title: new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }), from: d, to: d })
  else if (length <= 184) for (let end = to; end >= from; end = addDay(end, -7)) { const start = addDay(end, -6) < from ? from : addDay(end, -6); out.unshift({ label: dayText(start), title: spanText(start, end), from: start, to: end }) }
  else for (let start = from; start <= to;) {
    const next = `${addDay(`${start.slice(0, 8)}01`, 31).slice(0, 8)}01`, end = addDay(next, -1) > to ? to : addDay(next, -1), month = (style: 'short' | 'long') => new Date(start).toLocaleDateString('en-US', { timeZone: 'UTC', month: style, year: style === 'long' || start.slice(5, 7) === '01' ? 'numeric' : undefined })
    out.push({ label: month('short'), title: month('long'), from: start, to: end })
    start = next
  }
  return out
}
/** Adds up daily numbers into those bars. */
export function perBucket<P extends { day: string }, K extends Exclude<keyof P, 'day'> & string>(list: Bucket[], points: P[], keys: K[]) {
  let i = 0
  const rows = list.map(b => ({ ...b, ...(Object.fromEntries(keys.map(k => [k, 0])) as Record<K, number>) }))
  for (const p of points) { while (i < rows.length && p.day > rows[i].to) i++; if (rows[i] && p.day >= rows[i].from) for (const k of keys) (rows[i][k] as number) += p[k] as number }
  return rows
}
