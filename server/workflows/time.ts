import { TZDate } from '@date-fns/tz'
import { addDays, format } from 'date-fns'
import type { DayKey, Schedule, WorkflowSettings } from '../../shared/types.ts'
import type { Duration } from '../../shared/workflows.ts'
import { durationMs } from '../../shared/workflows.ts'
import { getAccount } from '../lib/settings.ts'

const DAYS: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const HOUR = 3_600_000
export const zone = () => getAccount().timezone
export const local = (ms: number) => new TZDate(ms, zone())

/** "HH:MM" on a calendar day, `plus` days later. Always built from the calendar, so daylight saving never shifts it. */
export function clockTime(day: Date, hhmm: string, plus = 0) {
  const [h, m] = (/^\d\d:\d\d$/.test(hhmm) ? hhmm : '09:00').split(':').map(Number)
  return new TZDate(day.getFullYear(), day.getMonth(), day.getDate() + plus, h, m, 0, zone()).getTime()
}
const dayPlus = (day: TZDate, plus: number) => new TZDate(clockTime(day, '12:00', plus), zone())

/** Every time the clock shows `hhmm` after `from` and up to `to`. */
export function moments(hhmm: string, from: number, to: number) {
  const out: { at: number; day: TZDate }[] = []
  for (let i = 0; ; i++) {
    const day = dayPlus(local(from), i), at = clockTime(day, hhmm)
    if (at > to) return out
    if (at > from) out.push({ at, day })
  }
}
export const dateKey = (day: TZDate) => format(day, 'yyyy-MM-dd')

/** The latest time a schedule was due after `from` and up to `to`. Older ones it slept through are not repeated. */
export function lastDue(s: Schedule, from: number, to: number): number | null {
  const start = Math.max(from, to - 40 * 24 * HOUR)
  const weekend = (d: TZDate) => d.getDay() === 0 || d.getDay() === 6
  if (s.every === 'hour') {
    const minute = Number(s.time?.split(':')[1] ?? 0)
    for (let at = new TZDate(to, zone()).setMinutes(minute, 0, 0); at > start; at -= HOUR) if (at <= to && !(s.weekdaysOnly && weekend(local(at)))) return at
    return null
  }
  const due = moments(s.time ?? '09:00', start, to).filter(({ day }) => {
    if (s.every === 'week') return DAYS[day.getDay()] === (s.day ?? 'mon')
    if (s.every === 'month') return day.getDate() === Math.min(s.dayOfMonth ?? 1, new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate())
    return !(s.weekdaysOnly && weekend(day))
  })
  return due.at(-1)?.at ?? null
}

/** Days and weeks keep the time of day across daylight saving. Minutes and hours are exact. */
export function shift(ms: number, d: Duration | null | undefined, sign: 1 | -1 = 1) {
  if (d?.unit !== 'days' && d?.unit !== 'weeks') return ms + sign * durationMs(d)
  const whole = d.amount * (d.unit === 'weeks' ? 7 : 1)
  return Number.isInteger(whole) ? addDays(local(ms), sign * whole).getTime() : ms + sign * durationMs(d)
}

/** `ms` itself when messages may go out then, otherwise the next time they may. */
export function nextOpening(ms: number, window: WorkflowSettings['window']) {
  if (!window) return ms
  // Yesterday counts too, because a window can run past midnight.
  for (let i = -1; i < 9; i++) {
    const day = dayPlus(local(ms), i)
    if (window.days.length && !window.days.includes(DAYS[day.getDay()])) continue
    const open = clockTime(day, window.start), close = clockTime(day, window.end, window.end <= window.start ? 1 : 0)
    if (ms < open) return open
    if (ms < close) return ms
  }
  return ms
}
/** The next time the clock shows `hhmm`, on one of these days when any are given. */
export function nextClock(ms: number, hhmm: string, days: DayKey[] = []) {
  return moments(hhmm, ms, ms + 9 * 24 * HOUR).find(m => !days.length || days.includes(DAYS[m.day.getDay()]))!.at
}

/** A saved date in ms. Dates without a time count as 9:00 AM. */
export function savedDate(value: unknown): number | null {
  if (typeof value === 'number') return value
  const text = String(value ?? '').trim()
  const day = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text)
  if (day) return new TZDate(Number(day[1]), Number(day[2]) - 1, Number(day[3]), 9, 0, 0, zone()).getTime()
  if (!text || /^\d+$/.test(text)) return null
  const d = new Date(text)
  if (Number.isNaN(d.getTime())) return null
  // Text such as "Thu, Dec 24, 2026 9:00 AM" means that time where the business is, not where this computer is.
  return /(z|[+-]\d\d:?\d\d|gmt)$/i.test(text) ? d.getTime() : new TZDate(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), 0, zone()).getTime()
}

/** Month and day of a birthday in a given year. February 29 counts as the 28th in other years. */
export const birthdayIn = (year: number, born: string) => (born.slice(-5) === '02-29' && new Date(year, 1, 29).getMonth() !== 1 ? `${year}-02-28` : `${year}-${born.slice(-5)}`)
export function nextBirthday(born: unknown, from: number): number | null {
  if (typeof born !== 'string' || !/\d\d-\d\d$/.test(born)) return null
  const today = local(from), year = today.getFullYear()
  return savedDate(birthdayIn(year, born) >= dateKey(today) ? birthdayIn(year, born) : birthdayIn(year + 1, born))
}

export function sayWhen(ms: number, now = Date.now()) {
  const day = local(ms)
  if (Math.abs(ms - now) < 6 * 24 * HOUR) return format(day, 'EEE h:mm a')
  return format(day, day.getFullYear() === local(now).getFullYear() ? 'EEE, MMM d, h:mm a' : 'EEE, MMM d, yyyy, h:mm a')
}
export const sayDuration = (d: Duration | null | undefined) => (d ? `${d.amount} ${Number(d.amount) === 1 ? d.unit.slice(0, -1) : d.unit}` : 'a while')
