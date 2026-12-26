import type { dashboards } from '../server/db/schema.ts'
import type { FieldDef } from './fields.ts'
import type { ConditionGroup } from './types.ts'
import type { TodayView } from './views.ts'

export type WidgetType = 'number' | 'line' | 'area' | 'bar' | 'pie' | 'funnel' | 'table' | 'text'
/** One number, chart, table or piece of text on a dashboard. They fill the page from left to right in the order they are saved. */
export type Widget = {
  id: string
  title: string
  type: WidgetType
  /** Columns out of 12. */
  w: number
  /** Rows of 64 px, the gap included. A number takes 2, a chart 5. */
  h: number
  query?: Query
  text?: string
  /** Bars that lie down. Left out, they do for names and stand up for dates. */
  sideways?: boolean
  /** Series on top of each other. Left out, they are when one number is split into parts, and side by side when they are different numbers. */
  stacked?: boolean
}
export type Op = 'count' | 'unique' | 'sum' | 'avg' | 'median' | 'min' | 'max' | 'rate'
export type Measure = {
  /** A ready-made number of the source, such as "reply_rate". It says everything else by itself. */
  metric?: string
  label?: string
  op?: Op
  /** What is added up, or whose different values are counted. */
  field?: string
  /** Only count these. For a rate this is the part. */
  where?: ConditionGroup
  /** For a rate: the whole, when that is not everything. */
  of?: ConditionGroup
  /** Which date puts it in the range. "any" ignores the range: how things stand right now. */
  dateField?: string
}
export type Bucket = 'day' | 'week' | 'month' | 'quarter' | 'weekday' | 'hour'
export type Query = {
  source: string
  measures: Measure[]
  filters?: ConditionGroup
  /** The field "date" is whichever date the numbers look at. Without `by` it fits the length of the range. */
  groupBy?: { field: string; by?: Bucket }
  splitBy?: string
  dateField?: string
  /** Leave out to follow the dashboard. */
  range?: string
  compare?: boolean
  sort?: 'value' | 'label'
  dir?: 'asc' | 'desc'
  limit?: number
}
export type Dashboard = typeof dashboards.$inferSelect

/** How a number reads. Money is in cents of the account's currency, usd in dollars, and a percent goes from 0 to 1. */
export type Format = 'number' | 'money' | 'usd' | 'percent' | 'seconds' | 'minutes' | 'days'
/** What a status means, so it can have the colour people expect. "off" is something that did not go through. */
export type Tone = 'good' | 'bad' | 'off'
export type DataColumn = { key: string; label: string; format: Format; total: number | null; before?: number | null; /** Whether more is good news. Null is neither. */ better: 'up' | 'down' | null; /** Can be added up, so it can be stacked. */ adds: boolean; /** The place of this choice among all choices, so its colour stays the same. */ slot?: number; tone?: Tone; link?: string }
export type DataRow = { key: string | null; label: string; /** Longer, for a tooltip. */ title?: string; values: (number | null)[]; before?: (number | null)[]; link?: string; /** One per column, when they differ. */ links?: (string | null)[]; slot?: number; tone?: Tone; other?: boolean }
/** The same shape for every kind of widget. `columns` are the numbers, or the series when it is split. */
export type WidgetData = {
  columns: DataColumn[]
  rows: DataRow[]
  /** What the rows are, such as "Source". Null when there is only a total. */
  group: string | null
  /** The rows are dates, weekdays or hours, in order. */
  time: boolean
  /** The columns are parts of one number, so they can be put on top of each other. */
  split: boolean
  /** For a number: how it went over the range, for the small line. */
  trend?: (number | null)[]
  /** What it counts, in words. */
  about: string
  period: Period | null
  /** How things stand at this moment, whatever dates are chosen. */
  now?: boolean
  /** The rows are teammates, and `key` is the id of each. Null is nobody. */
  people?: true
  error?: string
}
/** Home. `waitingTotal`: also the ones that are too many to list. */
export type HomeView = TodayView & { waitingTotal: number }
/** One thing behind a number of a teammate. Without a title: somebody who was deleted since, or whom only others see. */
export type WorkItem = { at: number; title: string | null; about: string | null; link: string | null }
/** What an automation did, by whose the people in it are. `sent`: emails and texts that went out in the name of this teammate. `memberId` null: nobody's. */
export type TeammateStats = { memberId: string | null; people: number; answered: number; meetings: number; won: number; wonCents: number; sent: number }
export type Period = { from: string; to: string; label: string; before: { from: string; to: string } }

export type QueryField = Omit<FieldDef, 'kind'> & { kind: Exclude<FieldDef['kind'], 'time'>; group: boolean; /** Can be added up or averaged. */ number: boolean; unit?: Format }
export type MetricInfo = { key: string; label: string; help: string }
export type SourceInfo = { key: string; label: string; description: string; metrics: MetricInfo[]; fields: QueryField[]; dates: { path: string; label: string }[]; date: string | null }

export const OP_LABELS: Record<Op, string> = { count: 'How many', unique: 'How many different', sum: 'Total of', avg: 'Average of', median: 'Middle value of', min: 'Lowest', max: 'Highest', rate: 'Share that' }
export const BUCKET_LABELS: Record<Bucket, string> = { day: 'Day', week: 'Week', month: 'Month', quarter: 'Quarter', weekday: 'Day of the week', hour: 'Hour of the day' }
export const WIDGET_LABELS: Record<WidgetType, string> = { number: 'Number', line: 'Line', area: 'Area', bar: 'Bars', pie: 'Donut', funnel: 'Funnel', table: 'Table', text: 'Text' }

// ---- Dates. Days are "YYYY-MM-DD" in the account's time zone. Sums use UTC, where every day is 24 hours long ----

const DAY = 86_400_000
export const addDay = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10)
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1
/** The same day some months away, or the last day of that month when it is shorter. */
function addMonths(day: string, n: number) {
  const [y, m, d] = day.split('-').map(Number), last = new Date(Date.UTC(y, m + n, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10)
}
const monthOf = (day: string) => `${day.slice(0, 8)}01`
const quarterOf = (day: string) => addMonths(monthOf(day), -((Number(day.slice(5, 7)) - 1) % 3))
/** Weeks start on Sunday, like the calendar. */
export const weekOf = (day: string) => addDay(day, -new Date(day).getUTCDay())
const yearOf = (day: string) => `${day.slice(0, 4)}-01-01`

type Unit = { start: (day: string) => string; months?: number; days?: number }
const step = (day: string, u: Unit, n: number) => (u.months ? addMonths(day, n * u.months) : addDay(day, n * u.days!))
const WEEK: Unit = { start: weekOf, days: 7 }, MONTH: Unit = { start: monthOf, months: 1 }, QUARTER: Unit = { start: quarterOf, months: 3 }, YEAR: Unit = { start: yearOf, months: 12 }
/** A week, month or year so far is held against the same days of the one before, and a whole one against a whole one. */
const soFar = (u: Unit) => (t: string) => ({ from: u.start(t), to: t, before: { from: step(u.start(t), u, -1), to: step(t, u, -1) } })
const whole = (u: Unit) => (t: string) => { const now = u.start(t), from = step(now, u, -1); return { from, to: addDay(now, -1), before: { from: step(from, u, -1), to: addDay(from, -1) } } }
const last = (days: number) => (t: string) => between(addDay(t, 1 - days), t)
export const between = (from: string, to: string) => { const length = daysBetween(from, to); return { from, to, before: { from: addDay(from, -length), to: addDay(from, -1) } } }

type Preset = { value: string; label: string; of: (today: string) => Omit<Period, 'label'> }
/** What the date menus offer, in groups. "all" is handled apart, because it has no first day. */
export const RANGES: Preset[][] = [
  [{ value: '7d', label: 'Last 7 days', of: last(7) }, { value: '30d', label: 'Last 30 days', of: last(30) }, { value: '90d', label: 'Last 90 days', of: last(90) }, { value: '12m', label: 'Last 12 months', of: last(365) }],
  [{ value: 'today', label: 'Today', of: last(1) }, { value: 'week', label: 'This week', of: soFar(WEEK) }, { value: 'month', label: 'This month', of: soFar(MONTH) }, { value: 'quarter', label: 'This quarter', of: soFar(QUARTER) }, { value: 'year', label: 'This year', of: soFar(YEAR) }],
  [{ value: 'yesterday', label: 'Yesterday', of: t => between(addDay(t, -1), addDay(t, -1)) }, { value: 'last_week', label: 'Last week', of: whole(WEEK) }, { value: 'last_month', label: 'Last month', of: whole(MONTH) }, { value: 'last_quarter', label: 'Last quarter', of: whole(QUARTER) }, { value: 'last_year', label: 'Last year', of: whole(YEAR) }],
]
export const ALL_TIME = 'all', DEFAULT_RANGE = '30d'
const PRESETS = RANGES.flat()
const isDay = (s: string | undefined): s is string => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '') && !Number.isNaN(Date.parse(s!))
export const customRange = (from: string, to: string) => `${from}..${to}`
/** Null when it means nothing. All time is null too, so ask `isRange` first where that matters. */
export function resolveRange(range: string, today: string): Period | null {
  const preset = PRESETS.find(p => p.value === range)
  if (preset) return { ...preset.of(today), label: preset.label }
  const [from, to] = range.split('..')
  return isDay(from) && isDay(to) && from <= to ? { ...between(from, to), label: spanText(from, to) } : null
}
/** The dates a report is asked for, the same way everywhere: a name from the date menu, or two days. Null when it says neither. */
export const periodFrom = ({ range, from, to }: { range?: string; from?: string; to?: string }, today: string): Period | null => resolveRange(range || customRange(from ?? '', to ?? ''), today)
export const isRange = (range: string) => range === ALL_TIME || !!resolveRange(range, '2026-01-01')
export const rangeLabel = (range: string) => (range === ALL_TIME ? 'All time' : resolveRange(range, '2026-01-01')?.label ?? range)

/** "Mar 4", or "Mar 4, 2024" when it is not this year. */
export const dayText = (day: string) => new Date(day).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...(day.slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: 'numeric' }) })
export const spanText = (from: string, to: string) => (from === to ? dayText(from) : `${dayText(from)} to ${dayText(to)}`)

// ---- How numbers read, on screen, in a spreadsheet and to AI ----

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits
const few = (n: number) => (Math.abs(n) < 10 ? round(n, 1) : Math.round(n)).toLocaleString('en-US')
/** `short` is for axes and big numbers: "$4.2K" instead of "$4,215". */
export function formatValue(n: number | null | undefined, format: Format, currency = 'USD', short = false): string {
  if (n == null) return '–'
  switch (format) {
    case 'percent': return `${Math.abs(n) < 0.1 && n !== 0 ? round(n * 100, 1) : Math.round(n * 100)}%`
    case 'money': return (n / 100).toLocaleString('en-US', { style: 'currency', currency, ...(short ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: Math.round(n) % 100 && Math.abs(n) < 1_000_000 ? 2 : 0 }) })
    case 'usd': return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: n && Math.abs(n) < 0.1 ? 3 : 2 })
    case 'seconds': return Math.abs(n) < 60 ? `${Math.round(n)} sec` : formatValue(n / 60, 'minutes')
    case 'minutes': return Math.abs(n) < 60 ? `${n && Math.abs(n) < 1 ? 'Under 1' : Math.round(n)} min` : Math.abs(n) < 36 * 60 ? `${few(n / 60)} ${round(n / 60, 1) === 1 ? 'hour' : 'hours'}` : formatValue(n / 1440, 'days')
    case 'days': return `${few(n)} ${round(n, 1) === 1 ? 'day' : 'days'}`
    case 'number': return short && Math.abs(n) >= 10_000 ? n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 }) : round(n, 1).toLocaleString('en-US')
  }
}
/** The plain number for a spreadsheet: dollars instead of cents, and 12.5 for 12.5%. */
export const plainValue = (n: number | null, format: Format) => (n == null ? null : format === 'money' ? round(n / 100, 2) : format === 'percent' ? round(n * 100, 1) : round(n, 3))
/** What a column of a spreadsheet holds, because the plain number does not say it. */
const SPANS = [1 / 6, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 240, 480, ...[1, 2, 5, 10, 20, 30, 60, 100, 200, 500, 1000].map(d => d * 1440)], MINUTES: Partial<Record<Format, number>> = { seconds: 1 / 60, minutes: 1, days: 1440 }
/** Three round steps for an axis with time on it, where round is not a matter of tens. Null for anything else. */
export function timeSteps(max: number, format: Format): number[] | null {
  const unit = MINUTES[format], step = unit && (SPANS.find(s => s * 3 >= max * unit) ?? (max * unit) / 3)
  return step ? [0, 1, 2, 3].map(n => (n * step) / unit) : null
}
export const withUnit = (label: string, format: Format, currency = 'USD') => { const unit = { number: '', money: currency, usd: 'USD', percent: '%', seconds: 'seconds', minutes: 'minutes', days: 'days' }[format]; return unit ? `${label} (${unit})` : label }

/** How much more or less than before, in percent, or in points for a rate. Null when there is nothing fair to say. */
export function change(now: number | null, before: number | null | undefined, format: Format): { text: string; up: boolean } | null {
  if (now == null || before == null || now === before) return null
  if (format === 'percent') { const points = round((now - before) * 100, 1); return Math.abs(points) < 0.1 ? null : { text: `${Math.abs(points) < 10 ? Math.abs(points) : Math.round(Math.abs(points))} pts`, up: points > 0 } }
  if (!before) return null
  const share = Math.abs(now - before) / Math.abs(before)
  if (Math.round(share * 100) === 0) return null
  return { text: now / before >= 4 ? `${Math.round(now / before)}x` : `${Math.round(share * 100)}%`, up: now > before }
}
